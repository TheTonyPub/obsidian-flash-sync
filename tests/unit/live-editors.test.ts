import { EditorState, type TransactionSpec } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { LivePresence } from "../../packages/plugin/src/live/awareness.js";
import { liveEditorExtension, type BindableView } from "../../packages/plugin/src/live/editor-binding.js";
import type { LiveHandle } from "../../packages/plugin/src/live/live-collaboration.js";
import type { LiveDoc } from "../../packages/plugin/src/live/live-doc.js";
import { LiveEditors, type LiveSource, type OpenEditor } from "../../packages/plugin/src/live/live-editors.js";
import { NatsKvDouble } from "../doubles/index.js";
import { LivePortDouble, SubjectBusDouble } from "../doubles/live.js";

class HeadlessView implements BindableView {
  state = EditorState.create({ doc: "text", extensions: [liveEditorExtension()] });
  dispatch(...specs: TransactionSpec[]): void { this.state = this.state.update(...specs).state; }
}

/** A shared folder whose notes are known by fileId; `paths` maps the current name of each. */
function source() {
  const paths = new Map<string, string>([["Team/a.md", "file-a"]]);
  const docs = new Map<string, { live: LiveDoc; presence: LivePresence; refs: number }>();
  const opened: string[] = [];
  const live: LiveSource = {
    connected: true, liveGeneration: 1,
    ownsPath: (path) => path.startsWith("Team/"),
    openLive: async (path) => {
      opened.push(path);
      const fileId = paths.get(path);
      if (!fileId) return undefined;
      let entry = docs.get(fileId);
      if (!entry) {
        const doc = new Y.Doc();
        doc.getText("md").insert(0, "text");
        const presence = new LivePresence(doc, new LivePortDouble(new NatsKvDouble(), new SubjectBusDouble()), "s", { name: "me", color: "#0090ff" });
        entry = { live: { doc, text: doc.getText("md"), applyingRemote: false } as unknown as LiveDoc, presence, refs: 0 };
        docs.set(fileId, entry);
      }
      entry.refs++;
      const held = entry;
      const handle: LiveHandle = { doc: held.live, presence: held.presence, release: async () => { held.refs--; } };
      return handle;
    },
  };
  return { live, paths, docs, opened };
}

describe("live editors", () => {
  it("keeps the binding when the open note is renamed", async () => {
    const shared = source();
    const view = new HeadlessView();
    let editors: OpenEditor[] = [{ path: "Team/a.md", view }];
    const manager = new LiveEditors({ source: () => shared.live, editors: () => editors, activeView: () => view, onPresence: () => {} });
    await manager.refresh();
    expect(shared.docs.get("file-a")!.refs).toBe(1);
    shared.paths.set("Team/b.md", "file-a");
    editors = [{ path: "Team/b.md", view }];
    await manager.refresh();
    expect(shared.docs.size).toBe(1);
    expect(shared.docs.get("file-a")!.refs).toBe(1);
    await manager.dispose();
    expect(shared.docs.get("file-a")!.refs).toBe(0);
  });

  it("waits for the new name to reach the file index", async () => {
    const shared = source();
    const view = new HeadlessView();
    let editors: OpenEditor[] = [{ path: "Team/a.md", view }];
    const manager = new LiveEditors({ source: () => shared.live, editors: () => editors, activeView: () => view, onPresence: () => {} });
    await manager.refresh();
    editors = [{ path: "Team/b.md", view }];
    setTimeout(() => shared.paths.set("Team/b.md", "file-a"), 150);
    await manager.refresh();
    expect(shared.docs.get("file-a")!.refs).toBe(1);
    await manager.dispose();
  });

  it("retries a note that cannot go live yet", async () => {
    const shared = source();
    const view = new HeadlessView();
    const manager = new LiveEditors({ source: () => shared.live, editors: () => [{ path: "Team/new.md", view }], activeView: () => view, onPresence: () => {} });
    await manager.refresh();
    expect(shared.docs.size).toBe(0);
    shared.paths.set("Team/new.md", "file-new");
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(shared.docs.get("file-new")?.refs).toBe(1);
    await manager.dispose();
  });
});
