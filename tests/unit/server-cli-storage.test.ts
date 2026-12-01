import { describe, expect, it, vi } from "vitest";
import { createCredentialStore, type StorageRecord } from "../../packages/server-cli/src/credential-store.js";
import { runImportCommand, runVaultCommand, type RunVaultCommandOptions } from "../../packages/server-cli/src/cli.js";
import { formatVaultResult } from "../../packages/server-cli/src/ui.js";

const record: StorageRecord = { vaultId: "team", s3Endpoint: "https://s3.team.example", s3Bucket: "team", s3Region: "eu-west-1", s3AccessKeyId: "team-key", s3SecretKey: "team-secret" };

function memoryStore() {
  const files = new Map<string, string>();
  const store = createCredentialStore({ rootDir: "/c", fs: {
    writeFileAtomically: async (path, contents) => { files.set(path, contents); },
    readFile: async (path) => { const value = files.get(path); if (value === undefined) throw new Error("ENOENT"); return value; },
    removeFile: async (path) => { files.delete(path); },
  } });
  return { files, store };
}

function options(store: ReturnType<typeof memoryStore>["store"], secret = "team-secret"): RunVaultCommandOptions {
  return {
    host: { platform: async () => ({ id: "debian", version: "13", arch: "amd64" }), pathExists: async () => false,
      readProtectedInput: async () => ({ content: `${secret}\n`, uid: 0, mode: 0o600 }) } as never,
    credentialStore: store, unattended: true, json: true, createAdapter: () => ({}) as never,
  };
}

const set = ["storage", "set", "--vault-id", "team", "--s3-endpoint", record.s3Endpoint, "--s3-bucket", "team", "--s3-region", "eu-west-1",
  "--s3-access-key-id", "team-key", "--s3-secret-input", "/root/s3-secret"];

describe("fos vault storage", () => {
  it("stores the team S3 in a protected record and shows it without the secret", async () => {
    const { files, store } = memoryStore();
    const result = await runVaultCommand(set, options(store));
    expect(JSON.stringify(result)).not.toContain("team-secret");
    expect([...files.keys()]).toEqual(["/c/vaults/team.s3.json"]);
    expect(await store.readStorage("team")).toEqual(record);
    const shown = await runVaultCommand(["storage", "show", "--vault-id", "team"], options(store));
    expect(shown).toMatchObject({ storage: { s3Bucket: "team", secret: "stored" } });
    expect(JSON.stringify(shown)).not.toContain("team-secret");
    expect(formatVaultResult(shown)).not.toContain("team-secret");
    await runVaultCommand(["storage", "clear", "--vault-id", "team"], options(store));
    expect(await store.readStorage("team")).toBeUndefined();
  });

  it("refuses an insecure endpoint, a missing field and an unprotected secret file", async () => {
    const { store } = memoryStore();
    const bad = set.map((part) => part === record.s3Endpoint ? "http://s3.team.example" : part);
    await expect(runVaultCommand(bad, options(store))).rejects.toThrow("S3_ENDPOINT_INVALID");
    await expect(runVaultCommand(set.filter((part, index) => part !== "--s3-bucket" && set[index - 1] !== "--s3-bucket"), options(store))).rejects.toThrow("S3_BUCKET_REQUIRED");
    const open = options(store);
    (open.host as { readProtectedInput: unknown }).readProtectedInput = async () => ({ content: "x", uid: 0, mode: 0o644 });
    await expect(runVaultCommand(set, open)).rejects.toThrow("UNPROTECTED_S3_SECRET_INPUT");
    expect(await store.readStorage("team")).toBeUndefined();
  });

  it("rejects a secret passed as an argument", async () => {
    const { store } = memoryStore();
    await expect(runVaultCommand([...set, "--s3-secret", "oops"], options(store))).rejects.toThrow("UNKNOWN_VAULT_OPTION");
  });
});

describe("member import with team S3", () => {
  const member = { kind: "vault" as const, vaultId: "team", member: "anna", username: "fos-vault-team@anna", password: "member-secret", endpoint: "wss://managed.example.test" };

  it("puts the stored S3 into the member handoff and refuses a member handoff without it", async () => {
    const render = vi.fn().mockResolvedValue({ uri: "obsidian://x", qr: "QR" });
    const base = { renderHandoff: render, discloseInteractiveSecrets: vi.fn() };
    const withStorage = { readVault: async () => member, readStorage: async () => record };
    await runImportCommand(["import", "--vault-id", "team", "--member", "anna"], { ...base, credentialStore: withStorage });
    expect(render).toHaveBeenCalledWith(expect.objectContaining({ s3Endpoint: record.s3Endpoint, s3SecretKey: "team-secret", member: "anna" }));

    const without = { readVault: async () => member, readStorage: async () => undefined };
    await expect(runImportCommand(["import", "--vault-id", "team", "--member", "anna"], { ...base, credentialStore: without })).rejects.toThrow("S3_STORAGE_REQUIRED");
    await runImportCommand(["import", "--vault-id", "team", "--member", "anna", "--without-storage"], { ...base, credentialStore: without });
    expect(render).toHaveBeenLastCalledWith(expect.objectContaining({ s3Endpoint: "", s3SecretKey: "" }));
  });
});
