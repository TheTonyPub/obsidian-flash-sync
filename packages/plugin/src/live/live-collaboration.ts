import { decodeRecord, encodeRecord, sha256Hex, type RemoteFileRecord } from "@flash-osidian-sync/protocol";
import type { KvPort } from "../connection.js";
import type { PluginLogger } from "../diagnostics.js";
import type { LocalStore } from "../local-store.js";
import { LivePresence, type PresenceUser } from "./awareness.js";
import { LiveDoc } from "./live-doc.js";
import { liveKeys, liveSubjects, type LivePort } from "./live-transport.js";
import type { OfflineVersions } from "./offline-conflict.js";

export interface LiveCollaborationOptions {
  vaultId: string;
  deviceId: string;
  member?: string;
  port: LivePort;
  kv: Pick<KvPort, "get" | "update">;
  store: LocalStore;
  user: PresenceUser;
  inlineLimit: number;
  logger?: PluginLogger;
  batchMs?: number;
  idleMs?: number;
  /** Every synced text note is live-capable, not only notes already edited live. */
  documentFirst?: boolean;
  /** Offline typing in `path` overlapped others' changes; the note now shows the server's text. */
  onOfflineConflict?(path: string, versions: OfflineVersions): void | Promise<void>;
}

/** An open live note handed to an editor; call `release` when the editor lets go. */
export interface LiveHandle {
  readonly doc: LiveDoc;
  readonly presence: LivePresence;
  release(): Promise<void>;
}

interface Session {
  fileId: string;
  path: string;
  doc: LiveDoc;
  presence: LivePresence;
  refs: number;
  ready: Promise<void>;
}

/** Live notes of one shared vault, keyed by fileId, with paths in the shared vault's namespace. */
export class LiveCollaboration {
  private readonly sessions = new Map<string, Session>();
  private closed = false;

  constructor(private readonly options: LiveCollaborationOptions) {}

  /** True while an editor holds this path live; the file engine then leaves it alone. */
  owns(path: string): boolean {
    for (const session of this.sessions.values()) if (session.path === path) return true;
    return false;
  }

  /** Opens a synced note live; undefined for notes the shared vault does not know yet. */
  async open(path: string, editorText: string, force = false): Promise<LiveHandle | undefined> {
    if (this.closed) return undefined;
    const entry = await this.options.store.getFileByPath(path);
    if (!entry || entry.deleted || entry.kind === "blob") return undefined;
    let session = this.sessions.get(entry.fileId);
    // Unsynced file edits publish first; a note goes live once the file engine is caught up.
    // A note that is already live stays live, for example while its rename uploads.
    if (!session && entry.state !== "synced" && !force) return undefined;
    if (!session) {
      const created: Session = { fileId: entry.fileId, path, refs: 0, ready: Promise.resolve(),
        doc: undefined as unknown as LiveDoc, presence: undefined as unknown as LivePresence };
      created.doc = new LiveDoc({
        fileId: entry.fileId, port: this.options.port, store: this.options.store, logger: this.options.logger,
        batchMs: this.options.batchMs, idleMs: this.options.idleMs,
        isLeader: () => created.presence.isLeader(),
        materialize: (text) => this.materialize(entry.fileId, text),
        onOfflineConflict: (versions) => this.options.onOfflineConflict?.(created.path, versions),
      });
      created.presence = new LivePresence(created.doc.doc, this.options.port,
        liveSubjects.awareness(this.options.vaultId, entry.fileId), this.options.user);
      created.ready = (async () => {
        const remote = await this.options.kv.get(`f.${entry.fileId}`);
        let live = false;
        let revision = entry.remoteRevision;
        let text = editorText;
        if (remote) {
          try {
            const record = decodeRecord(remote.value);
            if (!record.deleted && record.content !== undefined) {
              live = record.origin.live === true;
              revision = remote.revision;
              if (!live) text = record.content;
            }
          } catch (error) {
            this.options.logger?.error("live.open_record_undecodable", error, { fileId: entry.fileId, revision: remote.revision });
          }
        }
        await created.doc.open({ text, revision, live });
        created.presence.start();
      })();
      this.sessions.set(entry.fileId, created);
      session = created;
    }
    session.refs++;
    session.path = path;
    try {
      await session.ready;
    } catch (error) {
      await this.release(session);
      throw error;
    }
    if (this.closed) {
      // The shared session shut down while this note was opening.
      await this.release(session);
      return undefined;
    }
    const opened = session;
    let released = false;
    return {
      doc: opened.doc, presence: opened.presence,
      release: async () => { if (!released) { released = true; await this.release(opened); } },
    };
  }

  /**
   * A Markdown note changed on disk while no editor holds it. When the note is live-capable
   * (synced, and open live or last written from Yjs) the change is merged into its doc as
   * typing; false means the caller must publish it as an ordinary file edit.
   */
  async adopt(path: string, text: string, previous: string | undefined, options: { force?: boolean } = {}): Promise<boolean> {
    if (this.closed || previous === undefined) return false;
    const entry = await this.options.store.getFileByPath(path);
    if (!entry || entry.deleted || entry.kind === "blob" || (entry.state !== "synced" && !options.force)) return false;
    if (!this.sessions.has(entry.fileId) && !options.force) {
      // A checkpoint is a doc cache that was fully published once; with it the three-way merge needs no live head.
      const checkpoint = await this.options.store.getLiveDoc(entry.fileId);
      const hasCheckpoint = Boolean(checkpoint?.base && checkpoint.synced);
      let live = false;
      if (!hasCheckpoint) {
        let head: Awaited<ReturnType<typeof this.options.kv.get>> | undefined;
        try { head = await this.options.kv.get(`f.${entry.fileId}`); } catch { head = undefined; }
        try { live = Boolean(head && decodeRecord(head.value).origin.live === true); } catch { /* Not a live record. */ }
      }
      if (!hasCheckpoint && !live) {
        if (!this.options.documentFirst) { this.options.logger?.debug("live.adopt", { fileId: entry.fileId, result: "not-live" }); return false; }
        // Without a checkpoint the doc is seeded from the file text, which is only safe while the server can be asked first.
        try { await this.options.port.keys(liveKeys.prefix(entry.fileId)); }
        catch { this.options.logger?.debug("live.adopt", { fileId: entry.fileId, result: "offline" }); return false; }
      }
    }
    let handle: LiveHandle | undefined;
    try {
      handle = await this.open(path, previous, options.force === true);
      if (!handle) { this.options.logger?.debug("live.adopt", { fileId: entry.fileId, result: "not-opened" }); return false; }
      const merged = await handle.doc.mergeLocalText(text, previous);
      this.options.logger?.debug("live.adopt", { fileId: entry.fileId, result: merged ? "merged" : "base-mismatch", length: text.length });
      return merged;
    } catch (error) {
      this.options.logger?.error("live.adopt_failed", error, { fileId: entry.fileId });
      return false;
    } finally {
      await handle?.release();
    }
  }

  /** Called by the file engine for a text record of a path this class owns. */
  onRemoteText(record: RemoteFileRecord, revision: number, previous?: string): void {
    const session = this.sessions.get(record.fileId);
    if (!session || record.content === undefined) return;
    session.path = record.path;
    void session.ready.then(() => session.doc.noteRemoteFile(record.content!, revision, record.origin.live === true, previous))
      .catch((error: unknown) => this.options.logger?.error("live.remote_merge_failed", error));
  }

  async resume(): Promise<void> {
    await Promise.all([...this.sessions.values()].map((session) => session.ready.then(() => session.doc.resume()).catch(() => {})));
  }

  async close(): Promise<void> {
    this.closed = true;
    await Promise.all([...this.sessions.values()].map((session) => this.dispose(session)));
  }

  /** Writes merged text into the Markdown record by CAS, so closed notes and old clients see it. */
  async materialize(fileId: string, text: string): Promise<number | undefined> {
    const bytes = new TextEncoder().encode(text);
    if (bytes.byteLength > this.options.inlineLimit || !this.options.kv.update) return undefined;
    for (let attempt = 0; attempt < 4; attempt++) {
      const head = await this.options.kv.get(`f.${fileId}`);
      if (!head) return undefined;
      const record = decodeRecord(head.value);
      if (record.deleted || record.kind !== "text") return undefined;
      if (record.content === text) return head.revision;
      const origin: RemoteFileRecord["origin"] = { deviceId: this.options.deviceId, operationId: crypto.randomUUID(), clientTime: Date.now(), live: true };
      if (this.options.member) origin.member = this.options.member;
      const next: RemoteFileRecord = { ...record, content: text, contentHash: sha256Hex(bytes), size: bytes.byteLength,
        origin, basedOnRevision: head.revision };
      try {
        return await this.options.kv.update(`f.${fileId}`, encodeRecord(next), head.revision);
      } catch (error) {
        this.options.logger?.debug("live.materialize_retry", { attempt, reason: String(error) });
      }
    }
    return undefined;
  }

  private async release(session: Session): Promise<void> {
    session.refs--;
    if (session.refs > 0) return;
    await this.dispose(session);
  }

  private async dispose(session: Session): Promise<void> {
    if (this.sessions.get(session.fileId) !== session) return;
    this.sessions.delete(session.fileId);
    await session.ready.catch(() => {});
    session.presence.stop();
    await session.doc.close();
  }
}
