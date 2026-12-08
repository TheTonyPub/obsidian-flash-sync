import { afterEach, describe, expect, it } from "vitest";
import { decodeRecord, encodeRecord } from "../../packages/protocol/src/index.js";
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

async function join(shared: ReturnType<typeof server>, name: string, files: Record<string, string> = {}, documentSync = false): Promise<Client> {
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
      passwordSecretKey: "unused", displayName: name, color: "", documentSync },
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


async function openLive(client: Client, path = "Team/note.md") {
  await until(async () => {
    client.handle = await client.session.openLive(path, dec(client.vault.read(path)) ?? "");
    return Boolean(client.handle);
  });
  return client.handle!;
}

function remoteText(kv: NatsKvDouble): string | undefined {
  const entry = kv.list().find((item) => item.key.startsWith("f."));
  return entry ? decodeRecord(entry.value).content : undefined;
}

const BASE = "alpha beta gamma\n";

describe("document-first sync (closed notes)", () => {
  it("keeps both edits of the same line made on closed notes, with no conflict copy", { timeout: 30_000 }, async () => {
    const shared = server();
    const anna = await join(shared, "anna", { "Team/note.md": BASE }, true);
    await until(() => remoteText(shared.kv) === BASE);
    const vera = await join(shared, "vera", {}, true);
    await until(() => dec(vera.vault.read("Team/note.md")) === BASE);
    vera.vault.write("Team/note.md", enc("ALPHA beta gamma\n"));
    anna.vault.write("Team/note.md", enc("alpha beta GAMMA\n"));
    const merged = "ALPHA beta GAMMA\n";
    await until(() => dec(anna.vault.read("Team/note.md")) === merged && dec(vera.vault.read("Team/note.md")) === merged);
    await until(() => remoteText(shared.kv) === merged);
    expect(anna.session.status.conflicts + vera.session.status.conflicts).toBe(0);
    expect([...anna.vault.files.keys()].concat([...vera.vault.files.keys()]).some((path) => path.includes("conflict"))).toBe(false);
  });

  it("publishes no whole-file edit for a closed note", { timeout: 20_000 }, async () => {
    const shared = server();
    const anna = await join(shared, "anna", { "Team/note.md": BASE }, true);
    await until(() => remoteText(shared.kv) === BASE);
    await until(() => anna.session.status.pending === 0);
    const before = anna.logs.length;
    anna.vault.write("Team/note.md", enc("alpha beta gamma\nmore\n"));
    await until(() => remoteText(shared.kv) === "alpha beta gamma\nmore\n");
    const after = anna.logs.slice(before);
    expect(after.some((line) => line.startsWith("live.adopt") && line.includes("merged"))).toBe(true);
    expect(after.some((line) => line.startsWith("outbox.publish "))).toBe(false);
  });

  it("falls back to the file path when the server cannot be reached and no checkpoint exists", { timeout: 20_000 }, async () => {
    const shared = server();
    const anna = await join(shared, "anna", { "Team/note.md": BASE }, true);
    await until(() => remoteText(shared.kv) === BASE);
    anna.port.offline = true;
    anna.vault.write("Team/note.md", enc("alpha beta gamma\noffline\n"));
    await until(() => anna.logs.some((line) => line.startsWith("live.adopt") && line.includes("offline")) || anna.logs.some((line) => line.startsWith("outbox.")));
    expect(anna.logs.some((line) => line.startsWith("live.adopt") && line.includes("merged"))).toBe(false);
    expect(dec(anna.vault.read("Team/note.md"))).toBe("alpha beta gamma\noffline\n");
  });

  it("keeps the old file path when the setting is off", { timeout: 20_000 }, async () => {
    const shared = server();
    const anna = await join(shared, "anna", { "Team/note.md": BASE }, false);
    await until(() => remoteText(shared.kv) === BASE);
    anna.vault.write("Team/note.md", enc("alpha beta gamma\nmore\n"));
    await until(() => remoteText(shared.kv) === "alpha beta gamma\nmore\n");
    expect(anna.logs.some((line) => line.startsWith("live.adopt") && line.includes("merged"))).toBe(false);
  });

  it("merges into the doc from a stored checkpoint even when the head record is not live", { timeout: 20_000 }, async () => {
    const shared = server();
    const anna = await join(shared, "anna", { "Team/note.md": BASE }, false);
    await until(() => remoteText(shared.kv) === BASE);
    const handle = await openLive(anna);
    handle.doc.text.insert(handle.doc.text.length, "typed\n");
    await until(() => remoteText(shared.kv) === BASE + "typed\n");
    await handle.release();
    anna.handle = undefined;
    anna.vault.write("Team/note.md", enc(BASE + "typed\n"));
    await wait(400);
    await until(() => anna.session.status.pending === 0);
    const head = shared.kv.list().find((item) => item.key.startsWith("f."))!;
    const record = decodeRecord(head.value);
    shared.kv.update(head.key, encodeRecord({ ...record, origin: { ...record.origin, live: false } }), head.revision);
    const before = anna.logs.length;
    anna.vault.write("Team/note.md", enc(BASE + "typed\nmore\n"));
    await until(() => remoteText(shared.kv) === BASE + "typed\nmore\n");
    expect(anna.logs.slice(before).some((line) => line.startsWith("live.adopt") && line.includes("merged"))).toBe(true);
  });
});
