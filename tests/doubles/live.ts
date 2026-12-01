import type { LiveEntry, LivePort } from "../../packages/plugin/src/live/live-transport.js";
import type { NatsKvDouble } from "./index.js";

/** Core NATS subjects shared by every client of one test server. */
export class SubjectBusDouble {
  private readonly subscribers = new Map<string, Set<(data: Uint8Array) => void>>();
  published = 0;

  publish(subject: string, data: Uint8Array): void {
    this.published++;
    for (const listener of this.subscribers.get(subject) ?? []) {
      const copy = data.slice();
      queueMicrotask(() => listener(copy));
    }
  }

  subscribe(subject: string, listener: (data: Uint8Array) => void): () => void {
    const set = this.subscribers.get(subject) ?? new Set();
    set.add(listener);
    this.subscribers.set(subject, set);
    return () => set.delete(listener);
  }
}

/** One client's connection to a shared in-memory bucket; `offline` drops traffic both ways. */
export class LivePortDouble implements LivePort {
  offline = false;
  private readonly unsubscribers = new Set<() => void>();

  constructor(readonly kv: NatsKvDouble, readonly bus: SubjectBusDouble) {}

  private check(): void {
    if (this.offline) throw new Error("disconnected");
  }

  async get(key: string) { this.check(); return this.kv.get(key); }
  async put(key: string, value: Uint8Array) { this.check(); return this.kv.put(key, value); }
  async create(key: string, value: Uint8Array) { this.check(); return this.kv.create(key, value); }
  async update(key: string, value: Uint8Array, revision: number) { this.check(); return this.kv.update(key, value, revision); }
  async purge(key: string) { this.check(); this.kv.purge(key); }
  async keys(prefix: string) { this.check(); return this.kv.keys(prefix); }

  async watchPrefix(prefix: string, listener: (entry: LiveEntry) => void): Promise<() => void> {
    this.check();
    return this.kv.onChange((key, value, revision) => {
      if (!key.startsWith(prefix) || this.offline) return;
      queueMicrotask(() => listener({ key, value, revision }));
    });
  }

  publish(subject: string, data: Uint8Array): void {
    if (!this.offline) this.bus.publish(subject, data);
  }

  subscribe(subject: string, listener: (data: Uint8Array) => void): () => void {
    const stop = this.bus.subscribe(subject, (data) => { if (!this.offline) listener(data); });
    this.unsubscribers.add(stop);
    return stop;
  }
}
