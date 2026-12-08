import { describe, expect, it, vi } from "vitest";
import type { BlobPort } from "../../packages/plugin/src/blob-storage.js";
import { decodeRecord } from "../../packages/protocol/src/index.js";
import { LocalStore } from "../../packages/plugin/src/local-store.js";
import { CURSOR_COLORS, memberFromUsername, randomColor, presenceName, sharedS3Configured, sanitizeCollaboration, validateCollaboration,
  type CollaborationSettings } from "../../packages/plugin/src/collaboration.js";
import { SharedFolderSession } from "../../packages/plugin/src/shared-folder.js";
import { indexedDBDouble, NatsKvDouble, VaultDouble } from "../doubles/index.js";

const enc = (value: string) => new TextEncoder().encode(value);
const settings = (patch: Partial<CollaborationSettings> = {}): CollaborationSettings => ({
  enabled: true, folder: "Team", vaultId: "team", server: "wss://sync.example.test", username: "fos-vault-team@anna",
  passwordSecretKey: "flash-sync-shared-1", displayName: "", color: "", s3Endpoint: "https://s3.team.test", s3Bucket: "team", s3Region: "eu-west-1", s3AccessKeyId: "AKIA", documentSync: false,
  s3SecretKeySecretKey: "flash-sync-shared-s3-1", ...patch,
});
const wait = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));

describe("collaboration settings", () => {
  it("derives the member, a palette color and the presence name", () => {
    expect(memberFromUsername("fos-vault-team@anna", "team")).toBe("anna");
    expect(memberFromUsername("fos-vault-team", "team")).toBeUndefined();
    expect(memberFromUsername("fos-vault-other@anna", "team")).toBeUndefined();
    expect(CURSOR_COLORS.length).toBeGreaterThanOrEqual(16);
    expect(new Set(CURSOR_COLORS).size).toBe(CURSOR_COLORS.length);
    expect(randomColor(() => 0)).toBe(CURSOR_COLORS[0]);
    expect(randomColor(() => 0.9999)).toBe(CURSOR_COLORS[CURSOR_COLORS.length - 1]);
    expect(CURSOR_COLORS).toContain(randomColor());
    expect(presenceName(settings())).toBe("anna");
    expect(presenceName(settings({ displayName: "Anna K." }))).toBe("Anna K.");
  });

  it("fills defaults from older data and drops bad values", () => {
    expect(sanitizeCollaboration(undefined)).toMatchObject({ enabled: false, folder: "", color: "" });
    expect(sanitizeCollaboration({ enabled: "yes", folder: 3, color: "red" })).toMatchObject({ enabled: false, folder: "", color: "" });
    expect(sanitizeCollaboration({ enabled: true, color: "#00AAFF" }).color).toBe("#00aaff");
  });

  it("validates only when enabled and refuses the personal vault", () => {
    expect(validateCollaboration(settings({ enabled: false, folder: "" }), false, "personal")).toEqual({});
    expect(validateCollaboration(settings(), true, "personal", true)).toEqual({});
    const errors = validateCollaboration(settings({ folder: ".x", vaultId: "personal", server: "http://x", username: "" }), false, "personal", true);
    expect(Object.keys(errors).sort()).toEqual(["folder", "password", "server", "username", "vaultId"]);
  });
});

describe("collaboration S3 settings", () => {
  const empty = { s3Endpoint: "", s3Bucket: "", s3Region: "", s3AccessKeyId: "", s3SecretKeySecretKey: "" };

  it("is empty by default and required once collaboration is enabled", () => {
    expect(sanitizeCollaboration({})).toMatchObject(empty);
    expect(validateCollaboration(settings({ ...empty, enabled: false }), false, "personal")).toEqual({});
    expect(Object.keys(validateCollaboration(settings(empty), true, "personal")).sort())
      .toEqual(["s3AccessKeyId", "s3Bucket", "s3Endpoint", "s3Region", "s3Secret"]);
    expect(validateCollaboration(settings(), true, "personal", true)).toEqual({});
    expect(validateCollaboration(settings({ s3Endpoint: "http://s3.team.test" }), true, "personal", true)).toHaveProperty("s3Endpoint");
    expect(validateCollaboration(settings(), true, "personal", false)).toHaveProperty("s3Secret");
    expect(sharedS3Configured(settings())).toBe(true);
    expect(sharedS3Configured(settings({ s3SecretKeySecretKey: "" }))).toBe(false);
  });
});

describe("shared folder session", () => {
  async function session(kv: NatsKvDouble, vault: VaultDouble, patch: Partial<CollaborationSettings> = {}, connect?: () => Promise<NatsKvDouble>, blob?: BlobPort) {
    const stores: LocalStore[] = [];
    const connectFn = vi.fn(async (config: unknown) => (config && connect ? connect() : kv));
    const shared = new SharedFolderSession({
      settings: settings(patch), blob, deviceId: `device-${crypto.randomUUID()}`, vault, inlineLimit: 512 * 1024,
      connect: async (config, status) => { const port = await connectFn(config); status.connected = true; status.connectionState = "CONNECTED"; return port; },
      openStore: async (name) => { const store = await LocalStore.open(`${name}-${crypto.randomUUID()}`, indexedDBDouble.indexedDB); stores.push(store); return store; },
      retryDelay: (attempt) => attempt > 2 ? undefined : 5,
    });
    return { shared, connectFn, stores };
  }

  it("lists and resolves shared-folder conflicts through the shared session", async () => {
    const kv = new NatsKvDouble();
    const vault = new VaultDouble();
    vault.write("Team/plan.md", enc("draft"));
    const { shared, stores } = await session(kv, vault);
    await shared.start();
    await wait();
    const [file] = await stores[0]!.files();
    await stores[0]!.putConflict({ operationId: "op-1", originalFileId: file!.fileId, originalPath: "plan.md", copyFileId: "c-1",
      copyPath: "plan.conflict-anna.md", remoteRevision: 1, lifecycle: "unresolved" });
    const listed = await shared.conflicts();
    expect(listed.map((item) => [item.originalPath, item.copyPath])).toEqual([["Team/plan.md", "Team/plan.conflict-anna.md"]]);
    expect(await shared.ownsConflict("op-1")).toBe(true);
    expect(await shared.ownsConflict("other")).toBe(false);
    await shared.refreshConflict("op-1");
    expect((await stores[0]!.conflictHistory()).some((entry) => entry.event === "refreshed")).toBe(true);
    await shared.markResolved("op-1");
    expect(await shared.conflicts()).toEqual([]);
    expect((await shared.conflictHistory()).some((entry) => entry.outcome === "manual-match")).toBe(true);
    await shared.stop();
  });

  it("connects to the shared bucket, syncs the folder and records the member", async () => {
    const kv = new NatsKvDouble();
    const vault = new VaultDouble();
    vault.write("Team/plan.md", enc("draft"));
    vault.write("Private/secret.md", enc("mine"));
    const { shared, connectFn } = await session(kv, vault);
    await shared.start();
    await wait();
    expect(connectFn).toHaveBeenCalledWith(expect.objectContaining({ vaultId: "team", bucket: "OBS_team_FILES", username: "fos-vault-team@anna" }));
    const records = kv.list().filter((entry) => entry.key.startsWith("f.")).map((entry) => decodeRecord(entry.value));
    expect(records.map((record) => [record.path, record.origin.member])).toEqual([["plan.md", "anna"]]);
    expect(shared.member).toBe("anna");
    expect(shared.connected).toBe(true);
    await shared.stop();
  });

  it("uploads blob files to the shared S3 when one is configured and keeps them local otherwise", async () => {
    const uploaded = new Map<string, Uint8Array>();
    const blob: BlobPort = { upload: async (key, value) => { uploaded.set(key, value); }, download: async (key) => uploaded.get(key)! };
    const image = new Uint8Array([1, 2, 3, 250]);
    const withS3 = new NatsKvDouble();
    const vaultA = new VaultDouble();
    vaultA.write("Team/pic.png", image);
    const a = await session(withS3, vaultA, {}, undefined, blob);
    await a.shared.start();
    await wait(80);
    const record = withS3.list().filter((entry) => entry.key.startsWith("f.")).map((entry) => decodeRecord(entry.value));
    expect(record.map((r) => [r.path, r.kind])).toEqual([["pic.png", "blob"]]);
    expect(uploaded.size).toBe(1);
    expect(a.shared.status.attachmentState).toBe("CONFIGURED");
    await a.shared.stop();

    const without = new NatsKvDouble();
    const vaultB = new VaultDouble();
    vaultB.write("Team/pic.png", image);
    const b = await session(without, vaultB);
    await b.shared.start();
    await wait(80);
    expect(without.list().filter((entry) => entry.key.startsWith("f."))).toHaveLength(0);
    expect(vaultB.read("Team/pic.png")).toEqual(image);
    expect(b.shared.status.attachmentState).toBe("NOT_CONFIGURED");
    await b.shared.stop();
  });

  it("routes editor captures by folder", async () => {
    const kv = new NatsKvDouble();
    const vault = new VaultDouble();
    const { shared } = await session(kv, vault);
    await shared.start();
    expect(shared.scheduleCapture("Private/a.md", "x")).toBe(false);
    expect(shared.scheduleCapture("Teamwork/a.md", "x")).toBe(false);
    vault.files.set("Team/a.md", enc("typed"));
    expect(shared.scheduleCapture("Team/a.md", "typed")).toBe(true);
    await wait(400);
    const paths = kv.list().filter((entry) => entry.key.startsWith("f.")).map((entry) => decodeRecord(entry.value).path);
    expect(paths).toEqual(["a.md"]);
    await shared.stop();
  });

  it("stopping never deletes local or remote files", async () => {
    const kv = new NatsKvDouble();
    const vault = new VaultDouble();
    vault.write("Team/plan.md", enc("draft"));
    const { shared } = await session(kv, vault);
    await shared.start();
    await wait();
    await shared.stop();
    expect(vault.read("Team/plan.md")).toBeDefined();
    const records = kv.list().filter((entry) => entry.key.startsWith("f.")).map((entry) => decodeRecord(entry.value));
    expect(records.every((record) => !record.deleted)).toBe(true);
  });

  it("retries an offline connection and stops on authentication errors", async () => {
    const kv = new NatsKvDouble();
    let calls = 0;
    const flaky = await session(kv, new VaultDouble(), {}, async () => { if (++calls < 2) throw new Error("connection refused"); return kv; });
    await flaky.shared.start();
    expect(flaky.shared.status.connectionState).toBe("OFFLINE");
    await wait(60);
    expect(flaky.connectFn).toHaveBeenCalledTimes(2);
    expect(flaky.shared.connected).toBe(true);
    await flaky.shared.stop();

    const denied = await session(kv, new VaultDouble(), {}, async () => { throw new Error("Authorization Violation"); });
    await denied.shared.start();
    await wait(30);
    expect(denied.connectFn).toHaveBeenCalledTimes(1);
    expect(denied.shared.status.connectionState).toBe("AUTH_ERROR");
    await denied.shared.stop();
  });

  it("keeps document-first merging off unless it was saved as true", () => {
    expect(sanitizeCollaboration(undefined).documentSync).toBe(false);
    expect(sanitizeCollaboration({ documentSync: "yes" }).documentSync).toBe(false);
    expect(sanitizeCollaboration({ documentSync: true }).documentSync).toBe(true);
  });
});
