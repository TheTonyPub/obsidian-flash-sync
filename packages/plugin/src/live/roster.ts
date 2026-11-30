import type { LivePort } from "./live-transport.js";

export interface RosterMember {
  id: string;
  name: string;
  color: string;
  /** Note the member has open, relative to the shared folder. */
  path?: string;
  self: boolean;
}

interface Beat { v: 1; id: string; name: string; color: string; path?: string; leave?: boolean }

export interface RosterOptions {
  intervalMs?: number;
  ttlMs?: number;
  now?: () => number;
}

export const rosterSubject = (vaultId: string): string => `fos.live.${vaultId}.roster`;

/**
 * Who is connected to the shared vault, independent of which note is open. Each client
 * publishes a small heartbeat on a core NATS subject and forgets members silent for the
 * TTL. Nothing is stored, so a crashed client disappears within `ttlMs`.
 */
export class LiveRoster {
  private readonly others = new Map<string, { beat: Beat; seen: number }>();
  private readonly listeners = new Set<() => void>();
  private stopSubscription?: () => void;
  private timer?: ReturnType<typeof setInterval>;
  private stopped = false;
  private path?: string;
  private readonly intervalMs: number;
  private readonly ttlMs: number;
  private readonly now: () => number;

  constructor(private readonly port: LivePort, private readonly subject: string,
    private readonly self: { id: string; name: string; color: string }, options: RosterOptions = {}) {
    this.intervalMs = options.intervalMs ?? 10_000;
    this.ttlMs = options.ttlMs ?? 30_000;
    this.now = options.now ?? Date.now;
  }

  start(): void {
    this.stopSubscription = this.port.subscribe(this.subject, (data) => this.receive(data));
    this.timer = setInterval(() => { this.publish(); this.expire(); }, this.intervalMs);
    this.publish();
  }

  /** The note the user is looking at, or undefined when it is not inside the shared folder. */
  setActivePath(path: string | undefined): void {
    if (this.path === path) return;
    this.path = path;
    this.publish();
    this.emit();
  }

  /** You first, then everyone else ordered by name. */
  members(): RosterMember[] {
    this.expire();
    const others = [...this.others.values()].map(({ beat }): RosterMember =>
      ({ id: beat.id, name: beat.name, color: beat.color, path: beat.path, self: false }));
    others.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    return [{ ...this.self, path: this.path, self: true }, ...others];
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    try { this.port.publish(this.subject, this.encode({ ...this.beat(), leave: true })); } catch { /* already disconnected */ }
    this.stopSubscription?.();
    this.listeners.clear();
    this.others.clear();
  }

  private beat(): Beat {
    return { v: 1, id: this.self.id, name: this.self.name, color: this.self.color, path: this.path };
  }

  private encode(beat: Beat): Uint8Array { return new TextEncoder().encode(JSON.stringify(beat)); }

  private publish(): void {
    if (this.stopped) return;
    try { this.port.publish(this.subject, this.encode(this.beat())); } catch { /* retried at the next beat */ }
  }

  private receive(data: Uint8Array): void {
    if (this.stopped) return;
    let beat: Partial<Beat>;
    try { beat = JSON.parse(new TextDecoder().decode(data)) as Partial<Beat>; } catch { return; }
    if (beat.v !== 1 || typeof beat.id !== "string" || typeof beat.name !== "string" || beat.id === this.self.id) return;
    const known = this.others.has(beat.id);
    if (beat.leave) {
      if (this.others.delete(beat.id)) this.emit();
      return;
    }
    const next: Beat = { v: 1, id: beat.id, name: beat.name.slice(0, 40), color: typeof beat.color === "string" ? beat.color : "",
      path: typeof beat.path === "string" ? beat.path : undefined };
    const previous = this.others.get(beat.id)?.beat;
    this.others.set(beat.id, { beat: next, seen: this.now() });
    if (!known) this.publish();
    if (!previous || previous.name !== next.name || previous.color !== next.color || previous.path !== next.path) this.emit();
  }

  private expire(): void {
    const limit = this.now() - this.ttlMs;
    let changed = false;
    for (const [id, entry] of this.others) if (entry.seen < limit) { this.others.delete(id); changed = true; }
    if (changed) this.emit();
  }

  private emit(): void { for (const listener of this.listeners) listener(); }
}
