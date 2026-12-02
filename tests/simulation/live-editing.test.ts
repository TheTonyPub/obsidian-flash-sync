import { afterEach, describe, expect, it } from "vitest";
import { decodeRecord } from "../../packages/protocol/src/index.js";
import type { KvPort } from "../../packages/plugin/src/connection.js";
import { LocalStore } from "../../packages/plugin/src/local-store.js";
import { DEFAULT_COLLABORATION } from "../../packages/plugin/src/collaboration.js";
import type { LiveHandle } from "../../packages/plugin/src/live/live-collaboration.js";
import { SharedFolderSession } from "../../packages/plugin/src/shared-folder.js";
import { indexedDBDouble, NatsKvDouble, VaultDouble } from "../doubles/index.js";
import { LivePortDouble, SubjectBusDouble } from "../doubles/live.js";

const enc = (value: string) => new TextEncoder().encode(value);
const dec = (value: Uint8Array | undefined) => (value ? new TextDecoder().decode(value) : undefined);
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(check: () => boolean | Promise<boolean>, timeout = 8_000): Promise<void> {
  const deadline = Date.now() + timeout;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error("condition not reached");
    await wait(20);
  }
}

interface Client {
  name: string;
  offlineCopies: Array<{ path: string; local: string }>;
  logs: string[];
  vault: VaultDouble;
  port: LivePortDouble;
  session: SharedFolderSession;
  handle?: LiveHandle;
  text(): string;
}

const sessions: SharedFolderSession[] = [];

afterEach(async () => {
  for (const session of sessions.splice(0)) await session.stop();
});

function server() {
  return { kv: new NatsKvDouble(), bus: new SubjectBusDouble() };
}

async function join(shared: ReturnType<typeof server>, name: string, files: Record<string, string> = {}): Promise<Client> {
  const vault = new VaultDouble();
  for (const [path, content] of Object.entries(files)) vault.write(path, enc(content));
  const port = new LivePortDouble(shared.kv, shared.bus);
  const offlineCopies: Client["offlineCopies"] = [];
  const logs: string[] = [];
  const kv = shared.kv;
  const view: KvPort = {
    get: (key) => kv.get(key), list: () => kv.list(), put: (key, value) => kv.put(key, value),
    create: (key, value) => kv.create(key, value), update: (key, value, revision) => kv.update(key, value, revision),
    watch: (listener) => kv.watch(listener), livePort: () => port,
  };
  const session = new SharedFolderSession({
    settings: { ...DEFAULT_COLLABORATION, enabled: true, folder: "Team", vaultId: "team", server: "wss://sync.example.test", username: `fos-vault-team@${name}`,
      passwordSecretKey: "unused", displayName: name, color: "" },
    deviceId: `device-${name}`, vault, inlineLimit: 512 * 1024,
    logger: { debug: (event, fields) => { logs.push(`${event} ${JSON.stringify(fields ?? {})}`); }, error: () => {} },
    connect: async (_config, status) => { status.connected = true; status.connectionState = "CONNECTED"; return view; },
    openStore: (store) => LocalStore.open(`${store}-${crypto.randomUUID()}`, indexedDBDouble.indexedDB),
    live: { batchMs: 10, idleMs: 150 },
    onOfflineConflict: (path, versions) => { offlineCopies.push({ path, local: versions.local }); },
  });
  sessions.push(session);
  await session.start();
  const client: Client = { name, vault, port, session, offlineCopies, logs, text: () => client.handle?.doc.text.toString() ?? "" };
  return client;
}

async function openLive(client: Client, path = "Team/note.md"): Promise<LiveHandle> {
  await until(async () => {
    client.handle = await client.session.openLive(path, dec(client.vault.read(path)) ?? "");
    return Boolean(client.handle);
  });
  return client.handle!;
}

function applyText(client: Client, next: string): void {
  const text = client.handle!.doc.text;
  text.doc!.transact(() => { text.delete(0, text.length); text.insert(0, next); });
}

function remoteText(kv: NatsKvDouble): string | undefined {
  const entry = kv.list().find((item) => item.key.startsWith("f."));
  return entry ? decodeRecord(entry.value).content : undefined;
}

describe("live editing simulation", () => {
  it("merges twenty members typing in one note and updates a member with the note closed", { timeout: 30_000 }, async () => {
    const shared = server();
    const first = await join(shared, "m0", { "Team/note.md": "# Plan\n" });
    await until(() => remoteText(shared.kv) === "# Plan\n");
    const others = await Promise.all(Array.from({ length: 19 }, (_, index) => join(shared, `m${index + 1}`)));
    const vera = await join(shared, "vera");
    const typists = [first, ...others];
    await Promise.all(typists.map((client) => openLive(client)));
    for (let round = 0; round < 5; round++) {
      for (const client of typists) {
        const text = client.handle!.doc.text;
        // Start or end of the note, so markers stay whole while everyone types at once.
        text.insert(Math.random() < 0.5 ? 0 : text.length, `[${client.name}.${round}]`);
      }
      await wait(5);
    }
    await until(() => typists.every((client) => client.text() === first.text()));
    for (const client of typists) for (let round = 0; round < 5; round++) expect(first.text()).toContain(`[${client.name}.${round}]`);
    await until(() => remoteText(shared.kv) === first.text());
    await until(() => dec(vera.vault.read("Team/note.md")) === first.text());
    expect(typists.every((client) => client.session.status.conflicts === 0)).toBe(true);
    expect(vera.vault.listFiles().map((file) => file.path)).toEqual(["Team/note.md"]);
    expect(first.vault.events.filter((event) => event.path.includes("conflict")).length).toBe(0);
  });

  it("merges an offline member's typing after reconnect", { timeout: 20_000 }, async () => {
    const shared = server();
    const anna = await join(shared, "anna", { "Team/note.md": "one\ntwo\n" });
    await until(() => remoteText(shared.kv) === "one\ntwo\n");
    const boris = await join(shared, "boris");
    await openLive(anna);
    await openLive(boris);
    boris.port.offline = true;
    boris.handle!.doc.text.insert(boris.handle!.doc.text.length, "three\n");
    anna.handle!.doc.text.insert(0, "zero\n");
    await wait(100);
    expect(anna.text()).toBe("zero\none\ntwo\n");
    boris.port.offline = false;
    await boris.session.resume();
    await until(() => anna.text() === "zero\none\ntwo\nthree\n" && boris.text() === anna.text());
  });

  it("keeps the server text and hands over overlapping offline typing", { timeout: 20_000 }, async () => {
    const shared = server();
    const anna = await join(shared, "anna", { "Team/note.md": "Status: draft\n" });
    await until(() => remoteText(shared.kv) === "Status: draft\n");
    const boris = await join(shared, "boris");
    await openLive(anna);
    await openLive(boris);
    await wait(100);
    boris.port.offline = true;
    applyText(boris, "Status: approved by Boris\n");
    applyText(anna, "Status: rejected\n");
    await wait(100);
    boris.port.offline = false;
    await boris.session.resume();
    await until(() => boris.text() === "Status: rejected\n" && anna.text() === "Status: rejected\n");
    expect(boris.offlineCopies).toEqual([{ path: "Team/note.md", local: "Status: approved by Boris\n" }]);
    expect(anna.offlineCopies).toEqual([]);
    await until(() => remoteText(shared.kv) === "Status: rejected\n");
  });

  it("merges a file edit from a member without the note open", { timeout: 20_000 }, async () => {
    const shared = server();
    const anna = await join(shared, "anna", { "Team/note.md": "a\nb\n" });
    await until(() => remoteText(shared.kv) === "a\nb\n");
    const vera = await join(shared, "vera");
    await until(() => dec(vera.vault.read("Team/note.md")) === "a\nb\n");
    await openLive(anna);
    anna.handle!.doc.text.insert(anna.handle!.doc.text.length, "c\n");
    await until(() => remoteText(shared.kv) === "a\nb\nc\n");
    await until(() => dec(vera.vault.read("Team/note.md")) === "a\nb\nc\n");
    vera.vault.write("Team/note.md", enc("A\nb\nc\n"));
    anna.handle!.doc.text.insert(anna.handle!.doc.text.length, "d\n");
    await until(() => anna.text() === "A\nb\nc\nd\n");
    await until(() => dec(vera.vault.read("Team/note.md")) === "A\nb\nc\nd\n");
  });

  it("merges a disk edit into the live doc instead of publishing a whole-file edit", { timeout: 20_000 }, async () => {
    const shared = server();
    const anna = await join(shared, "anna", { "Team/note.md": "| a | b |\n| - | - |\n| x | y |\n" });
    await until(() => remoteText(shared.kv) === "| a | b |\n| - | - |\n| x | y |\n");
    const vera = await join(shared, "vera");
    await until(() => dec(vera.vault.read("Team/note.md")) === "| a | b |\n| - | - |\n| x | y |\n");
    await openLive(anna);
    anna.handle!.doc.text.insert(anna.handle!.doc.text.length, "| z | w |\n");
    await until(() => dec(vera.vault.read("Team/note.md")) === "| a | b |\n| - | - |\n| x | y |\n| z | w |\n");
    vera.vault.write("Team/note.md", enc("| a | b |\n| - | - |\n| x2 | y |\n| z | w |\n"));
    anna.handle!.doc.text.insert(0, "# T\n");
    await until(() => anna.text() === "# T\n| a | b |\n| - | - |\n| x2 | y |\n| z | w |\n");
    await until(() => dec(vera.vault.read("Team/note.md")) === anna.text());
    expect(vera.logs.some((line) => line.startsWith("live.adopt") && line.includes("merged"))).toBe(true);
    expect(vera.logs.some((line) => line.startsWith("outbox.publish "))).toBe(false);
    expect(vera.session.status.conflicts).toBe(0);
  });

  it("keeps live editing through a rename and stops at a delete", { timeout: 20_000 }, async () => {
    const shared = server();
    const anna = await join(shared, "anna", { "Team/note.md": "text" });
    await until(() => remoteText(shared.kv) === "text");
    const boris = await join(shared, "boris");
    await openLive(anna);
    await openLive(boris);
    boris.vault.rename("Team/note.md", "Team/renamed.md");
    await (boris.session as unknown as { engine: { rename(from: string, to: string): Promise<void> } }).engine.rename("note.md", "renamed.md");
    await until(() => anna.vault.read("Team/renamed.md") !== undefined);
    expect(anna.vault.read("Team/note.md")).toBeUndefined();
    anna.handle!.doc.text.insert(4, " more");
    await until(() => boris.text() === "text more");
    boris.vault.delete("Team/renamed.md");
    await (boris.session as unknown as { engine: { remove(path: string): Promise<void> } }).engine.remove("renamed.md");
    await until(() => anna.vault.read("Team/renamed.md") === undefined);
  });
});
