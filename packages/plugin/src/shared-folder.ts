import { normalizePath } from "@flash-osidian-sync/protocol";
import type { CollaborationSettings } from "./collaboration.js";
import { memberFromUsername, presenceName, randomColor } from "./collaboration.js";
import { CONFLICT_REVIEW_FOLDER } from "./conflict-review-note.js";
import { SyncStatus, type KvPort, type VaultConnectionConfig } from "./connection.js";
import { errorSummary, type PluginLogger } from "./diagnostics.js";
import type { BlobPort } from "./blob-storage.js";
import type { ConflictHistoryEntry, ConflictRecord, LocalStore } from "./local-store.js";
import { LiveRoster, rosterSubject, type RosterMember, type RosterOptions } from "./live/roster.js";
import { LiveCollaboration, type LiveHandle } from "./live/live-collaboration.js";
import type { OfflineVersions } from "./live/offline-conflict.js";
import { MarkdownSyncEngine, type MarkdownVault } from "./markdown-sync.js";
import { PLUGIN_ID } from "./plugin-identity.js";

/** Normalizes user folder input ("/Team/", "Work\\Shared") to a vault-relative folder path. */
export function normalizeSharedFolder(input: string): string {
  const trimmed = input.trim().replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
  if (!trimmed) throw new Error("Choose a folder for collaboration.");
  let folder: string;
  try { folder = normalizePath(trimmed); }
  catch { throw new Error("Use a visible folder path without '.' or '..' parts."); }
  if (folder === CONFLICT_REVIEW_FOLDER || folder.startsWith(`${CONFLICT_REVIEW_FOLDER}/`)) {
    throw new Error("The conflict review folder cannot be shared.");
  }
  return folder;
}

/** True for the folder itself and everything beneath it. */
export function isInsideFolder(path: string, folder: string): boolean {
  return path === folder || path.startsWith(`${folder}/`);
}

/**
 * Presents one vault folder to a sync engine as if it were the vault root.
 * Local `<folder>/x` is remote `x`; paths outside the folder are invisible. A rename
 * across the boundary is reported as a delete (moved out) or a create (moved in).
 */
export class PrefixedVault implements MarkdownVault {
  private readonly modifyListeners = new Set<(path: string) => void>();
  private readonly deleteListeners = new Set<(path: string) => void>();
  private readonly renameListeners = new Set<(from: string, to: string) => void>();
  private readonly detach: Array<() => void> = [];

  constructor(private readonly inner: MarkdownVault, readonly folder: string) {}

  toLocal(path: string): string {
    return `${this.folder}/${path}`;
  }

  toRemote(path: string): string | undefined {
    return path.startsWith(`${this.folder}/`) ? path.slice(this.folder.length + 1) : undefined;
  }

  read(path: string): Uint8Array | undefined | Promise<Uint8Array | undefined> {
    return this.inner.read(this.toLocal(path));
  }

  write(path: string, content: Uint8Array): void | Promise<void> {
    return this.inner.write(this.toLocal(path), content);
  }

  async rename(from: string, to: string): Promise<void> {
    if (!this.inner.rename) throw new Error("Vault does not support rename");
    await this.inner.rename(this.toLocal(from), this.toLocal(to));
  }

  async remove(path: string): Promise<void> {
    await this.inner.remove?.(this.toLocal(path));
  }

  async listMarkdown(): Promise<Array<{ path: string; content: string }>> {
    return this.mapList(await this.inner.listMarkdown());
  }

  async listFiles(): Promise<Array<{ path: string; bytes: Uint8Array }>> {
    if (!this.inner.listFiles) return (await this.listMarkdown()).map((item) => ({ path: item.path, bytes: new TextEncoder().encode(item.content) }));
    return this.mapList(await this.inner.listFiles());
  }

  onModify(listener: (path: string) => void): () => void {
    this.ensureSubscribed();
    this.modifyListeners.add(listener);
    return () => { this.modifyListeners.delete(listener); this.releaseIfIdle(); };
  }

  onDelete(listener: (path: string) => void): () => void {
    this.ensureSubscribed();
    this.deleteListeners.add(listener);
    return () => { this.deleteListeners.delete(listener); this.releaseIfIdle(); };
  }

  onRename(listener: (from: string, to: string) => void): () => void {
    this.ensureSubscribed();
    this.renameListeners.add(listener);
    return () => { this.renameListeners.delete(listener); this.releaseIfIdle(); };
  }

  private mapList<T extends { path: string }>(items: T[]): T[] {
    const mapped: T[] = [];
    for (const item of items) {
      const path = this.toRemote(item.path);
      if (path !== undefined) mapped.push({ ...item, path });
    }
    return mapped;
  }

  private ensureSubscribed(): void {
    if (this.detach.length) return;
    this.detach.push(this.inner.onModify((path) => {
      const remote = this.toRemote(path);
      if (remote !== undefined) for (const listener of this.modifyListeners) listener(remote);
    }));
    const stopDelete = this.inner.onDelete?.((path) => {
      const remote = this.toRemote(path);
      if (remote !== undefined) for (const listener of this.deleteListeners) listener(remote);
    });
    if (stopDelete) this.detach.push(stopDelete);
    const stopRename = this.inner.onRename?.((from, to) => {
      const remoteFrom = this.toRemote(from);
      const remoteTo = this.toRemote(to);
      if (remoteFrom !== undefined && remoteTo !== undefined) for (const listener of this.renameListeners) listener(remoteFrom, remoteTo);
      else if (remoteFrom !== undefined) for (const listener of this.deleteListeners) listener(remoteFrom);
      else if (remoteTo !== undefined) for (const listener of this.modifyListeners) listener(remoteTo);
    });
    if (stopRename) this.detach.push(stopRename);
  }

  private releaseIfIdle(): void {
    if (this.modifyListeners.size || this.deleteListeners.size || this.renameListeners.size) return;
    for (const stop of this.detach.splice(0)) stop();
  }
}

export interface SharedFolderSessionOptions {
  settings: CollaborationSettings;
  deviceId: string;
  /** Whole-vault port; the session narrows it to the shared folder. */
  vault: MarkdownVault;
  inlineLimit: number;
  /** Optional S3 dedicated to the shared folder; without it, blob-dependent files stay local. */
  blob?: BlobPort;
  connect(config: VaultConnectionConfig, status: SyncStatus): Promise<KvPort>;
  openStore(name: string): Promise<LocalStore>;
  logger?: PluginLogger;
  /** Delay before the next automatic attempt; undefined stops retrying. */
  retryDelay?(attempt: number): number | undefined;
  /** Called when the list of connected members changes. */
  onRosterChange?(): void;
  /** Heartbeat timings; tests shorten them. */
  roster?: RosterOptions;
  /** Called after each state change, for status bars and settings. */
  onChange?(): void;
  /** Offline typing in a shared note overlapped others' changes; `localPath` now shows the server's text. */
  onOfflineConflict?(localPath: string, versions: OfflineVersions): void | Promise<void>;
  /** Live editing timings; tests shorten them. */
  live?: { batchMs?: number; idleMs?: number };
}

const defaultRetryDelay = (attempt: number): number | undefined => attempt > 5 ? undefined : Math.min(1_000 * 2 ** (attempt - 1), 15_000);

/**
 * Owns the shared folder's own connection, local store, status and engine. It reuses the
 * personal sync engine unchanged, so outbox, CAS, path ownership and conflicts behave the same.
 */
export class SharedFolderSession {
  readonly status = new SyncStatus();
  readonly folder: string;
  readonly member?: string;
  private engine?: MarkdownSyncEngine;
  private kv?: KvPort;
  private store?: LocalStore;
  private attempts = 0;
  private retryTimer?: ReturnType<typeof setTimeout>;
  private stopped = false;
  private starting?: Promise<void>;
  private live?: LiveCollaboration;
  private roster?: LiveRoster;
  private activePath?: string;
  private stopRosterChange?: () => void;
  private generation = 0;
  private readonly unsubscribe: () => void;

  constructor(private readonly options: SharedFolderSessionOptions) {
    this.folder = normalizeSharedFolder(options.settings.folder);
    this.member = memberFromUsername(options.settings.username, options.settings.vaultId);
    this.unsubscribe = this.status.subscribe(() => options.onChange?.());
  }

  /** The connected KV port, for features layered on the shared vault. */
  get remote(): KvPort | undefined { return this.engine ? this.kv : undefined; }

  get connected(): boolean { return Boolean(this.engine) && this.status.connected; }

  /** Changes each time live editing state is rebuilt, so editors know to bind again. */
  get liveGeneration(): number { return this.generation; }

  /** Opens a shared note for live editing; undefined when live editing is unavailable for it. */
  async openLive(localPath: string, editorText: string): Promise<LiveHandle | undefined> {
    if (!this.ownsPath(localPath) || !this.live || !this.connected) return undefined;
    return this.live.open(localPath.slice(this.folder.length + 1), editorText);
  }

  ownsPath(localPath: string): boolean {
    return isInsideFolder(localPath, this.folder);
  }

  /** Routes an editor change inside the folder to the shared engine; false when the path is not shared. */
  scheduleCapture(localPath: string, content: string): boolean {
    if (!this.ownsPath(localPath)) return false;
    const remote = localPath.slice(this.folder.length + 1);
    if (remote) this.engine?.scheduleCapture(remote, content);
    return true;
  }

  /** Unresolved conflicts of the shared folder, with paths shown as vault paths. */
  async conflicts(): Promise<ConflictRecord[]> {
    if (!this.store) return [];
    const local = (path: string) => `${this.folder}/${path}`;
    return (await this.store.unresolvedConflicts()).map((item) => ({ ...item, originalPath: local(item.originalPath), copyPath: local(item.copyPath) }));
  }

  async conflictHistory(): Promise<ConflictHistoryEntry[]> {
    return this.store ? this.store.conflictHistory() : [];
  }

  /** True when the conflict belongs to the shared folder; resolution then goes through this session's engine. */
  async ownsConflict(operationId: string): Promise<boolean> {
    return Boolean(await this.store?.getConflict(operationId));
  }

  private requireEngine(): MarkdownSyncEngine {
    if (!this.engine) throw new Error("Conflict resolution is unavailable until the shared folder is connected");
    return this.engine;
  }

  compareConflict(operationId: string): ReturnType<MarkdownSyncEngine["compareConflict"]> { return this.requireEngine().compareConflict(operationId); }
  refreshConflict(operationId: string): Promise<void> { return this.requireEngine().refreshConflict(operationId); }
  keepRemote(operationId: string): Promise<void> { return this.requireEngine().keepRemote(operationId); }
  keepLocalCopy(operationId: string): Promise<void> { return this.requireEngine().keepLocalCopy(operationId); }
  markResolved(operationId: string): Promise<void> { return this.requireEngine().markResolved(operationId); }

  start(): Promise<void> {
    this.stopped = false;
    this.starting ??= this.connectOnce().finally(() => { this.starting = undefined; });
    return this.starting;
  }

  /** A connectivity or resume signal: reconcile when live, otherwise start a fresh attempt series. */
  async resume(): Promise<void> {
    if (this.stopped) return;
    if (this.engine && this.status.connected) {
      await this.engine.reconcile().catch((error: unknown) => this.fail(error, false));
      await this.live?.resume();
      return;
    }
    this.clearRetry();
    this.attempts = 0;
    await this.start();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.clearRetry();
    await this.starting?.catch(() => {});
    await this.teardown();
    this.status.connected = false;
    this.status.connectionState = "UNCONFIGURED";
    this.status.refresh();
    this.unsubscribe();
  }

  private async connectOnce(): Promise<void> {
    const { settings, deviceId } = this.options;
    await this.teardown();
    this.attempts++;
    this.status.connectionState = "CONNECTING";
    this.status.connectionError = "";
    this.status.attachmentState = this.options.blob ? "CONFIGURED" : "NOT_CONFIGURED";
    this.status.connected = false;
    this.status.reconciled = false;
    this.status.refresh();
    try {
      const kv = await this.options.connect({ vaultId: settings.vaultId, bucket: `OBS_${settings.vaultId}_FILES`, server: settings.server,
        username: settings.username, passwordSecretKey: settings.passwordSecretKey }, this.status);
      this.kv = kv;
      if (this.stopped) { await this.teardown(); return; }
      const store = await this.options.openStore(`${PLUGIN_ID}-${deviceId}-${settings.vaultId}-shared`);
      this.store = store;
      const port = kv.livePort?.(settings.vaultId);
      const name = presenceName(settings) || deviceId;
      const live = port ? new LiveCollaboration({ vaultId: settings.vaultId, deviceId, member: this.member, port, kv, store,
        user: { name, color: settings.color || randomColor() }, inlineLimit: this.options.inlineLimit, logger: this.options.logger,
        batchMs: this.options.live?.batchMs, idleMs: this.options.live?.idleMs, documentFirst: settings.documentSync === true,
        onOfflineConflict: (path, versions) => this.options.onOfflineConflict?.(`${this.folder}/${path}`, versions) }) : undefined;
      this.live = live;
      if (port) {
        const roster = new LiveRoster(port, rosterSubject(settings.vaultId), { id: deviceId, name, color: settings.color || randomColor() }, this.options.roster);
        this.roster = roster;
        roster.setActivePath(this.activePath);
        this.stopRosterChange = roster.onChange(() => this.options.onRosterChange?.());
        roster.start();
        this.options.onRosterChange?.();
      }
      const engine = new MarkdownSyncEngine({ deviceId, member: this.member, vaultId: settings.vaultId,
        vault: new PrefixedVault(this.options.vault, this.folder), store, kv, status: this.status,
        inlineLimit: this.options.inlineLimit, logger: this.options.logger, blob: this.options.blob,
        live: live && { owns: (path) => live.owns(path), onRemoteText: (record, revision, previous) => live.onRemoteText(record, revision, previous),
          adopt: (path, text, previous, options) => live.adopt(path, text, previous, options) } });
      this.engine = engine;
      await engine.start();
      this.attempts = 0;
      this.generation++;
      this.status.refresh();
      this.options.logger?.debug("shared.connected", { vaultId: settings.vaultId });
    } catch (error) {
      await this.teardown();
      this.fail(error, true);
    }
  }

  private fail(error: unknown, retry: boolean): void {
    const auth = /auth|permission|password missing/i.test(String(error));
    this.status.lastError = errorSummary(error);
    this.status.connectionError = this.status.lastError;
    this.status.connected = false;
    this.status.connectionState = auth ? "AUTH_ERROR" : "OFFLINE";
    if (auth) this.status.value = "AUTH_ERROR";
    this.status.refresh();
    this.options.logger?.error("shared.connect_failed", error, { vaultId: this.options.settings.vaultId });
    if (!retry || auth || this.stopped) return;
    const delay = (this.options.retryDelay ?? defaultRetryDelay)(this.attempts);
    if (delay === undefined) return;
    this.status.retrying = true;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      this.status.retrying = false;
      void this.start();
    }, delay);
  }

  private clearRetry(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    this.status.retrying = false;
  }

  /** Connected members including you, or only you when the shared session is offline. */
  members(): RosterMember[] {
    if (this.roster) return this.roster.members();
    const { settings, deviceId } = this.options;
    return [{ id: deviceId, name: presenceName(settings) || deviceId, color: settings.color, path: this.activePath, self: true }];
  }

  /** The note in focus; paths outside the shared folder clear it. */
  setActiveNote(localPath: string | undefined): void {
    const inside = localPath && this.ownsPath(localPath) ? localPath.slice(this.folder.length + 1) : undefined;
    this.activePath = inside;
    this.roster?.setActivePath(inside);
    if (!this.roster) this.options.onRosterChange?.();
  }

  private async teardown(): Promise<void> {
    this.stopRosterChange?.(); this.stopRosterChange = undefined;
    this.roster?.stop(); this.roster = undefined;
    const live = this.live;
    this.live = undefined;
    if (live) { this.generation++; await live.close().catch(() => {}); }
    const engine = this.engine;
    this.engine = undefined;
    engine?.stop();
    await engine?.settle();
    const kv = this.kv;
    this.kv = undefined;
    await kv?.close?.().catch(() => {});
    this.store?.close();
    this.store = undefined;
  }
}
