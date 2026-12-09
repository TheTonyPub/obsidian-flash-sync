import { type Annotation, ChangeSet, Compartment, EditorState, Transaction, type Extension, type TransactionSpec } from "@codemirror/state";
import { yCollab } from "y-codemirror.next";
import * as Y from "yjs";
import type { LiveHandle } from "./live-collaboration.js";
import { tableCursors } from "./table-cursors.js";
import { applyTextChange, lineHunks, lines, textEdits, trimEdit, type TextEdit } from "./text-diff.js";
import type { PluginLogger } from "../diagnostics.js";

/** One compartment per editor state; empty until a shared note is bound. */
export const liveCompartment = new Compartment();

/** Registered once for every editor; costs nothing until a binding reconfigures it. */
export function liveEditorExtension(): Extension {
  return liveCompartment.of([]);
}

/** Counts of what `minimalChanges` did to one transaction, for the diagnostic log. */
export interface RewriteStats {
  /** Characters the editor replaced, and how many of them were kept as real edits. */
  replaced: number;
  kept: number;
  /** Table lines whose only change was spacing or dash count. */
  formattingDropped: number;
}

const normalizedRow = (line: string): string => line.replace(/\s+/g, "").replace(/-{2,}/g, "-");

/** A table row rewritten with different spacing or a different number of dashes, and nothing else. */
function formattingOnly(old: string, next: string): boolean {
  return old.includes("|") && next.includes("|") && old !== next && normalizedRow(old) === normalizedRow(next);
}

/** Splits a replacement into real edits; line pairs that only reformat a table row are dropped when `dropFormatting`. */
function replacementEdits(old: string, next: string, from: number, dropFormatting: boolean, stats: RewriteStats): TextEdit[] {
  const edits: TextEdit[] = [];
  for (const hunk of lineHunks(old, next)) {
    const oldText = old.slice(hunk.from, hunk.to);
    const oldLines = lines(oldText);
    const newLines = lines(hunk.insert);
    const pairs = oldLines.length === newLines.length && oldLines.length > 1
      ? oldLines.map((line, index) => ({ old: line, next: newLines[index]!, offset: hunk.from + oldLines.slice(0, index).join("").length }))
      : [{ old: oldText, next: hunk.insert, offset: hunk.from }];
    for (const pair of pairs) {
      if (dropFormatting && formattingOnly(pair.old, pair.next)) { stats.formattingDropped++; continue; }
      const edit = trimEdit(pair.old, pair.next, pair.offset);
      if (edit) edits.push({ ...edit, from: edit.from + from, to: edit.to + from });
    }
  }
  return edits;
}

/**
 * Narrows each local change to the characters that really differ. Obsidian's table widget
 * rewrites whole tables, often with different spacing or dash counts; sent to Yjs as is,
 * two members doing that at once each insert a copy and the table grows. Unchanged text
 * never becomes a Yjs edit, and a table row that only changes its spacing is left as it is.
 * Pure inserts and deletes, and anything Yjs itself dispatched (`fromYjs`), are never altered.
 */
export function minimalChanges(transaction: Transaction, fromYjs = false, stats?: RewriteStats): ChangeSet | undefined {
  if (!transaction.docChanged || fromYjs) return undefined;
  const before = transaction.startState.doc;
  const dropFormatting = transaction.annotation(Transaction.userEvent) === undefined;
  const edits: TextEdit[] = [];
  const counts: RewriteStats = stats ?? { replaced: 0, kept: 0, formattingDropped: 0 };
  let touched = false;
  transaction.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
    const old = before.sliceString(fromA, toA);
    const next = inserted.toString();
    if (!old || !next) { edits.push({ from: fromA, to: toA, insert: next }); return; }
    const kept = replacementEdits(old, next, fromA, dropFormatting, counts);
    counts.replaced += old.length;
    for (const edit of kept) counts.kept += edit.to - edit.from + edit.insert.length;
    const same = kept.length === 1 && kept[0]!.from === fromA && kept[0]!.to === toA && kept[0]!.insert === next;
    if (!same) touched = true;
    edits.push(...kept);
  });
  return touched ? ChangeSet.of(edits, before.length) : undefined;
}

/** All annotations of a transaction; CodeMirror keeps them in an internal field with no public accessor. */
export function annotationsOf(transaction: Transaction): readonly Annotation<unknown>[] {
  const all = (transaction as unknown as { annotations?: readonly Annotation<unknown>[] }).annotations;
  return Array.isArray(all) ? all.filter((annotation) => annotation.type !== Transaction.time) : [];
}

/** The part of a CodeMirror `EditorView` the binding uses, so it can be tested without a DOM. */
export interface BindableView {
  readonly state: EditorState;
  dispatch(...specs: TransactionSpec[]): void;
}

/**
 * Binds one editor to one live note. Remote edits are kept out of the editor's undo history,
 * so undo only reverts this member's own typing, which then flows back into Yjs as an edit.
 */
export class LiveEditorBinding {
  private readonly undoManager: Y.UndoManager;
  private bound = true;
  /** Removes the Yjs observers installed by `bind`. */
  detach: () => void = () => {};

  private constructor(readonly view: BindableView, readonly handle: LiveHandle) {
    this.undoManager = new Y.UndoManager(handle.doc.text);
  }

  /**
   * Hands the editor over to the live text. Typing that happened before the doc opened is
   * kept when the doc still holds the text it started from; otherwise the merged text wins.
   */
  static bind(view: BindableView, handle: LiveHandle, startText: string, logger?: PluginLogger): LiveEditorBinding {
    const binding = new LiveEditorBinding(view, handle);
    const shared = handle.doc.text.toString();
    const local = view.state.doc.toString();
    if (local !== shared) {
      if (shared === startText) applyTextChange(handle.doc.text, local);
      else view.dispatch({ changes: textEdits(local, shared), annotations: Transaction.addToHistory.of(false) });
    }
    // y-codemirror dispatches remote and undo edits from inside a Y.Text observer, after Yjs has already
    // cleared `doc._transaction`. Registered before yCollab, this observer runs first and marks those dispatches.
    let inObserver = false;
    const markObserver = (): void => { inObserver = true; };
    const clearObserver = (): void => { inObserver = false; };
    handle.doc.text.observe(markObserver);
    handle.doc.doc.on("afterTransaction", clearObserver);
    binding.detach = () => { handle.doc.text.unobserve(markObserver); handle.doc.doc.off("afterTransaction", clearObserver); };
    view.dispatch({ effects: liveCompartment.reconfigure([
      yCollab(handle.doc.text, handle.presence.awareness, { undoManager: binding.undoManager }),
      tableCursors(handle, logger),
      EditorState.transactionFilter.of((transaction) => {
        // Edits Yjs itself dispatches (remote updates, undo) happen inside a Yjs transaction and must stay untouched.
        const fromYjs = inObserver || (handle.doc.doc as unknown as { _transaction?: unknown })._transaction != null;
        const stats: RewriteStats = { replaced: 0, kept: 0, formattingDropped: 0 };
        const changes = minimalChanges(transaction, fromYjs, stats);
        if (!changes) return transaction;
        logger?.debug("live.editor_rewrite", { fileId: handle.doc.fileId, replaced: stats.replaced, kept: stats.kept,
          formattingDropped: stats.formattingDropped, userEvent: transaction.annotation(Transaction.userEvent) ?? "none" });
        // Keep every annotation: Obsidian's table widget marks its own edits, and without that mark it
        // rebuilds the table, which drops the cell's focus (and closes the keyboard on a phone).
        return [{ changes, selection: transaction.selection, effects: transaction.effects, scrollIntoView: transaction.scrollIntoView,
          annotations: annotationsOf(transaction), sequential: false }];
      }),
      EditorState.transactionExtender.of((transaction) =>
        transaction.docChanged && handle.doc.applyingRemote ? { annotations: Transaction.addToHistory.of(false) } : null),
    ]) });
    logger?.debug("live.editor_bound", { fileId: handle.doc.fileId, length: shared.length, adopted: local !== shared && shared === startText });
    return binding;
  }

  get active(): boolean { return this.bound; }

  /** Removes the live extensions; the editor keeps its current text. */
  unbind(): void {
    if (!this.bound) return;
    this.bound = false;
    this.detach();
    try { this.view.dispatch({ effects: liveCompartment.reconfigure([]) }); }
    catch { /* The view may already be destroyed. */ }
    this.undoManager.destroy();
  }
}
