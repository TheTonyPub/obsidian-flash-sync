import { EditorState, type TransactionSpec } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { LivePresence } from "../../packages/plugin/src/live/awareness.js";
import { LiveEditorBinding, liveCompartment, liveEditorExtension, type BindableView } from "../../packages/plugin/src/live/editor-binding.js";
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
});
