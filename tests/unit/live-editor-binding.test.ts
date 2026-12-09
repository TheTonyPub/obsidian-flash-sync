import { Annotation, EditorState, Transaction, type TransactionSpec } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { LivePresence } from "../../packages/plugin/src/live/awareness.js";
import { LiveEditorBinding, liveCompartment, liveEditorExtension, minimalChanges, type BindableView } from "../../packages/plugin/src/live/editor-binding.js";
import type { LiveHandle } from "../../packages/plugin/src/live/live-collaboration.js";
import type { LiveDoc } from "../../packages/plugin/src/live/live-doc.js";
import { NatsKvDouble } from "../doubles/index.js";
import { LivePortDouble, SubjectBusDouble } from "../doubles/live.js";

class HeadlessView implements BindableView {
  state: EditorState;
  constructor(text: string) { this.state = EditorState.create({ doc: text, extensions: [liveEditorExtension()] }); }
  dispatch(...specs: TransactionSpec[]): void { this.state = this.state.update(...specs).state; }
  get text(): string { return this.state.doc.toString(); }
  get bound(): boolean { return (liveCompartment.get(this.state) as unknown[]).length > 0; }
}

function handle(text: string): LiveHandle {
  const doc = new Y.Doc();
  const ytext = doc.getText("md");
  ytext.insert(0, text);
  const live = { doc, text: ytext, applyingRemote: false } as unknown as LiveDoc;
  const presence = new LivePresence(doc, new LivePortDouble(new NatsKvDouble(), new SubjectBusDouble()), "fos.live.v.aw.f", { name: "Anna", color: "#0090ff" });
  return { doc: live, presence, release: async () => { presence.stop(); } };
}

describe("live editor binding", () => {
  it("replaces stale editor text with the live text, then binds", () => {
    const view = new HeadlessView("old");
    const live = handle("merged text");
    const binding = LiveEditorBinding.bind(view, live, "old");
    expect(view.text).toBe("merged text");
    expect(view.bound).toBe(true);
    binding.unbind();
    expect(view.bound).toBe(false);
    expect(view.text).toBe("merged text");
  });

  it("keeps typing made before the live doc opened", () => {
    const view = new HeadlessView("start typed");
    const live = handle("start");
    LiveEditorBinding.bind(view, live, "start").unbind();
    expect(live.doc.text.toString()).toBe("start typed");
    expect(view.text).toBe("start typed");
  });

  it("switches from one note to another", () => {
    const view = new HeadlessView("a");
    const first = LiveEditorBinding.bind(view, handle("a"), "a");
    first.unbind();
    expect(first.active).toBe(false);
    const second = LiveEditorBinding.bind(view, handle("b"), "a");
    expect(view.text).toBe("b");
    expect(view.bound).toBe(true);
    second.unbind();
    second.unbind();
  });

  it("narrows a widget's whole-row rewrite to the characters that really changed", () => {
    const row = "| a | b |\n| - | - |\n| x | y |\n";
    const typed = row.replace("x", "xz");
    const state = EditorState.create({ doc: row });
    const rewrite = state.update({ changes: { from: 0, to: row.length, insert: typed } });
    const narrowed = minimalChanges(rewrite);
    const edits: Array<[number, number, string]> = [];
    narrowed?.iterChanges((from, to, _a, _b, text) => edits.push([from, to, text.toString()]));
    expect(edits).toEqual([[row.indexOf("x") + 1, row.indexOf("x") + 1, "z"]]);
    expect(state.update({ changes: narrowed }).state.doc.toString()).toBe(typed);
    // A rewrite with identical text is no edit at all.
    const same = minimalChanges(state.update({ changes: { from: 0, to: row.length, insert: row } }));
    expect(same?.empty).toBe(true);
    // Plain typing and deletion are left alone.
    expect(minimalChanges(state.update({ changes: { from: 1, insert: "q" } }))).toBeUndefined();
    expect(minimalChanges(state.update({ changes: { from: 0, to: 2 } }))).toBeUndefined();
    // The binding installs the filter, so the editor ends up with the same text.
    const view = new HeadlessView(row);
    const binding = LiveEditorBinding.bind(view, handle(row), row);
    view.dispatch({ changes: { from: 0, to: row.length, insert: typed } });
    expect(view.text).toBe(typed);
    binding.unbind();
  });

  it("leaves a table row alone when a rewrite only changes its spacing", () => {
    const table = "| a | b |\n|---|---|\n| x | y |\n";
    const state = EditorState.create({ doc: table });
    const normalized = "| a | b |\n| --- | --- |\n| x | y |\n";
    const stats = { replaced: 0, kept: 0, formattingDropped: 0 };
    const changes = minimalChanges(state.update({ changes: { from: 0, to: table.length, insert: normalized } }), false, stats);
    expect(changes?.empty).toBe(true);
    expect(stats.formattingDropped).toBe(1);
    // A real cell edit in the same rewrite survives; the spacing change next to it does not.
    const typed = "| a | b |\n| --- | --- |\n| xz | y |\n";
    const mixed = minimalChanges(state.update({ changes: { from: 0, to: table.length, insert: typed } }));
    expect(state.update({ changes: mixed }).state.doc.toString()).toBe("| a | b |\n|---|---|\n| xz | y |\n");
    // Edits with a user event, and edits Yjs dispatched itself, are never dropped.
    expect(minimalChanges(state.update({ changes: { from: 0, to: table.length, insert: normalized }, userEvent: "input.paste" }))
      ?.empty).toBeFalsy();
    expect(minimalChanges(state.update({ changes: { from: 0, to: table.length, insert: normalized } }), true)).toBeUndefined();
    // Plain text with spacing changes outside tables is a real edit.
    const text = EditorState.create({ doc: "a  b\n" });
    expect(minimalChanges(text.update({ changes: { from: 0, to: 5, insert: "a b\n" } }))?.empty).toBeFalsy();
  });

  it("applies remote edits exactly, even when they only reformat a table row", () => {
    const table = "| a | b |\n|---|---|\n| x | y |\n";
    const view = new HeadlessView(table);
    const live = handle(table);
    const binding = LiveEditorBinding.bind(view, live, table);
    const ytext = live.doc.text;
    // Headless views run no plugins, so mimic y-codemirror: it dispatches from inside the Y.Text observer.
    ytext.observe((_event, tr) => {
      if (tr.origin === "remote") view.dispatch({ changes: { from: 10, to: 15, insert: "| --- |" } });
    });
    // A remote replace (delete plus insert at one spot) that only changes spacing must not be filtered away.
    live.doc.doc.transact(() => { ytext.delete(10, 5); ytext.insert(10, "| --- |"); }, "remote");
    expect(view.text).toBe(ytext.toString());
    expect(view.text).toContain("| --- |");
    binding.unbind();
  });

  it("keeps the editor's own annotations when it narrows a table rewrite", () => {
    const row = "| a | b |\n| - | - |\n| x | y |\n";
    const typed = row.replace("x", "xz");
    const widget = Annotation.define<string>();
    const view = new HeadlessView(row);
    const binding = LiveEditorBinding.bind(view, handle(row), row);
    const spec = { changes: { from: 0, to: row.length, insert: typed }, annotations: [widget.of("table-cell"), Transaction.userEvent.of("input.type")] };
    const result = view.state.update(spec);
    // The filter did narrow the edit to the one typed character...
    const edits: string[] = [];
    result.changes.iterChanges((_a, _b, _c, _d, text) => edits.push(text.toString()));
    expect(edits).toEqual(["z"]);
    // ...and the widget's own mark and the user event survived.
    expect(result.annotation(widget)).toBe("table-cell");
    expect(result.annotation(Transaction.userEvent)).toBe("input.type");
    expect(result.state.doc.toString()).toBe(typed);
    binding.unbind();
  });
});
