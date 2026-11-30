import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate, removeAwarenessStates } from "y-protocols/awareness";
import type * as Y from "yjs";
import type { LivePort } from "./live-transport.js";

export interface PresenceUser {
  name: string;
  color: string;
}

export interface Peer extends PresenceUser {
  clientId: number;
}

const REMOTE = "remote";

/** `#rrggbb` with an alpha suffix, used for selection highlights. */
function light(color: string): string {
  return /^#[0-9a-f]{6}$/i.test(color) ? `${color}33` : color;
}

/**
 * Cursor and presence state for one open note, sent on a core NATS subject and never
 * stored. y-protocols renews the local state every 15 s and drops peers silent for 30 s.
 */
export class LivePresence {
  readonly awareness: Awareness;
  private readonly listeners = new Set<() => void>();
  private stopSubscription?: () => void;
  private timer?: ReturnType<typeof setTimeout>;
  private lastPublish = 0;
  private stopped = false;

  constructor(doc: Y.Doc, private readonly port: LivePort, private readonly subject: string,
    user: PresenceUser, private readonly throttleMs = 100) {
    this.awareness = new Awareness(doc);
    this.awareness.setLocalStateField("user", { name: user.name, color: user.color, colorLight: light(user.color) });
    this.awareness.on("update", ({ added, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
      if (this.stopped) return;
      if (origin !== REMOTE) this.schedule();
      else if (added.some((id) => id !== this.awareness.clientID)) this.schedule();
      if (origin === REMOTE || added.length || removed.length) for (const listener of this.listeners) listener();
    });
  }

  start(): void {
    this.stopSubscription = this.port.subscribe(this.subject, (data) => {
      if (!this.stopped) applyAwarenessUpdate(this.awareness, data, REMOTE);
    });
    this.publish();
  }

  /** Other members with this note open, ordered by client ID. */
  peers(): Peer[] {
    const peers: Peer[] = [];
    for (const [clientId, state] of this.awareness.getStates()) {
      const user = (state as { user?: Partial<PresenceUser> }).user;
      if (clientId === this.awareness.clientID || !user?.name) continue;
      peers.push({ clientId, name: String(user.name), color: String(user.color ?? "") });
    }
    return peers.sort((left, right) => left.clientId - right.clientId);
  }

  /** The open client with the lowest ID writes the merged file; exactly one per note while connected. */
  isLeader(): boolean {
    let lowest = this.awareness.clientID;
    for (const clientId of this.awareness.getStates().keys()) lowest = Math.min(lowest, clientId);
    return lowest === this.awareness.clientID;
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  stop(): void {
    if (this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    removeAwarenessStates(this.awareness, [this.awareness.clientID], "local");
    this.port.publish(this.subject, encodeAwarenessUpdate(this.awareness, [this.awareness.clientID]));
    this.stopped = true;
    this.stopSubscription?.();
    this.listeners.clear();
    this.awareness.destroy();
  }

  private schedule(): void {
    if (this.timer) return;
    const wait = this.lastPublish + this.throttleMs - Date.now();
    if (wait <= 0) { this.publish(); return; }
    this.timer = setTimeout(() => { this.timer = undefined; this.publish(); }, wait);
  }

  private publish(): void {
    if (this.stopped) return;
    this.lastPublish = Date.now();
    this.port.publish(this.subject, encodeAwarenessUpdate(this.awareness, [this.awareness.clientID]));
  }
}
