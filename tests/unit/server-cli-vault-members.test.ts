import { describe, expect, it, vi } from "vitest";
import { addVaultUser, inspectVaultUser, renderManagedAuthorization, revokeVaultUser, rotateVaultUser, validateMemberName,
  vaultUsername, type ManagedAuthorization, type ManagedVaultUser, type VaultUserAdapter } from "../../packages/server-cli/src/vault-users.js";
import { parseManagedAuthorization } from "../../packages/server-cli/src/host-deployment.js";
import { renderNatsAuthorization } from "../../packages/server-cli/src/credentials.js";

const administrator = { username: "fos-admin", password: "admin-secret" };
const owner: ManagedVaultUser = { vaultId: "team", username: "fos-vault-team", passwordHash: "$2a$12$owner" };
const anna: ManagedVaultUser = { vaultId: "team", member: "anna", username: "fos-vault-team@anna", passwordHash: "$2a$12$anna" };
const boris: ManagedVaultUser = { vaultId: "team", member: "boris", username: "fos-vault-team@boris", passwordHash: "$2a$12$boris" };

function adapter(initial: ManagedVaultUser[] = []): VaultUserAdapter & Record<"readAuthorization" | "write", ReturnType<typeof vi.fn>> {
  const authorization: ManagedAuthorization = { administrator: { username: "fos-admin", passwordHash: "$2a$12$admin" }, users: initial };
  return {
    authenticate: vi.fn().mockImplementation(async (credentials: { password: string }) => credentials.password === "admin-secret"),
    readAuthorization: vi.fn().mockResolvedValue(authorization),
    validate: vi.fn().mockResolvedValue(undefined),
    write: vi.fn().mockResolvedValue(undefined),
    reload: vi.fn().mockResolvedValue(undefined),
    restore: vi.fn().mockResolvedValue(undefined),
  } as never;
}

const teamStorage = { vaultId: "team", s3Endpoint: "https://s3.team.example", s3Bucket: "team", s3Region: "eu-west-1", s3AccessKeyId: "team-key", s3SecretKey: "team-secret" };

const random = (size: number): Uint8Array => new Uint8Array(size).fill(9);

describe("fos vault members", () => {
  it("validates member names and builds unambiguous usernames", () => {
    expect(validateMemberName("anna")).toBe(true);
    expect(validateMemberName("a_b-1")).toBe(true);
    expect(validateMemberName("Anna!")).not.toBe(true);
    expect(validateMemberName("-anna")).not.toBe(true);
    expect(validateMemberName("a".repeat(33))).not.toBe(true);
    expect(vaultUsername("team")).toBe("fos-vault-team");
    expect(vaultUsername("team", "anna")).toBe("fos-vault-team@anna");
  });

  it("adds a member beside the vault user without touching it", async () => {
    const host = adapter([owner]);

    const result = await addVaultUser(host, administrator, "team", random, "anna");

    expect(result.created).toBe(true);
    expect(result.user).toMatchObject({ vaultId: "team", member: "anna", username: "fos-vault-team@anna" });
    expect(result.credential?.username).toBe("fos-vault-team@anna");
    const rendered = host.write.mock.calls[0]?.[0] as string;
    expect(rendered).toContain(owner.passwordHash);
    expect(rendered).toContain('user: "fos-vault-team@anna"');
    expect(rendered).toContain('"$KV.OBS_team_FILES.>"');
  });

  it("keeps members independent for inspect, rotate and revoke", async () => {
    await expect(inspectVaultUser(adapter([owner, anna]), administrator, "team", "anna")).resolves.toEqual(anna);
    await expect(inspectVaultUser(adapter([owner]), administrator, "team", "anna")).resolves.toBeUndefined();

    const rotateHost = adapter([owner, anna, boris]);
    const rotated = await rotateVaultUser(rotateHost, administrator, "team", random, "anna");
    const afterRotate = rotateHost.write.mock.calls[0]?.[0] as string;
    expect(rotated.credential.username).toBe("fos-vault-team@anna");
    expect(afterRotate).not.toContain(anna.passwordHash);
    expect(afterRotate).toContain(boris.passwordHash);
    expect(afterRotate).toContain(owner.passwordHash);

    const revokeHost = adapter([owner, anna, boris]);
    await revokeVaultUser(revokeHost, administrator, "team", "anna");
    const afterRevoke = revokeHost.write.mock.calls[0]?.[0] as string;
    expect(afterRevoke).not.toContain("fos-vault-team@anna");
    expect(afterRevoke).toContain(boris.passwordHash);
    expect(afterRevoke).toContain(owner.passwordHash);
  });

  it("rejects an invalid member before reading authorization", async () => {
    const host = adapter([owner]);
    await expect(addVaultUser(host, administrator, "team", random, "Anna!")).rejects.toThrow("MEMBER_NAME_INVALID");
    expect(host.readAuthorization).not.toHaveBeenCalled();
  });

  it("grants each user only its own live collaboration subjects", () => {
    const rendered = renderManagedAuthorization({ administrator: { username: "fos-admin", passwordHash: "$2a$12$admin" },
      users: [owner, anna, { vaultId: "other", username: "fos-vault-other", passwordHash: "$2a$12$other" }] });
    const annaBlock = rendered.slice(rendered.indexOf("fos-vault-team@anna"), rendered.indexOf("fos-vault-other"));
    expect(annaBlock.match(/"fos\.live\.team\.>"/g)).toHaveLength(2);
    expect(annaBlock).not.toContain("fos.live.other");
    const bootstrap = renderNatsAuthorization({
      administrator: { username: "fos-admin", password: "x", passwordHash: "$2a$12$admin" },
      vault: { username: "fos-vault-team", password: "y", passwordHash: "$2a$12$owner" },
    });
    expect(bootstrap.match(/"fos\.live\.team\.>"/g)).toHaveLength(2);
  });

  it("parses member users back from rendered authorization", () => {
    const rendered = renderManagedAuthorization({ administrator: { username: "fos-admin", passwordHash: "$2a$12$admin" }, users: [owner, anna] });
    expect(parseManagedAuthorization(rendered).users).toEqual([owner, anna]);
  });
});

describe("fos vault --member wiring", () => {
  const verification = () => ({
    authenticate: vi.fn().mockResolvedValue(true), status: vi.fn().mockResolvedValue(undefined),
    put: vi.fn().mockResolvedValue(undefined), get: vi.fn().mockResolvedValue(new TextEncoder().encode("fos-verify")),
    watch: vi.fn().mockResolvedValue(vi.fn()), crossBucketDenied: vi.fn().mockResolvedValue(true),
  });
  const base = {
    host: { platform: () => ({ distribution: "debian" as const, release: "13", architecture: "amd64" as const }) },
    unattended: true,
    credentialStore: { readAdministrator: async () => ({ kind: "administrator" as const, username: "fos-admin", password: "admin-secret", endpoint: "wss://managed.example.test" }) },
  };

  it("adds a member, verifies its own login and hands off a member import", async () => {
    const { runVaultCommand } = await import("../../packages/server-cli/src/cli.js");
    const host = adapter([owner]);
    const verify = verification();
    const output = { writeFileAtomically: vi.fn().mockResolvedValue(undefined) };
    const renderHandoff = vi.fn().mockResolvedValue({ uri: "obsidian://flash-sync-import?data=2.x", qr: "QR" });
    const writeVault = vi.fn().mockResolvedValue(undefined);

    await runVaultCommand(["add", "--mode", "native", "--vault-id", "team", "--member", "anna", "--secrets-output", "/root/anna", "--wss-endpoint", "wss://managed.example.test", "--keep"], {
      ...base, credentialStore: { ...base.credentialStore, writeVault, readStorage: async () => teamStorage, vaultPath: (id: string, member?: string) => `/x/${id}@${member}.json` },
      createAdapter: () => host, createVerificationAdapter: () => verify, secretOutput: output, renderHandoff,
    });

    expect(verify.authenticate).toHaveBeenCalledWith(expect.objectContaining({ username: "fos-vault-team@anna" }));
    expect(renderHandoff).toHaveBeenCalledWith(expect.objectContaining({ vaultId: "team", member: "anna", username: "fos-vault-team@anna",
      s3Endpoint: "https://s3.team.example", s3Bucket: "team", s3AccessKeyId: "team-key", s3SecretKey: "team-secret" }));
    expect(writeVault).toHaveBeenCalledWith("/x/team@anna.json", expect.objectContaining({ member: "anna", username: "fos-vault-team@anna" }), { owner: 0, mode: 0o600 });
    expect(output.writeFileAtomically).toHaveBeenCalledWith("/root/anna", expect.stringContaining("member anna"), { owner: 0, mode: 0o600 });
  });

  it("refuses a member without team S3 before creating any credential, unless told to skip it", async () => {
    const { runVaultCommand } = await import("../../packages/server-cli/src/cli.js");
    const host = adapter([owner]);
    const args = ["add", "--mode", "native", "--vault-id", "team", "--member", "anna", "--secrets-output", "/root/anna", "--wss-endpoint", "wss://managed.example.test"];
    const options = { ...base, credentialStore: { ...base.credentialStore, readStorage: async () => undefined }, createAdapter: () => host,
      createVerificationAdapter: () => verification(), secretOutput: { writeFileAtomically: vi.fn().mockResolvedValue(undefined) },
      renderHandoff: vi.fn().mockResolvedValue({ uri: "obsidian://x", qr: "QR" }) };
    await expect(runVaultCommand(args, options)).rejects.toThrow("S3_STORAGE_REQUIRED");
    expect(host.write).not.toHaveBeenCalled();
    await runVaultCommand([...args, "--without-storage"], options);
    expect(host.write).toHaveBeenCalled();
  });

  it("revokes only the named member and its retained record", async () => {
    const { runVaultCommand } = await import("../../packages/server-cli/src/cli.js");
    const host = adapter([owner, anna, boris]);
    const removeVault = vi.fn().mockResolvedValue(undefined);

    await runVaultCommand(["revoke", "--mode", "native", "--vault-id", "team", "--member", "anna"], {
      ...base, credentialStore: { ...base.credentialStore, removeVault }, createAdapter: () => host,
    });

    expect(removeVault).toHaveBeenCalledWith("team", "anna");
    expect(host.write.mock.calls[0]?.[0]).not.toContain("fos-vault-team@anna");
  });

  it("rejects an invalid member before authenticating", async () => {
    const { runVaultCommand } = await import("../../packages/server-cli/src/cli.js");
    const host = adapter([owner]);
    await expect(runVaultCommand(["revoke", "--mode", "native", "--vault-id", "team", "--member", "Anna!"], { ...base, createAdapter: () => host }))
      .rejects.toThrow("MEMBER_NAME_INVALID");
    expect(host.authenticate).not.toHaveBeenCalled();
  });

  it("regenerates a retained member handoff", async () => {
    const { runImportCommand } = await import("../../packages/server-cli/src/cli.js");
    const record = { kind: "vault" as const, vaultId: "team", member: "anna", username: "fos-vault-team@anna", password: "member-secret", endpoint: "wss://managed.example.test" };
    const readVault = vi.fn().mockResolvedValue(record);
    const renderHandoff = vi.fn().mockResolvedValue({ uri: "obsidian://x", qr: "QR" });

    await runImportCommand(["import", "--vault-id", "team", "--member", "anna"], {
      credentialStore: { readVault, readStorage: async () => teamStorage, readAdministrator: base.credentialStore.readAdministrator }, renderHandoff, discloseInteractiveSecrets: vi.fn(),
    });

    expect(readVault).toHaveBeenCalledWith("team", "anna");
    expect(renderHandoff).toHaveBeenCalledWith(expect.objectContaining({ member: "anna", username: "fos-vault-team@anna" }));
  });
});

describe("member credentials and handoffs", () => {
  it("stores a member record beside the vault record and keeps them separate", async () => {
    const { createCredentialStore } = await import("../../packages/server-cli/src/credential-store.js");
    const files = new Map<string, string>();
    const store = createCredentialStore({ rootDir: "/c", fs: {
      writeFileAtomically: async (path, contents) => { files.set(path, contents); },
      readFile: async (path) => { const value = files.get(path); if (value === undefined) throw new Error("ENOENT"); return value; },
      removeFile: async (path) => { files.delete(path); },
    } });
    const endpoint = "wss://sync.example.test";
    await store.writeVault({ kind: "vault", vaultId: "team", username: "fos-vault-team", password: "p1", endpoint });
    await store.writeVault({ kind: "vault", vaultId: "team", member: "anna", username: "fos-vault-team@anna", password: "p2", endpoint });

    expect([...files.keys()].sort()).toEqual(["/c/vaults/team.json", "/c/vaults/team@anna.json"]);
    expect((await store.readVault("team", "anna"))?.password).toBe("p2");
    expect((await store.readVault("team"))?.password).toBe("p1");
    await expect(store.writeVault({ kind: "vault", vaultId: "team", member: "anna", username: "fos-vault-team", password: "x", endpoint }))
      .rejects.toThrow("record validation");
    await store.removeVault("team", "anna");
    expect(await store.readVault("team", "anna")).toBeUndefined();
    expect(await store.readVault("team")).toBeDefined();
  });

  it("carries the member through the import payload the plugin decodes", async () => {
    const { buildImportHandoff } = await import("../../packages/server-cli/src/handoff-builder.js");
    const { decryptTransfer } = await import("../../packages/plugin/src/config-transfer.js");
    const config = { vaultId: "team", server: "wss://sync.example.test", username: "fos-vault-team@anna", password: "member-secret",
      s3Endpoint: "", s3Bucket: "", s3Region: "us-east-1", s3AccessKeyId: "", s3SecretKey: "", inlineLimit: 262144 };

    const withMember = await buildImportHandoff({ ...config, member: "anna" }, { renderQr: () => "QR" });
    const decoded = await decryptTransfer(new URL(withMember.uri).searchParams.get("data")!, "");
    expect(decoded.member).toBe("anna");

    const plain = await buildImportHandoff({ ...config, username: "fos-vault-team" }, { renderQr: () => "QR" });
    expect((await decryptTransfer(new URL(plain.uri).searchParams.get("data")!, "")).member).toBeUndefined();

    await expect(buildImportHandoff({ ...config, member: "boris" }, { renderQr: () => "QR" })).rejects.toThrow("Invalid import handoff");
  });

  it("rejects a decoded payload with an invalid member", async () => {
    const { decryptTransfer } = await import("../../packages/plugin/src/config-transfer.js");
    const payload = { vaultId: "team", server: "wss://sync.example.test", username: "fos-vault-team@x", natsPassword: "p",
      s3Endpoint: "", s3Bucket: "", s3Region: "us-east-1", s3AccessKeyId: "", s3SecretKey: "", inlineLimit: 262144, member: "Bad Name" };
    await expect(decryptTransfer(`2.${Buffer.from(JSON.stringify(payload)).toString("base64url")}`, "")).rejects.toThrow("Invalid member");
  });
});
