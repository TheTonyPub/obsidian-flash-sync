import { describe, expect, it } from "vitest";
import { decodeRecord } from "../../packages/protocol/src/index.js";
import { MarkdownSyncEngine } from "../../packages/plugin/src/markdown-sync.js";
import { LocalStore } from "../../packages/plugin/src/local-store.js";
import { SyncStatus } from "../../packages/plugin/src/connection.js";
import { isInsideFolder, normalizeSharedFolder, PrefixedVault } from "../../packages/plugin/src/shared-folder.js";
import { indexedDBDouble, NatsKvDouble, VaultDouble } from "../doubles/index.js";

const enc = (value: string) => new TextEncoder().encode(value);
const dec = (value: Uint8Array | undefined) => value && new TextDecoder().decode(value);

/** Vault double that also reports Obsidian-style rename and delete events. */
class EventVault extends VaultDouble {
  private readonly renameListeners = new Set<(from: string, to: string) => void>();
  private readonly deleteListeners = new Set<(path: string) => void>();
  onRename(listener: (from: string, to: string) => void): () => void { this.renameListeners.add(listener); return () => this.renameListeners.delete(listener); }
  onDelete(listener: (path: string) => void): () => void { this.deleteListeners.add(listener); return () => this.deleteListeners.delete(listener); }
  move(from: string, to: string): void { super.rename(from, to); for (const listener of this.renameListeners) listener(from, to); }
  erase(path: string): void { super.delete(path); for (const listener of this.deleteListeners) listener(path); }
}

async function member(name: string, folder: string, kv: NatsKvDouble, vault = new EventVault(), storeName = `shared-${crypto.randomUUID()}`) {
  const store = await LocalStore.open(storeName, indexedDBDouble.indexedDB);
  const status = new SyncStatus();
  const engine = new MarkdownSyncEngine({ deviceId: `device-${name}`, member: name, vault: new PrefixedVault(vault, folder),
    store, kv, status, debounceMs: 5 });
  await engine.start();
  return { vault, store, status, engine, close: () => { engine.stop(); store.close(); } };
}

const records = (kv: NatsKvDouble) => kv.list().filter((entry) => entry.key.startsWith("f.")).map((entry) => decodeRecord(entry.value));
const settle = async (...members: Array<{ engine: MarkdownSyncEngine }>) => {
  for (let round = 0; round < 3; round++) {
    await new Promise((resolve) => setTimeout(resolve, 20));
    for (const item of members) await item.engine.settle();
  }
};

describe("shared folder helpers", () => {
  it("normalizes folder input and rejects unusable folders", () => {
    expect(normalizeSharedFolder(" /Team/ ")).toBe("Team");
    expect(normalizeSharedFolder("Work\\Shared")).toBe("Work/Shared");
    for (const bad of ["", "/", ".hidden", "a/../b", "Flash Sync Conflict Reviews"]) expect(() => normalizeSharedFolder(bad)).toThrow();
  });

  it("matches only the folder and its contents", () => {
    expect(isInsideFolder("Team/a.md", "Team")).toBe(true);
    expect(isInsideFolder("Team", "Team")).toBe(true);
    expect(isInsideFolder("Teamwork/a.md", "Team")).toBe(false);
    expect(isInsideFolder("x/Team/a.md", "Team")).toBe(false);
  });

  it("maps paths and drops events outside the folder", async () => {
    const inner = new EventVault();
    const vault = new PrefixedVault(inner, "Team");
    const modified: string[] = [];
    vault.onModify((path) => modified.push(path));
    inner.write("Team/a.md", enc("a"));
    inner.write("Private/b.md", enc("b"));
    await vault.write("sub/c.md", enc("c"));
    expect(modified).toEqual(["a.md", "sub/c.md"]);
    expect(dec(inner.read("Team/sub/c.md"))).toBe("c");
    expect((await vault.listMarkdown()).map((item) => item.path).sort()).toEqual(["a.md", "sub/c.md"]);
    expect((await vault.listFiles()).map((item) => item.path).sort()).toEqual(["a.md", "sub/c.md"]);
  });

  it("turns renames across the folder boundary into delete or create", () => {
    const inner = new EventVault();
    const vault = new PrefixedVault(inner, "Team");
    const events: string[] = [];
    vault.onModify((path) => events.push(`modify:${path}`));
    vault.onDelete((path) => events.push(`delete:${path}`));
    vault.onRename((from, to) => events.push(`rename:${from}>${to}`));
    inner.write("Team/a.md", enc("a"));
    inner.write("Private/b.md", enc("b"));
    events.length = 0;
    inner.move("Team/a.md", "Team/x/a.md");
    inner.move("Team/x/a.md", "Private/a.md");
    inner.move("Private/b.md", "Team/b.md");
    inner.move("Private/a.md", "Private/z.md");
    expect(events).toEqual(["rename:a.md>x/a.md", "delete:x/a.md", "modify:b.md"]);
  });
});

describe("shared folder sync", () => {
  it("syncs between members whose folders have different names and records the member", async () => {
    const kv = new NatsKvDouble();
    const anna = await member("anna", "Team", kv);
    const boris = await member("boris", "Work/Shared", kv);
    anna.vault.write("Team/plan.md", enc("draft"));
    anna.vault.write("Private/secret.md", enc("mine"));
    await settle(anna, boris);
    expect(records(kv).map((record) => [record.path, record.origin.member])).toEqual([["plan.md", "anna"]]);
    expect(dec(boris.vault.read("Work/Shared/plan.md"))).toBe("draft");
    expect(boris.vault.read("Private/secret.md")).toBeUndefined();
    anna.close(); boris.close();
  });

  it("publishes a delete when a note leaves the folder and a create when one enters", async () => {
    const kv = new NatsKvDouble();
    const anna = await member("anna", "Team", kv);
    anna.vault.write("Team/plan.md", enc("draft"));
    anna.vault.write("Private/idea.md", enc("idea"));
    await settle(anna);
    anna.vault.move("Team/plan.md", "Private/plan.md");
    anna.vault.move("Private/idea.md", "Team/idea.md");
    await settle(anna);
    const byPath = Object.fromEntries(records(kv).map((record) => [record.path, record.deleted]));
    expect(byPath).toEqual({ "plan.md": true, "idea.md": false });
    expect(dec(anna.vault.read("Private/plan.md"))).toBe("draft");
    anna.close();
  });

  it("names a preserved conflict copy after the member", async () => {
    const kv = new NatsKvDouble();
    const anna = await member("anna", "Team", kv);
    anna.vault.write("Team/plan.md", enc("v1"));
    await settle(anna);
    const borisVault = new EventVault();
    const borisStore = `shared-${crypto.randomUUID()}`;
    const boris = await member("boris", "Shared", kv, borisVault, borisStore);
    await settle(anna, boris);
    boris.close();
    anna.vault.write("Team/plan.md", enc("anna v2"));
    await settle(anna);
    borisVault.files.set("Shared/plan.md", enc("boris v2"));
    const again = await member("boris", "Shared", kv, borisVault, borisStore);
    await settle(anna, again);
    const copies = [...borisVault.files.keys()].filter((path) => path.includes(".conflict-"));
    expect(copies.length).toBe(1);
    expect(copies[0]).toMatch(/^Shared\/plan\.conflict-boris-/);
    anna.close(); again.close();
  });
});
