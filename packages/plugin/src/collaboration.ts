import { MEMBER_NAME_PATTERN } from "@flash-osidian-sync/protocol";
import { normalizeSharedFolder } from "./shared-folder.js";

/** Per-device settings of the one shared folder. Secrets live in SecretStorage; only the key is stored here. */
export interface CollaborationSettings {
  enabled: boolean;
  folder: string;
  vaultId: string;
  server: string;
  username: string;
  passwordSecretKey: string;
  displayName: string;
  color: string;
  /** The team's S3, required while the shared folder is enabled; the personal S3 is never reused. */
  s3Endpoint: string;
  s3Bucket: string;
  s3Region: string;
  s3AccessKeyId: string;
  s3SecretKeySecretKey: string;
  /** Closed notes of the shared folder merge disk edits into their Yjs doc instead of publishing whole files. */
  documentSync: boolean;
}

export const DEFAULT_COLLABORATION: CollaborationSettings = {
  enabled: false, folder: "", vaultId: "", server: "", username: "", passwordSecretKey: "", displayName: "", color: "",
  s3Endpoint: "", s3Bucket: "", s3Region: "", s3AccessKeyId: "", s3SecretKeySecretKey: "", documentSync: false,
};

/** Cursor colors that read on light and dark themes and stay distinct from each other. */
export const CURSOR_COLORS = [
  "#e5484d", "#f76b15", "#ffb224", "#bf8700", "#5e9c1a", "#30a46c", "#12a594", "#05a2c2",
  "#0090ff", "#3e63dd", "#6e56cf", "#8e4ec6", "#ab4aba", "#d6409f", "#e93d82", "#a18072",
] as const;

const colorPattern = /^#[0-9a-f]{6}$/i;
const vaultIdPattern = /^[A-Za-z0-9_-]+$/;

/** A random palette color for members who do not pick one; it is saved, so it stays the same afterwards. */
export function randomColor(random: () => number = Math.random): string {
  return CURSOR_COLORS[Math.min(CURSOR_COLORS.length - 1, Math.floor(random() * CURSOR_COLORS.length))]!;
}

/** The member part of `fos-vault-<vaultId>@<member>`; undefined for the vault's own user. */
export function memberFromUsername(username: string, vaultId: string): string | undefined {
  const prefix = `fos-vault-${vaultId}@`;
  if (!username.startsWith(prefix)) return undefined;
  const member = username.slice(prefix.length);
  return MEMBER_NAME_PATTERN.test(member) ? member : undefined;
}

/** Fills missing fields from older data.json files and drops values of the wrong type. */
export function sanitizeCollaboration(value: unknown): CollaborationSettings {
  const input = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const text = (key: keyof CollaborationSettings): string => typeof input[key] === "string" ? input[key] as string : "";
  const color = text("color");
  return {
    enabled: input.enabled === true,
    folder: text("folder"), vaultId: text("vaultId"), server: text("server"), username: text("username"),
    passwordSecretKey: text("passwordSecretKey"), displayName: text("displayName").slice(0, 40),
    color: colorPattern.test(color) ? color.toLowerCase() : "",
    s3Endpoint: text("s3Endpoint"), s3Bucket: text("s3Bucket"), s3Region: text("s3Region"), s3AccessKeyId: text("s3AccessKeyId"),
    s3SecretKeySecretKey: text("s3SecretKeySecretKey"),
    documentSync: input.documentSync === true,
  };
}

export type CollaborationField = "folder" | "vaultId" | "server" | "username" | "password" | "displayName" | "color"
  | "s3Endpoint" | "s3Bucket" | "s3Region" | "s3AccessKeyId" | "s3Secret";
export type CollaborationErrors = Partial<Record<CollaborationField, string>>;

/** Validation for enabling the shared folder; disabled settings are always valid. */
export function validateCollaboration(settings: CollaborationSettings, hasPassword: boolean, personalVaultId: string, hasS3Secret = false): CollaborationErrors {
  const errors: CollaborationErrors = {};
  if (!settings.enabled) return errors;
  try { normalizeSharedFolder(settings.folder); }
  catch (error) { errors.folder = (error as Error).message; }
  if (!vaultIdPattern.test(settings.vaultId)) errors.vaultId = "Use the shared vault ID from your invitation.";
  else if (settings.vaultId === personalVaultId) errors.vaultId = "The shared vault must differ from this device's personal vault.";
  if (!settings.server.startsWith("wss://")) errors.server = "Use a wss:// server address.";
  if (!settings.username.trim()) errors.username = "Enter your member login.";
  if (!hasPassword) errors.password = "Enter your member password.";
  if (settings.color && !colorPattern.test(settings.color)) errors.color = "Use a color like #0090ff.";
  // One S3 serves the whole team, so a shared folder cannot be enabled without it.
  let secure = false;
  try { const url = new URL(settings.s3Endpoint); secure = url.protocol === "https:" && !url.username && !url.password; } catch { /* reported below */ }
  if (!secure) errors.s3Endpoint = "Enter the team's HTTPS S3 endpoint without embedded credentials.";
  if (!settings.s3Bucket.trim()) errors.s3Bucket = "Bucket is required.";
  if (!settings.s3Region.trim()) errors.s3Region = "Region is required.";
  if (!settings.s3AccessKeyId.trim()) errors.s3AccessKeyId = "Access key ID is required.";
  if (!hasS3Secret) errors.s3Secret = "Secret access key is required.";
  return errors;
}

/** True when the shared folder has its own S3 configured. */
export function sharedS3Configured(settings: CollaborationSettings): boolean {
  return Boolean(settings.s3Endpoint && settings.s3Bucket && settings.s3Region && settings.s3AccessKeyId && settings.s3SecretKeySecretKey);
}

/** Name shown next to the cursor: the chosen display name, else the member, else the login. */
export function presenceName(settings: CollaborationSettings): string {
  return settings.displayName.trim() || memberFromUsername(settings.username, settings.vaultId) || settings.username;
}
