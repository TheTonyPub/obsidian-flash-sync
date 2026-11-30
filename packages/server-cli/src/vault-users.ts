import { generateVaultCredential, type NatsCredential, type RandomBytes } from "./credentials.js";
import { vaultBucketName, type AdministratorCredentials } from "./vault-admin.js";

export interface ManagedVaultUser {
  vaultId: string;
  /** Set for a per-person member of a shared vault; absent for the vault's own user. */
  member?: string;
  username: string;
  passwordHash: string;
}

export interface ManagedAdministrator {
  username: "fos-admin";
  passwordHash: string;
}

export interface ManagedAuthorization {
  administrator: ManagedAdministrator;
  users: readonly ManagedVaultUser[];
}

export interface VaultUserAdapter {
  authenticate(credentials: AdministratorCredentials): Promise<boolean>;
  readAuthorization(): Promise<ManagedAuthorization>;
  validate(renderedAuthorization: string): Promise<void>;
  write(renderedAuthorization: string): Promise<void>;
  reload(): Promise<void>;
  restore(renderedAuthorization: string): Promise<void>;
}

export interface VaultUserResult {
  created: boolean;
  user: ManagedVaultUser;
  credential?: NatsCredential;
}

const vaultIdPattern = /^[A-Za-z0-9_-]+$/;
const memberPattern = /^[a-z0-9][a-z0-9_-]{0,31}$/;

function requireVaultId(vaultId: string): void {
  if (!vaultIdPattern.test(vaultId)) throw new Error("VAULT_ID_REQUIRED");
}

export const validateMemberName = (value: string): true | string =>
  memberPattern.test(value) || "Use 1-32 lowercase letters, digits, underscores or hyphens, starting with a letter or digit.";

function requireMember(member: string | undefined): void {
  if (member !== undefined && validateMemberName(member) !== true) throw new Error("MEMBER_NAME_INVALID");
}

/** `@` never occurs in a vault ID, so member usernames parse unambiguously. */
export function vaultUsername(vaultId: string, member?: string): string {
  return member === undefined ? `fos-vault-${vaultId}` : `fos-vault-${vaultId}@${member}`;
}

/** Inverse of `vaultUsername`; undefined for names that are not managed vault users. */
export function parseVaultUsername(username: string): { vaultId: string; member?: string } | undefined {
  if (!username.startsWith("fos-vault-")) return undefined;
  const rest = username.slice("fos-vault-".length);
  const at = rest.indexOf("@");
  const vaultId = at < 0 ? rest : rest.slice(0, at);
  const member = at < 0 ? undefined : rest.slice(at + 1);
  if (!vaultIdPattern.test(vaultId) || (member !== undefined && !memberPattern.test(member))) return undefined;
  return member === undefined ? { vaultId } : { vaultId, member };
}

/** Subjects for ephemeral collaboration traffic; never captured by a JetStream stream. */
export function liveSubject(vaultId: string): string {
  return `fos.live.${vaultId}.>`;
}

async function requireAdministrator(adapter: VaultUserAdapter, credentials: AdministratorCredentials): Promise<void> {
  if (credentials.username !== "fos-admin" || !credentials.password || !await adapter.authenticate(credentials)) {
    throw new Error("ADMIN_AUTH_REQUIRED");
  }
}

function scopedUser(user: ManagedVaultUser): string {
  const bucket = vaultBucketName(user.vaultId);
  const stream = `KV_${bucket}`;
  return `    { user: "${user.username}", password: "${user.passwordHash}"
      permissions: {
        publish: { allow: [
          "$KV.${bucket}.>",
          "$JS.API.STREAM.INFO.${stream}",
          "$JS.API.DIRECT.GET.${stream}",
          "$JS.API.STREAM.MSG.GET.${stream}",
          "$JS.API.CONSUMER.CREATE.${stream}.>",
          "$JS.API.CONSUMER.INFO.${stream}.>",
          "$JS.API.CONSUMER.DELETE.${stream}.>",
          "$JS.API.CONSUMER.MSG.NEXT.${stream}.>",
          "${liveSubject(user.vaultId)}"
        ] }
        subscribe: { allow: ["_INBOX.>", "$KV.${bucket}.>", "${liveSubject(user.vaultId)}"] }
      }
    }`;
}

/** Renders only bcrypt hashes; plaintext passwords never enter managed configuration. */
export function renderManagedAuthorization(authorization: ManagedAuthorization): string {
  return `# fos-managed-authorization:start\nauthorization {\n  users: [\n    { user: "${authorization.administrator.username}", password: "${authorization.administrator.passwordHash}" },\n${authorization.users.map(scopedUser).join(",\n")}\n  ]\n}\n# fos-managed-authorization:end\n`;
}

async function updateUsers(adapter: VaultUserAdapter, before: ManagedAuthorization, users: readonly ManagedVaultUser[]): Promise<void> {
  const previous = renderManagedAuthorization(before);
  const next = renderManagedAuthorization({ ...before, users });
  await adapter.validate(next);
  try {
    await adapter.write(next);
    await adapter.reload();
  } catch (error) {
    await adapter.restore(previous).catch(() => {});
    throw error;
  }
}

function sameUser(item: ManagedVaultUser, vaultId: string, member: string | undefined): boolean {
  return item.vaultId === vaultId && item.member === member;
}

function existingFor(users: readonly ManagedVaultUser[], vaultId: string, member?: string): ManagedVaultUser | undefined {
  const username = vaultUsername(vaultId, member);
  const user = users.find((item) => sameUser(item, vaultId, member) || item.username === username);
  if (user && (!sameUser(user, vaultId, member) || user.username !== username)) throw new Error("VAULT_USER_COLLISION");
  return user;
}

function managedUser(vaultId: string, member: string | undefined, credential: NatsCredential): ManagedVaultUser {
  return member === undefined
    ? { vaultId, username: credential.username, passwordHash: credential.passwordHash }
    : { vaultId, member, username: credential.username, passwordHash: credential.passwordHash };
}

/** Read-only preflight shared by guided creation and mutation-time checks. */
export async function inspectVaultUser(adapter: VaultUserAdapter, administrator: AdministratorCredentials, vaultId: string,
  member?: string): Promise<ManagedVaultUser | undefined> {
  requireMember(member);
  await requireAdministrator(adapter, administrator);
  requireVaultId(vaultId);
  return existingFor((await adapter.readAuthorization()).users, vaultId, member);
}

export async function addVaultUser(adapter: VaultUserAdapter, administrator: AdministratorCredentials, vaultId: string,
  randomBytes: RandomBytes, member?: string): Promise<VaultUserResult> {
  requireMember(member);
  await requireAdministrator(adapter, administrator);
  requireVaultId(vaultId);
  const before = await adapter.readAuthorization();
  const existing = existingFor(before.users, vaultId, member);
  if (existing) return { created: false, user: existing };
  const credential = generateVaultCredential(vaultId, randomBytes, member);
  const user = managedUser(vaultId, member, credential);
  await updateUsers(adapter, before, [...before.users, user]);
  return { created: true, user, credential };
}

export async function rotateVaultUser(adapter: VaultUserAdapter, administrator: AdministratorCredentials, vaultId: string,
  randomBytes: RandomBytes, member?: string): Promise<{ user: ManagedVaultUser; credential: NatsCredential }> {
  requireMember(member);
  await requireAdministrator(adapter, administrator);
  requireVaultId(vaultId);
  const before = await adapter.readAuthorization();
  const existing = existingFor(before.users, vaultId, member);
  if (!existing) throw new Error("VAULT_USER_NOT_FOUND");
  const credential = generateVaultCredential(vaultId, randomBytes, member);
  const user = managedUser(vaultId, member, credential);
  await updateUsers(adapter, before, before.users.map((item) => sameUser(item, vaultId, member) ? user : item));
  return { user, credential };
}

export async function revokeVaultUser(adapter: VaultUserAdapter, administrator: AdministratorCredentials, vaultId: string,
  member?: string): Promise<void> {
  requireMember(member);
  await requireAdministrator(adapter, administrator);
  requireVaultId(vaultId);
  const before = await adapter.readAuthorization();
  if (!existingFor(before.users, vaultId, member)) throw new Error("VAULT_USER_NOT_FOUND");
  await updateUsers(adapter, before, before.users.filter((item) => !sameUser(item, vaultId, member)));
}
