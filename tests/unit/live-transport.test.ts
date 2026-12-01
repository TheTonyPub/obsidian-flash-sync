import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { LiveTransport, liveKeys } from "../../packages/plugin/src/live/live-transport.js";
import { NatsKvDouble } from "../doubles/index.js";
import { LivePortDouble, SubjectBusDouble } from "../doubles/live.js";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function client(kv: NatsKvDouble, options: { compactCount?: number; compactBytes?: number } = {}) {
  const doc = new Y.Doc();
  const port = new LivePortDouble(kv, new SubjectBusDouble());
  const transport = new LiveTransport(port, "file-1", { onRemote: (update) => Y.applyUpdate(doc, update, "remote"), ...options });
  return { doc, port, transport, text: () => doc.getText("md").toString() };
}

function edit(doc: Y.Doc, change: (text: Y.Text) => void): Uint8Array {
  const before = Y.encodeStateVector(doc);
  change(doc.getText("md"));
  return Y.encodeStateAsUpdate(doc, before);
}

describe("live transport", () => {
  it("delivers published updates to other clients and catches up late joiners", async () => {
    const kv = new NatsKvDouble();
    const anna = client(kv);
    const boris = client(kv);
    await anna.transport.start();
    await boris.transport.start();
    await anna.transport.publish(edit(anna.doc, (text) => text.insert(0, "hello")));
    await boris.transport.publish(edit(boris.doc, (text) => text.insert(0, ">")));
    await flush();
    expect(anna.text()).toBe(boris.text());
    expect(anna.text()).toContain("hello");
    const vera = client(kv);
    await vera.transport.start();
    expect(vera.text()).toBe(anna.text());
  });

  it("ignores duplicate deliveries and keys of other notes", async () => {
    const kv = new NatsKvDouble();
    const anna = client(kv);
    await anna.transport.start();
    const update = edit(new Y.Doc(), (text) => text.insert(0, "x"));
    kv.put(liveKeys.update("file-1", "a"), update);
    kv.put(liveKeys.update("file-2", "b"), edit(new Y.Doc(), (text) => text.insert(0, "other")));
    kv.put("f.file-1", new Uint8Array([1]));
    await flush();
    await anna.transport.catchUp();
    expect(anna.text()).toBe("x");
    expect(anna.transport.updateCount).toBe(1);
  });

  it("compacts into the snapshot before purging updates", async () => {
    const kv = new NatsKvDouble();
    const anna = client(kv, { compactCount: 3 });
    await anna.transport.start();
    for (const word of ["a", "b", "c", "d"]) await anna.transport.publish(edit(anna.doc, (text) => text.insert(text.length, word)));
    expect(anna.transport.needsCompaction).toBe(true);
    const order: string[] = [];
    kv.onChange((key, value) => order.push(`${value ? "put" : "purge"}:${key.split(".").slice(2).join(".").slice(0, 1)}`));
    expect(await anna.transport.compact()).toBe(true);
    expect(order[0]).toBe("put:s");
    expect(order.slice(1).every((item) => item === "purge:u")).toBe(true);
    expect(kv.keys("y.file-1.")).toEqual(["y.file-1.s"]);
    const vera = client(kv);
    await vera.transport.start();
    expect(vera.text()).toBe("abcd");
  });

  it("keeps updates when another client wins the compaction race", async () => {
    const kv = new NatsKvDouble();
    const anna = client(kv, { compactCount: 1 });
    const boris = client(kv, { compactCount: 1 });
    await anna.transport.start();
    await boris.transport.start();
    await anna.transport.publish(edit(anna.doc, (text) => text.insert(0, "a")));
    await boris.transport.publish(edit(boris.doc, (text) => text.insert(0, "b")));
    await flush();
    const results = await Promise.all([anna.transport.compact(), boris.transport.compact()]);
    expect(results.filter(Boolean).length).toBeGreaterThanOrEqual(1);
    await flush();
    const vera = client(kv);
    await vera.transport.start();
    expect(vera.text()).toBe(anna.text());
    expect(vera.text()).toHaveLength(2);
  });

  it("compacts a thousand updates without losing text", async () => {
    const kv = new NatsKvDouble();
    const anna = client(kv, { compactCount: 200 });
    await anna.transport.start();
    for (let index = 0; index < 1000; index++) {
      await anna.transport.publish(edit(anna.doc, (text) => text.insert(text.length, String(index % 10))));
      if (anna.transport.needsCompaction) await anna.transport.compact();
    }
    expect(kv.keys("y.file-1.").length).toBeLessThanOrEqual(201);
    const vera = client(kv);
    await vera.transport.start();
    expect(vera.text()).toHaveLength(1000);
    expect(vera.text()).toBe(anna.text());
  });

  it("lets only one client claim a named update and initialize the snapshot", async () => {
    const kv = new NatsKvDouble();
    const anna = client(kv);
    const boris = client(kv);
    await anna.transport.start();
    await boris.transport.start();
    const update = edit(new Y.Doc(), (text) => text.insert(0, "merge"));
    expect(await anna.transport.claim("r7", update)).toBe(true);
    expect(await boris.transport.claim("r7", update)).toBe(false);
    expect(await anna.transport.initialize(edit(new Y.Doc(), (text) => text.insert(0, "s")))).toBe(true);
    expect(await boris.transport.initialize(edit(new Y.Doc(), (text) => text.insert(0, "t")))).toBe(false);
    await flush();
    expect(boris.text()).toBe(anna.text());
  });
});
