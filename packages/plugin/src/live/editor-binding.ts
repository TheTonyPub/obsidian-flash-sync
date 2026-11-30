import { Compartment, EditorState, Transaction, type Extension, type TransactionSpec } from "@codemirror/state";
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
