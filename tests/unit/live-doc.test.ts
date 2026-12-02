import { afterEach, describe, expect, it } from "vitest";
import * as Y from "yjs";
import { LocalStore } from "../../packages/plugin/src/local-store.js";
import { LiveDoc, seedClientId } from "../../packages/plugin/src/live/live-doc.js";
import { applyTextChange } from "../../packages/plugin/src/live/text-diff.js";
import { indexedDBDouble, NatsKvDouble } from "../doubles/index.js";
import { LivePortDouble, SubjectBusDouble } from "../doubles/live.js";

const settle = (ms = 0) => new Promise((resolve) => setTimeout(resolve, Math.min(ms, 60) + 20));
const stores: LocalStore[] = [];
const docs: LiveDoc[] = [];

async function client(kv: NatsKvDouble, options: { name?: string; leader?: boolean; materialized?: string[]; conflicts?: unknown[] } = {}) {
  const store = await LocalStore.open(options.name ?? `live-${crypto.randomUUID()}`, indexedDBDouble.indexedDB);
  stores.push(store);
  const port = new LivePortDouble(kv, new SubjectBusDouble());
  const written = options.materialized ?? [];
  const doc: LiveDoc = new LiveDoc({ fileId: "note", port, store, isLeader: () => options.leader ?? true, batchMs: 5, idleMs: 40,
    materialize: async (text) => { written.push(text); return 100 + written.length; },
    onOfflineConflict: (versions) => { options.conflicts?.push(versions); } });
  docs.push(doc);
  return { doc, port, store, written, text: () => doc.text.toString(), type: (next: string) => applyTextChange(doc.text, next) };
}

afterEach(async () => {
  // Close docs before their stores, as the shared session does.
  for (const doc of docs.splice(0)) await doc.close().catch(() => {});
  for (const store of stores.splice(0)) store.close();
});

describe("live doc", () => {
  it("seeds two clients from the same file without duplicating it", async () => {
    const kv = new NatsKvDouble();
    const [anna, boris] = await Promise.all([client(kv), client(kv)]);
    await Promise.all([anna.doc.open({ text: "hello\n", revision: 1 }), boris.doc.open({ text: "hello\n", revision: 1 })]);
    await settle(100);
    expect(anna.text()).toBe("hello\n");
    expect(boris.text()).toBe("hello\n");
    expect(seedClientId("note", "a")).not.toBe(seedClientId("note", "b"));
  });

  it("does not add its own seed when another client initialized the note first", async () => {
    const kv = new NatsKvDouble();
    const [anna, boris] = await Promise.all([client(kv), client(kv)]);
    // Both see an empty note and seed different text, for example one editor already holds typing.
    await Promise.all([anna.doc.open({ text: "в табличке попробуй", revision: 1 }), boris.doc.open({ text: "в табличке попробуй!", revision: 1 })]);
    await settle(100);
    expect(boris.text()).toBe(anna.text());
    expect(anna.text().split("в табличке").length - 1).toBe(1);
  });

  it("merges a disk edit as typing and keeps another member's concurrent change", async () => {
    const kv = new NatsKvDouble();
    const anna = await client(kv);
    const boris = await client(kv);
    const base = "line one\nline two\n";
    await anna.doc.open({ text: base, revision: 1 });
    await boris.doc.open({ text: base, revision: 1 });
    boris.type("line one\nline two typed\n");
    expect(await anna.doc.mergeLocalText("line one from disk\nline two\n", base)).toBe(true);
    await settle(100);
    expect(anna.text()).toBe("line one from disk\nline two typed\n");
    expect(boris.text()).toBe(anna.text());
    expect(await anna.doc.mergeLocalText(anna.text(), anna.text())).toBe(true);
  });

  it("refuses a disk edit whose base is not the doc's base", async () => {
    const kv = new NatsKvDouble();
    const anna = await client(kv);
    await anna.doc.open({ text: "one\n", revision: 1 });
    expect(await anna.doc.mergeLocalText("two\n", "something else\n")).toBe(false);
    expect(anna.text()).toBe("one\n");
  });

  it("merges simultaneous typing in one line", async () => {
    const kv = new NatsKvDouble();
    const anna = await client(kv);
    const boris = await client(kv);
    await anna.doc.open({ text: "middle", revision: 1 });
    await boris.doc.open({ text: "middle", revision: 1 });
    anna.doc.text.insert(0, "start ");
    boris.doc.text.insert(boris.doc.text.length, " end");
    await settle(100);
    expect(anna.text()).toBe("start middle end");
    expect(boris.text()).toBe(anna.text());
  });

  it("publishes updates typed before a restart", async () => {
    const kv = new NatsKvDouble();
    const name = `live-restart-${crypto.randomUUID()}`;
    const vera = await client(kv);
    await vera.doc.open({ text: "base", revision: 1 });
    const anna = await client(kv, { name });
    await anna.doc.open({ text: "base", revision: 1 });
    anna.port.offline = true;
    anna.doc.text.insert(4, " offline");
    await settle(100);
    expect(await anna.store.liveOutbox("note")).not.toHaveLength(0);
    anna.store.close();
    const again = await client(kv, { name });
    await again.doc.open({ text: "base", revision: 1 });
    await settle(100);
    expect(await again.store.liveOutbox("note")).toHaveLength(0);
    expect(vera.text()).toBe("base offline");
  });

  it("opens offline from the cache and merges on reconnect", async () => {
    const kv = new NatsKvDouble();
    const name = `live-cache-${crypto.randomUUID()}`;
    const anna = await client(kv);
    await anna.doc.open({ text: "one", revision: 1 });
    const boris = await client(kv, { name });
    await boris.doc.open({ text: "one", revision: 1 });
    await boris.doc.close();
    const offline = await client(kv, { name });
    offline.port.offline = true;
    await offline.doc.open({ text: "one", revision: 1 });
    expect(offline.text()).toBe("one");
    offline.type("one two");
    anna.type("zero one");
    await settle(100);
    offline.port.offline = false;
    await offline.doc.resume();
    await settle(100);
    expect(anna.text()).toBe("zero one two");
    expect(offline.text()).toBe(anna.text());
  });

  it("merges an external file edit once while others keep typing", async () => {
    const kv = new NatsKvDouble();
    const clients = [await client(kv), await client(kv), await client(kv)];
    for (const item of clients) await item.doc.open({ text: "a\nb\nc\n", revision: 1 });
    await settle(100);
    clients[0]!.type("a\nb\nc\nd\n");
    await Promise.all(clients.map((item) => item.doc.noteRemoteFile("A\nb\nc\n", 5, false, "a\nb\nc\n")));
    await settle(100);
    for (const item of clients) expect(item.text()).toBe("A\nb\nc\nd\n");
    await clients[1]!.doc.noteRemoteFile("A\nb\nc\n", 5, false, "a\nb\nc\n");
    await settle(100);
    expect(clients[1]!.text()).toBe("A\nb\nc\nd\n");
  });

  it("writes the merged text once typing pauses, from the leader only", async () => {
    const kv = new NatsKvDouble();
    const leader = await client(kv, { leader: true });
    const other = await client(kv, { leader: false });
    await leader.doc.open({ text: "x", revision: 1 });
    await other.doc.open({ text: "x", revision: 1 });
    other.type("xy");
    await new Promise((resolve) => setTimeout(resolve, 15));
    expect(leader.written).toEqual([]);
    await settle(100);
    expect(leader.written).toEqual(["xy"]);
    expect(other.written).toEqual([]);
    await other.doc.noteRemoteFile("xy", 2, true);
    await other.doc.close();
    expect(other.written).toEqual([]);
  });

  it("ignores a live record it already contains", async () => {
    const kv = new NatsKvDouble();
    const anna = await client(kv);
    await anna.doc.open({ text: "text", revision: 1 });
    await anna.doc.noteRemoteFile("older", 3, true);
    expect(anna.text()).toBe("text");
    expect(Y.encodeStateAsUpdate(anna.doc.doc).byteLength).toBeGreaterThan(0);
  });

  it("returns to the server text and hands over offline typing that overlaps others' changes", async () => {
    const kv = new NatsKvDouble();
    const conflicts: unknown[] = [];
    const anna = await client(kv);
    const boris = await client(kv, { conflicts });
    await anna.doc.open({ text: "title\nshared line\nend\n", revision: 1 });
    await boris.doc.open({ text: "title\nshared line\nend\n", revision: 1 });
    await settle(100);
    boris.port.offline = true;
    boris.type("title\nshared line by boris\nend\n");
    anna.type("title\nshared line by anna\nend\n");
    await settle(100);
    boris.port.offline = false;
    await boris.doc.resume();
    await settle(100);
    expect(anna.text()).toBe("title\nshared line by anna\nend\n");
    expect(boris.text()).toBe(anna.text());
    expect(conflicts).toEqual([{ base: "title\nshared line\nend\n", local: "title\nshared line by boris\nend\n",
      server: "title\nshared line by anna\nend\n" }]);
    expect(await boris.store.liveOutbox("note")).toHaveLength(0);
  });

  it("merges offline typing on other lines without a copy", async () => {
    const kv = new NatsKvDouble();
    const conflicts: unknown[] = [];
    const anna = await client(kv);
    const boris = await client(kv, { conflicts });
    await anna.doc.open({ text: "a\nb\nc\n", revision: 1 });
    await boris.doc.open({ text: "a\nb\nc\n", revision: 1 });
    await settle(100);
    boris.port.offline = true;
    boris.type("a\nb\nc\nboris\n");
    anna.type("anna\na\nb\nc\n");
    await settle(100);
    boris.port.offline = false;
    await boris.doc.resume();
    await settle(100);
    expect(anna.text()).toBe("anna\na\nb\nc\nboris\n");
    expect(conflicts).toEqual([]);
  });

  it("logs instead of failing unhandled when the local database closes under a pending batch", async () => {
    const kv = new NatsKvDouble();
    const errors: unknown[] = [];
    const store = await LocalStore.open(`live-closed-${crypto.randomUUID()}`, indexedDBDouble.indexedDB);
    const doc = new LiveDoc({ fileId: "note", port: new LivePortDouble(kv, new SubjectBusDouble()), store, batchMs: 20, idleMs: 20,
      materialize: async () => 1, logger: { debug: () => {}, error: (_event: string, error: unknown) => errors.push(error) } as never });
    await doc.open({ text: "base", revision: 1 });
    doc.text.insert(4, " typed");
    store.close();
    await settle(100);
    // Vitest fails the run on an unhandled rejection; reaching here means none escaped.
    expect(errors.every((error) => (error as Error).name === "InvalidStateError")).toBe(true);
    await doc.close();
  });
});
