import { describe, expect, it } from "vitest";
import { SyncStatus } from "../../packages/plugin/src/connection.js";
import { LocalStore } from "../../packages/plugin/src/local-store.js";
import { MarkdownSyncEngine } from "../../packages/plugin/src/markdown-sync.js";
import { queueFact } from "../../packages/plugin/src/settings/status-facts.js";
import { indexedDBDouble, NatsKvDouble, VaultDouble } from "../doubles/index.js";

const encoder = new TextEncoder();
function bytes(content: string): Uint8Array { return encoder.encode(content); }

async function replica(name: string, kv: NatsKvDouble) {
  const vault = new VaultDouble();
  const store = await LocalStore.open(`queue-${name}-${crypto.randomUUID()}`, indexedDBDouble.indexedDB);
  const status = new SyncStatus();
  const engine = new MarkdownSyncEngine({ deviceId: name, kv, vault, store, status, debounceMs: 0 });
  await engine.start();
  return { vault, store, status, engine };
}

describe("per-note upload queue", () => {
  it("publishes every other note while one note keeps failing, and reports it as needing attention", async () => {
    const kv = new NatsKvDouble();
    const local = await replica("isolation", kv);
    const failing = "stuck.md";
    const savedCreate = kv.create!.bind(kv);
    kv.create = (key: string, value: Uint8Array) => {
      if (new TextDecoder().decode(value).includes("STUCK")) throw new Error("rejected");
      return savedCreate(key, value);
    };
    for (let index = 0; index < 24; index++) {
      local.vault.write(`n${index}.md`, bytes(`note ${index}\n`));
      await local.engine.capture(`n${index}.md`, `note ${index}\n`);
    }
    local.vault.write(failing, bytes("STUCK\n"));
    await local.engine.capture(failing, "STUCK\n");
    await local.engine.settle();
    const pending = await local.store.pending();
    expect([...new Set(pending.map((item) => item.path))]).toEqual([failing]);
    for (const operation of pending) for (let round = 0; round < 2; round++) await local.store.markRetry(operation.operationId, "Error: rejected", Date.now() + 3_600_000);
    await local.engine.reconcile();
    expect(local.status.pending).toBe(pending.length);
    expect(local.status.stuck).toBe(1);
    expect(local.status.stuckPaths).toEqual([failing]);
    local.engine.stop(); local.store.close();
  });

  it("shows waiting and needs-attention notes on separate lines", () => {
    const status = new SyncStatus();
    status.connected = true; status.pending = 5; status.stuck = 2;
    const fact = queueFact(status);
    expect(fact.value).toBe("5 notes");
    expect(fact.detail).toContain("2 need attention");
    status.stuck = 0;
    expect(queueFact(status).detail).not.toContain("need attention");
  });

  it("keeps the content of a file that differs from its last known hash when a remote update arrives", async () => {
    const kv = new NatsKvDouble();
    const local = await replica("guard-local", kv);
    const other = await replica("guard-remote", kv);
    local.vault.write("note.md", bytes("base\n"));
    await local.engine.capture("note.md", "base\n");
    await local.engine.settle();
    await other.engine.settle();
    local.vault.write("note.md", bytes("LOCAL EDIT\n"));
    other.vault.write("note.md", bytes("REMOTE EDIT\n"));
    await other.engine.capture("note.md", "REMOTE EDIT\n");
    await other.engine.settle();
    await local.engine.settle();
    const texts = [...local.vault.files.values()].map((value) => new TextDecoder().decode(value));
    expect(texts.some((value) => value.includes("LOCAL EDIT"))).toBe(true);
    for (const side of [local, other]) { side.engine.stop(); side.store.close(); }
  });
});
