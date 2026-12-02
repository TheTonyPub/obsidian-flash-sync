import { ChangeSet, Compartment, EditorState, Transaction, type Extension, type TransactionSpec } from "@codemirror/state";
import { yCollab } from "y-codemirror.next";
import * as Y from "yjs";
import type { LiveHandle } from "./live-collaboration.js";
import { tableCursors } from "./table-cursors.js";
import { applyTextChange, textEdits } from "./text-diff.js";

/** One compartment per editor state; empty until a shared note is bound. */
export const liveCompartment = new Compartment();

/** Registered once for every editor; costs nothing until a binding reconfigures it. */
export function liveEditorExtension(): Extension {
  return liveCompartment.of([]);
}

/**
 * Narrows each local change to the characters that really differ. Obsidian's table widget
 * rewrites whole rows with identical text; sent to Yjs as is, two members doing that at once
 * each insert a copy and the table grows. Unchanged text must never become a Yjs edit.
 * Pure inserts and deletes, which is all Yjs sends to the editor, are never narrowed.
 */
export function minimalChanges(transaction: Transaction): ChangeSet | undefined {
  if (!transaction.docChanged) return undefined;
  const before = transaction.startState.doc;
  const edits: Array<{ from: number; to: number; insert: string }> = [];
  let narrowed = false;
  transaction.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
    const old = before.sliceString(fromA, toA);
    const next = inserted.toString();
    const limit = Math.min(old.length, next.length);
    let start = 0;
    while (start < limit && old.charCodeAt(start) === next.charCodeAt(start)) start++;
    // Never split a surrogate pair.
    if (start > 0 && start < limit + 1 && /[\ud800-\udbff]/.test(old[start - 1]!)) start--;
    let end = 0;
    while (end < limit - start && old.charCodeAt(old.length - 1 - end) === next.charCodeAt(next.length - 1 - end)) end++;
    if (end > 0 && /[\udc00-\udfff]/.test(old[old.length - end]!)) end--;
    if (start > 0 || end > 0) narrowed = true;
    if (old.length - start - end > 0 || next.length - start - end > 0) {
      edits.push({ from: fromA + start, to: toA - end, insert: next.slice(start, next.length - end) });
    }
  });
  return narrowed ? ChangeSet.of(edits, before.length) : undefined;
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

  private constructor(readonly view: BindableView, readonly handle: LiveHandle) {
    this.undoManager = new Y.UndoManager(handle.doc.text);
  }

  /**
   * Hands the editor over to the live text. Typing that happened before the doc opened is
   * kept when the doc still holds the text it started from; otherwise the merged text wins.
   */
  static bind(view: BindableView, handle: LiveHandle, startText: string): LiveEditorBinding {
    const binding = new LiveEditorBinding(view, handle);
    const shared = handle.doc.text.toString();
    const local = view.state.doc.toString();
    if (local !== shared) {
      if (shared === startText) applyTextChange(handle.doc.text, local);
      else view.dispatch({ changes: textEdits(local, shared), annotations: Transaction.addToHistory.of(false) });
    }
    view.dispatch({ effects: liveCompartment.reconfigure([
      yCollab(handle.doc.text, handle.presence.awareness, { undoManager: binding.undoManager }),
      tableCursors(handle),
      EditorState.transactionFilter.of((transaction) => {
        const changes = minimalChanges(transaction);
        if (!changes) return transaction;
        const user = transaction.annotation(Transaction.userEvent);
        return [{ changes, selection: transaction.selection, effects: transaction.effects, scrollIntoView: transaction.scrollIntoView,
          annotations: user ? Transaction.userEvent.of(user) : undefined, sequential: false }];
      }),
      EditorState.transactionExtender.of((transaction) =>
        transaction.docChanged && handle.doc.applyingRemote ? { annotations: Transaction.addToHistory.of(false) } : null),
    ]) });
    return binding;
  }

  get active(): boolean { return this.bound; }

  /** Removes the live extensions; the editor keeps its current text. */
  unbind(): void {
    if (!this.bound) return;
    this.bound = false;
    try { this.view.dispatch({ effects: liveCompartment.reconfigure([]) }); }
    catch { /* The view may already be destroyed. */ }
    this.undoManager.destroy();
  }
}
