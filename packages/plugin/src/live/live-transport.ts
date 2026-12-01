import * as Y from "yjs";

/** One KV change seen by a prefix watch; `value` is undefined for a delete or purge. */
export interface LiveEntry {
  key: string;
  value?: Uint8Array;
  revision: number;
}

/**
 * The slice of the shared-vault connection that live editing needs: KV keys under `y.`
 * and core NATS subjects under `fos.live.<vaultId>.` for presence. Nothing else is stored.
 */
export interface LivePort {
  get(key: string): Promise<{ value: Uint8Array; revision: number } | null>;
  put(key: string, value: Uint8Array): Promise<number>;
  create(key: string, value: Uint8Array): Promise<number>;
  update(key: string, value: Uint8Array, revision: number): Promise<number>;
  purge(key: string): Promise<void>;
  /** Current keys starting with `prefix` (which ends with a dot). */
  keys(prefix: string): Promise<string[]>;
  /** New changes to keys under `prefix`, without history. */
  watchPrefix(prefix: string, listener: (entry: LiveEntry) => void): Promise<() => void>;
  publish(subject: string, data: Uint8Array): void;
  subscribe(subject: string, listener: (data: Uint8Array) => void): () => void;
}

export const liveKeys = {
  prefix: (fileId: string): string => `y.${fileId}.`,
  snapshot: (fileId: string): string => `y.${fileId}.s`,
  update: (fileId: string, name: string): string => `y.${fileId}.u.${name}`,
};

export const liveSubjects = {
  awareness: (vaultId: string, fileId: string): string => `fos.live.${vaultId}.aw.${fileId}`,
};

export interface LiveTransportOptions {
  /** Called for each snapshot or update value; applying twice is harmless. */
  onRemote(update: Uint8Array): void;
  compactCount?: number;
  compactBytes?: number;
}

export const DEFAULT_COMPACT_COUNT = 200;
export const DEFAULT_COMPACT_BYTES = 256 * 1024;

function randomName(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(9));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Durable Yjs update log for one note in the shared bucket: `y.<fileId>.s` holds the
 * compacted snapshot and `y.<fileId>.u.<name>` holds updates merged since then.
 */
export class LiveTransport {
  private readonly updates = new Map<string, Uint8Array>();
  private snapshot?: { value: Uint8Array; revision: number };
  private stopWatch?: () => void;
  private compacting?: Promise<boolean>;

  constructor(private readonly port: LivePort, readonly fileId: string, private readonly options: LiveTransportOptions) {}

  get updateCount(): number { return this.updates.size; }

  get updateBytes(): number {
    let total = 0;
    for (const value of this.updates.values()) total += value.byteLength;
    return total;
  }

  /** Everything known to be on the server, merged; undefined before anything was read. */
  serverState(): Uint8Array | undefined {
    const parts = [...(this.snapshot ? [this.snapshot.value] : []), ...this.updates.values()];
    return parts.length ? Y.mergeUpdates(parts) : undefined;
  }

  /** True when no snapshot and no update exist for this note. */
  get empty(): boolean { return !this.snapshot && this.updates.size === 0; }

  /** Starts the live watch first, then reads existing keys, so nothing between the two is missed. */
  async start(): Promise<void> {
    this.stopWatch?.();
    this.stopWatch = await this.port.watchPrefix(liveKeys.prefix(this.fileId), (entry) => this.receive(entry));
    await this.catchUp();
  }

  /** Re-reads every key; used at start and after a reconnect. Duplicates are idempotent. */
  async catchUp(): Promise<void> {
    for (const key of await this.port.keys(liveKeys.prefix(this.fileId))) {
      const entry = await this.port.get(key);
      if (entry) this.receive({ key, value: entry.value, revision: entry.revision });
    }
  }

  stop(): void {
    this.stopWatch?.();
    this.stopWatch = undefined;
  }

  /** Publishes one merged batch of local updates. */
  async publish(update: Uint8Array): Promise<void> {
    const key = liveKeys.update(this.fileId, randomName());
    const revision = await this.port.put(key, update);
    this.receive({ key, value: update, revision });
  }

  /** Publishes under a fixed name only if nobody did before; false when another client won. */
  async claim(name: string, update: Uint8Array): Promise<boolean> {
    const key = liveKeys.update(this.fileId, name);
    try {
      const revision = await this.port.create(key, update);
      this.receive({ key, value: update, revision });
      return true;
    } catch {
      return false;
    }
  }

  /** Writes the first snapshot of a note; false when another client initialized it first. */
  async initialize(state: Uint8Array): Promise<boolean> {
    try {
      const revision = await this.port.create(liveKeys.snapshot(this.fileId), state);
      this.receive({ key: liveKeys.snapshot(this.fileId), value: state, revision });
      return true;
    } catch {
      const existing = await this.port.get(liveKeys.snapshot(this.fileId));
      if (existing) this.receive({ key: liveKeys.snapshot(this.fileId), value: existing.value, revision: existing.revision });
      return false;
    }
  }

  get needsCompaction(): boolean {
    return this.updates.size > (this.options.compactCount ?? DEFAULT_COMPACT_COUNT) ||
      this.updateBytes > (this.options.compactBytes ?? DEFAULT_COMPACT_BYTES);
  }

  /**
   * Merges the snapshot and the known updates, writes the snapshot by CAS, and only then
   * purges the merged update keys. A lost CAS race leaves everything in place.
   */
  compact(): Promise<boolean> {
    this.compacting ??= this.compactOnce().finally(() => { this.compacting = undefined; });
    return this.compacting;
  }

  private async compactOnce(): Promise<boolean> {
    const merged = new Map(this.updates);
    if (!merged.size) return false;
    const base = this.snapshot;
    const value = Y.mergeUpdates([...(base ? [base.value] : []), ...merged.values()]);
    const key = liveKeys.snapshot(this.fileId);
    let revision: number;
    try {
      revision = base ? await this.port.update(key, value, base.revision) : await this.port.create(key, value);
    } catch {
      return false;
    }
    this.receive({ key, value, revision });
    for (const name of merged.keys()) {
      this.updates.delete(name);
      await this.port.purge(name).catch(() => { /* A later compaction includes it again; duplicates are harmless. */ });
    }
    return true;
  }

  private receive(entry: LiveEntry): void {
    if (entry.key === liveKeys.snapshot(this.fileId)) {
      if (!entry.value) { this.snapshot = undefined; return; }
      if (this.snapshot && this.snapshot.revision >= entry.revision) return;
      this.snapshot = { value: entry.value, revision: entry.revision };
      this.options.onRemote(entry.value);
      return;
    }
    if (!entry.key.startsWith(`${liveKeys.prefix(this.fileId)}u.`)) return;
    if (!entry.value) { this.updates.delete(entry.key); return; }
    if (this.updates.has(entry.key)) return;
    this.updates.set(entry.key, entry.value);
    this.options.onRemote(entry.value);
  }
}
