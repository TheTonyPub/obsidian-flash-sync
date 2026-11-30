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
}

export const DEFAULT_COLLABORATION: CollaborationSettings = {
  enabled: false, folder: "", vaultId: "", server: "", username: "", passwordSecretKey: "", displayName: "", color: "",
};

/** Cursor colors that read on light and dark themes. */
export const CURSOR_COLORS = ["#e5484d", "#f76b15", "#ffb224", "#30a46c", "#12a594", "#0090ff", "#6e56cf", "#d6409f"] as const;

const colorPattern = /^#[0-9a-f]{6}$/i;
const vaultIdPattern = /^[A-Za-z0-9_-]+$/;

/** Stable default color, so the same member keeps a color across devices. */
export function defaultColor(name: string): string {
  let hash = 0;
  for (const character of name) hash = (hash * 31 + character.codePointAt(0)!) >>> 0;
  return CURSOR_COLORS[hash % CURSOR_COLORS.length]!;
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
  };
}

export type CollaborationField = "folder" | "vaultId" | "server" | "username" | "password" | "displayName" | "color";
export type CollaborationErrors = Partial<Record<CollaborationField, string>>;

/** Validation for enabling the shared folder; disabled settings are always valid. */
export function validateCollaboration(settings: CollaborationSettings, hasPassword: boolean, personalVaultId: string): CollaborationErrors {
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
  return errors;
}

/** Name shown next to the cursor: the chosen display name, else the member, else the login. */
export function presenceName(settings: CollaborationSettings): string {
  return settings.displayName.trim() || memberFromUsername(settings.username, settings.vaultId) || settings.username;
}
