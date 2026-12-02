import * as Y from "yjs";
import type { PluginLogger } from "../diagnostics.js";
import type { LiveDocRecord, LiveOutboxEntry } from "../local-store.js";
import { LiveTransport, type LivePort } from "./live-transport.js";
import { offlineConflict, type OfflineVersions } from "./offline-conflict.js";
import { diff3Merge } from "node-diff3";
import { applyTextChange, lines } from "./text-diff.js";

/** Transaction origin for updates that came from KV, the cache or a claimed merge; never re-published. */
export const REMOTE_ORIGIN = Symbol("flash-sync-live-remote");

export interface LiveDocStore {
  queueLive(entry: LiveOutboxEntry): Promise<void>;
  liveOutbox(fileId?: string): Promise<LiveOutboxEntry[]>;
  confirmLive(ids: string[]): Promise<void>;
  getLiveDoc(fileId: string): Promise<LiveDocRecord | undefined>;
  putLiveDoc(record: LiveDocRecord): Promise<void>;
}

export interface LiveDocOptions {
  fileId: string;
  port: LivePort;
  store: LiveDocStore;
  /** Writes the merged text to `f.<fileId>` as a live record; the record's revision once it holds the text. */
  materialize(text: string): Promise<number | undefined>;
  /** Only one open client writes the file after typing pauses; others defer. Defaults to true. */
  isLeader?(): boolean;
  batchMs?: number;
  idleMs?: number;
  compactCount?: number;
  compactBytes?: number;
  logger?: PluginLogger;
  /**
   * Offline typing overlapped other members' changes. The doc has already gone back to the
   * server's text; this keeps the device's version somewhere the member can find it.
   */
  onOfflineConflict?(versions: OfflineVersions): void | Promise<void>;
}

/** Transaction origin of the edit that returns the doc to the server's text after an offline conflict. */
export const OFFLINE_REVERT_ORIGIN = "flash-sync-offline-revert";

/** What the file engine knows about the note when it is opened. */
export interface LiveFileState {
  text: string;
  /** KV revision of `f.<fileId>`; undefined for a note never synced. */
  revision?: number;
  /** True when that record was written from Yjs text, so its content is already in the doc. */
  live?: boolean;
}

/** Stable client ID for the first content of a note, so two clients that seed the same text create the same Yjs items. */
export function seedClientId(fileId: string, text: string): number {
  let hash = 0x811c9dc5;
  for (const character of `${fileId}\0${text}`) {
    hash ^= character.codePointAt(0)!;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash & 0x3fffffff;
}

/** The file record whose text the doc is known to contain. */
interface FileMark { revision: number }

function seed(fileId: string, text: string, revision?: number): Uint8Array {
  const doc = new Y.Doc();
  doc.clientID = seedClientId(fileId, text);
  doc.transact(() => {
    doc.getText("md").insert(0, text);
    if (revision !== undefined) doc.getMap("meta").set("file", { revision } satisfies FileMark);
  });
  const update = Y.encodeStateAsUpdate(doc);
  doc.destroy();
  return update;
}

/**
 * One shared note as a Yjs document: local updates go to the durable live outbox and then
 * to KV in short batches, remote updates are applied idempotently, and the merged text is
 * written back to the Markdown record when typing pauses.
 */
export class LiveDoc {
  readonly doc = new Y.Doc();
  readonly text = this.doc.getText("md");
  private readonly transport: LiveTransport;
  private readonly listeners = new Set<() => void>();
  private base?: { text: string; state: Uint8Array };
  private persistChain: Promise<void> = Promise.resolve();
  private flushChain: Promise<void> = Promise.resolve();
  private batchTimer?: ReturnType<typeof setTimeout>;
  private idleTimer?: ReturnType<typeof setTimeout>;
  private materialized?: string;
  private remoteDepth = 0;
  private synced?: Uint8Array;
  private closed = false;
  online = false;

  constructor(private readonly options: LiveDocOptions) {
    this.transport = new LiveTransport(options.port, options.fileId, {
      onRemote: (update) => this.applyRemote(update),
      compactCount: options.compactCount, compactBytes: options.compactBytes,
    });
    this.doc.on("update", (update: Uint8Array, origin: unknown) => this.changed(update, origin));
  }

  get fileId(): string { return this.options.fileId; }

  /** True while a remote update is being applied; editors use it to keep remote edits out of undo. */
  get applyingRemote(): boolean { return this.remoteDepth > 0; }

  private applyRemote(update: Uint8Array): void {
    this.remoteDepth++;
    try { Y.applyUpdate(this.doc, update, REMOTE_ORIGIN); }
    finally { this.remoteDepth--; }
  }

  /** Subscribes to any text change, local or remote. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async open(file: LiveFileState): Promise<void> {
    const cached = await this.options.store.getLiveDoc(this.fileId);
    if (cached) {
      Y.applyUpdate(this.doc, cached.state, REMOTE_ORIGIN);
      this.base = cached.base;
      this.synced = cached.synced;
    }
    const pending = await this.options.store.liveOutbox(this.fileId);
    for (const entry of pending) Y.applyUpdate(this.doc, entry.update, REMOTE_ORIGIN);
    try {
      await this.transport.start();
      this.online = true;
      if (pending.length) await this.checkOffline(pending);
    } catch (error) {
      this.options.logger?.debug("live.offline_open", { reason: String(error) });
    }
    if (this.transport.empty) {
      const initial = cached || pending.length ? Y.encodeStateAsUpdate(this.doc) : seed(this.fileId, file.text, file.revision);
      // When another client initialized first, its text is already in the doc; our own seed would only duplicate it.
      const won = this.online ? await this.transport.initialize(initial) : true;
      this.options.logger?.debug("live.initialize", { fileId: this.fileId, won, online: this.online, length: file.text.length });
      if (won) Y.applyUpdate(this.doc, initial, REMOTE_ORIGIN);
    }
    if (file.revision !== undefined && !file.live) await this.mergeExternal(file.text, file.revision, this.base?.text);
    if (file.text === this.text.toString()) this.setBase();
    this.materialized = file.text;
    await this.flush();
    if (this.online && !(await this.options.store.liveOutbox(this.fileId)).length) {
      this.synced = Y.encodeStateAsUpdate(this.doc);
      await this.cache();
    }
  }

  /** Reconnect: read what was missed, then publish what is queued. */
  async resume(): Promise<void> {
    if (this.closed) return;
    try {
      if (!this.online) await this.transport.start();
      else await this.transport.catchUp();
      if (this.transport.empty) await this.transport.initialize(Y.encodeStateAsUpdate(this.doc));
      this.online = true;
    } catch (error) {
      this.online = false;
      this.options.logger?.debug("live.resume_failed", { fileId: this.fileId, reason: String(error) });
      return;
    }
    await this.persistChain;
    const pending = await this.options.store.liveOutbox(this.fileId);
    if (pending.length) await this.checkOffline(pending);
    await this.flush();
  }

  /** Publishes every queued local update as one merged batch; keeps them queued on failure. */
  flush(): Promise<void> {
    if (this.batchTimer) clearTimeout(this.batchTimer);
    this.batchTimer = undefined;
    const next = this.flushChain.catch(() => {}).then(() => this.flushOnce());
    this.flushChain = next;
    return next;
  }

  /**
   * A file change that did not come from Yjs (an older client, an edit while the note was
   * closed). The diff from the last known base is applied in a fork of that base, so
   * concurrent typing is kept; only the client that claims the revision publishes it.
   */
  async mergeExternal(next: string, revision: number, previous?: string): Promise<void> {
    if (revision <= this.fileRevision || next === this.text.toString()) return;
    const source = this.base && (previous === undefined || this.base.text === previous)
      ? this.base
      : { text: this.text.toString(), state: Y.encodeStateAsUpdate(this.doc) };
    const fork = new Y.Doc();
    Y.applyUpdate(fork, source.state);
    const before = Y.encodeStateVector(fork);
    applyTextChange(fork.getText("md"), next);
    fork.getMap("meta").set("file", { revision } satisfies FileMark);
    const update = Y.encodeStateAsUpdate(fork, before);
    fork.destroy();
    if (this.online) {
      try {
        if (await this.transport.claim(`r${revision}`, update)) return;
        if (await this.options.port.get(`y.${this.fileId}.u.r${revision}`)) return;
      } catch (error) {
        this.options.logger?.debug("live.remote_merge_deferred", { fileId: this.fileId, revision, reason: String(error) });
      }
    }
    Y.applyUpdate(this.doc, update, "external");
  }

  /**
   * The note changed on disk while no editor held it (autosave of a live session, an outside tool).
   * The diff from the file engine's last known text is applied in a fork of the doc's base, so
   * concurrent typing is kept, and goes out like any local typing. When the doc's base is not that
   * text, the texts are merged by lines. False when that merge conflicts; the caller then
   * falls back to a file edit.
   */
  async mergeLocalText(next: string, previous?: string): Promise<boolean> {
    if (this.closed) return false;
    if (next === this.text.toString()) return true;
    if (previous === undefined) return false;
    if (!this.base || this.base.text !== previous) {
      // The doc moved on since the file engine last saw the note: merge the three texts by lines.
      const merged = diff3Merge(lines(next), lines(previous), lines(this.text.toString()), { excludeFalseConflicts: true });
      if (merged.some((region) => region.conflict)) return false;
      applyTextChange(this.text, merged.flatMap((region) => region.ok ?? []).join(""));
      await this.persistChain;
      await this.flush();
      return true;
    }
    const fork = new Y.Doc();
    Y.applyUpdate(fork, this.base.state);
    const before = Y.encodeStateVector(fork);
    applyTextChange(fork.getText("md"), next);
    const update = Y.encodeStateAsUpdate(fork, before);
    fork.destroy();
    Y.applyUpdate(this.doc, update, "disk");
    await this.persistChain;
    await this.flush();
    return true;
  }

  /** A record of this note arrived through the file engine. */
  async noteRemoteFile(text: string, revision: number, live: boolean, previous?: string): Promise<void> {
    if (live) {
      if (text === this.text.toString()) { this.materialized = text; this.setBase(); }
      return;
    }
    await this.mergeExternal(text, revision, previous);
  }

  /** Highest file revision whose text the doc already contains. */
  get fileRevision(): number {
    const mark = this.doc.getMap("meta").get("file") as FileMark | undefined;
    return typeof mark?.revision === "number" ? mark.revision : 0;
  }

  /** Writes the merged text to the file record now, regardless of leadership. */
  async materialize(): Promise<boolean> {
    const text = this.text.toString();
    if (text === this.materialized) return true;
    let revision: number | undefined;
    try { revision = await this.options.materialize(text); }
    catch (error) { this.options.logger?.debug("live.materialize_failed", { reason: String(error) }); }
    if (revision === undefined) return false;
    this.materialized = text;
    if (!this.closed && revision > this.fileRevision) this.doc.getMap("meta").set("file", { revision } satisfies FileMark);
    if (text === this.text.toString()) this.setBase();
    await this.cache();
    if (!this.closed) await this.flush();
    return true;
  }

  async close(): Promise<void> {
    if (this.closed) return;
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = undefined;
    await this.flush().catch(() => {});
    if (this.online) await this.materialize().catch(() => false);
    await this.flush().catch(() => {});
    this.closed = true;
    if (this.batchTimer) clearTimeout(this.batchTimer);
    this.batchTimer = undefined;
    await this.cache();
    this.transport.stop();
    this.listeners.clear();
    this.doc.destroy();
  }

  private changed(update: Uint8Array, origin: unknown): void {
    if (this.closed) return;
    if (origin !== REMOTE_ORIGIN) {
      const entry: LiveOutboxEntry = { id: crypto.randomUUID(), fileId: this.fileId, update, createdAt: Date.now() };
      this.persistChain = this.persistChain.then(() => this.options.store.queueLive(entry))
        .catch((error: unknown) => this.options.logger?.error("live.persist_failed", error));
      if (!this.batchTimer) this.batchTimer = setTimeout(() => { this.batchTimer = undefined; this.background(this.flush()); }, this.options.batchMs ?? 50);
    }
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      this.idleTimer = undefined;
      if (!this.closed && this.online && (this.options.isLeader?.() ?? true)) this.background(this.materialize());
    }, this.options.idleMs ?? 1_500);
    for (const listener of this.listeners) listener();
  }

  /**
   * Timer-driven work runs detached from any caller. It may still be in flight when the
   * session shuts down and closes the local database, so its failures are logged here
   * instead of surfacing as unhandled rejections; queued updates stay in the outbox.
   */
  private background(work: Promise<unknown>): void {
    work.catch((error: unknown) => {
      if (this.closed || this.storeClosed(error)) this.options.logger?.debug("live.background_after_close", { reason: String(error) });
      else this.options.logger?.error("live.background_failed", error);
    });
  }

  private storeClosed(error: unknown): boolean {
    return error instanceof Error && error.name === "InvalidStateError";
  }

  private async flushOnce(): Promise<void> {
    if (this.closed) return;
    await this.persistChain;
    const pending = await this.options.store.liveOutbox(this.fileId);
    if (!pending.length || !this.online) return;
    try {
      await this.transport.publish(pending.length === 1 ? pending[0]!.update : Y.mergeUpdates(pending.map((entry) => entry.update)));
    } catch (error) {
      this.online = false;
      this.options.logger?.debug("live.publish_deferred", { reason: String(error), pending: pending.length });
      return;
    }
    await this.options.store.confirmLive(pending.map((entry) => entry.id));
    await this.persistChain;
    if (!(await this.options.store.liveOutbox(this.fileId)).length) this.synced = Y.encodeStateAsUpdate(this.doc);
    await this.cache();
    if (this.transport.needsCompaction && await this.transport.compact().catch(() => false) && (this.options.isLeader?.() ?? true)) {
      await this.materialize();
    }
  }

  /**
   * Before publishing typing queued while offline, compare three texts: the last fully
   * published state, that state plus the queued typing, and the server. Changes to
   * different lines merge as usual. When they touch the same lines, the doc returns to the
   * server's text and the device's version is handed to `onOfflineConflict`.
   */
  private async checkOffline(pending: LiveOutboxEntry[]): Promise<void> {
    const server = this.transport.serverState();
    if (!this.synced || !server) return;
    const text = (updates: Uint8Array[]): string | undefined => {
      const doc = new Y.Doc();
      try {
        for (const update of updates) Y.applyUpdate(doc, update);
        // Missing dependencies mean the comparison would be partial; merge as usual instead.
        return doc.store.pendingStructs || doc.store.pendingDs ? undefined : doc.getText("md").toString();
      } finally { doc.destroy(); }
    };
    const base = text([this.synced]);
    const local = text([this.synced, ...pending.map((entry) => entry.update)]);
    const serverText = text([server]);
    if (base === undefined || local === undefined || serverText === undefined) return;
    const versions = { base, local, server: serverText };
    if (!offlineConflict(versions)) return;
    this.options.logger?.debug("live.offline_conflict", { pending: pending.length });
    this.doc.transact(() => applyTextChange(this.text, serverText), OFFLINE_REVERT_ORIGIN);
    try { await this.options.onOfflineConflict?.(versions); }
    catch (error) { this.options.logger?.error("live.offline_copy_failed", error); }
  }

  private setBase(): void {
    this.base = { text: this.text.toString(), state: Y.encodeStateAsUpdate(this.doc) };
  }

  private async cache(): Promise<void> {
    if (this.doc.isDestroyed) return;
    await this.options.store.putLiveDoc({ fileId: this.fileId, state: Y.encodeStateAsUpdate(this.doc), base: this.base, synced: this.synced, updatedAt: Date.now() })
      .catch((error: unknown) => this.options.logger?.error("live.cache_failed", error));
  }
}
