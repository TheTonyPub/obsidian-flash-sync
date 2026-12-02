import type { PluginLogger } from "../diagnostics.js";
import type { Peer } from "./awareness.js";
import { LiveEditorBinding, type BindableView } from "./editor-binding.js";
import type { LiveHandle } from "./live-collaboration.js";

/** What the editor manager needs from the shared folder session. */
export interface LiveSource {
  readonly connected: boolean;
  /** Changes whenever live state is rebuilt, for example after a reconnect. */
  readonly liveGeneration: number;
  ownsPath(localPath: string): boolean;
  openLive(localPath: string, editorText: string): Promise<LiveHandle | undefined>;
}

export interface OpenEditor {
  path: string;
  view: BindableView;
}

export interface LiveEditorsOptions {
  source(): LiveSource | undefined;
  editors(): OpenEditor[];
  activeView(): BindableView | undefined;
  /** Members other than you in the active note, for the presence list. */
  onPresence(peers: Peer[]): void;
  logger?: PluginLogger;
}

interface Bound {
  path: string;
  generation: number;
  binding: LiveEditorBinding;
  stopPresence: () => void;
}

/** Keeps every open editor of a shared note bound to its live doc, and nothing else. */
export class LiveEditors {
  private readonly bound = new Map<BindableView, Bound>();
  private chain: Promise<void> = Promise.resolve();
  private again = false;
  private running = false;
  private retryTimer?: ReturnType<typeof setTimeout>;
  private retries = 0;

  constructor(private readonly options: LiveEditorsOptions) {}

  /** Re-evaluates all editors; safe to call on every workspace or status event. */
  refresh(): Promise<void> {
    if (this.running) { this.again = true; return this.chain; }
    this.running = true;
    this.chain = this.chain.then(async () => {
      do {
        this.again = false;
        await this.refreshOnce().catch((error: unknown) => this.options.logger?.error("live.bind_failed", error));
      } while (this.again);
    }).finally(() => { this.running = false; });
    return this.chain;
  }

  /** Peers in the active editor's note. */
  activePeers(): Peer[] {
    const view = this.options.activeView();
    const entry = view && this.bound.get(view);
    return entry ? entry.binding.handle.presence.peers() : [];
  }

  async dispose(): Promise<void> {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    this.retries = Number.POSITIVE_INFINITY;
    await this.chain.catch(() => {});
    for (const view of [...this.bound.keys()]) await this.unbind(view);
    this.options.onPresence([]);
  }

  private async refreshOnce(): Promise<void> {
    const source = this.options.source();
    const editors = this.options.editors();
    const wanted = new Map<BindableView, string>();
    for (const editor of editors) {
      if (source?.connected && editor.path.endsWith(".md") && source.ownsPath(editor.path)) wanted.set(editor.view, editor.path);
    }
    for (const [view, entry] of [...this.bound]) {
      const path = wanted.get(view);
      if (path !== undefined && path !== entry.path && entry.generation === source?.liveGeneration && entry.binding.active &&
        await this.followRename(source, view, entry, path)) continue;
      if (path !== entry.path || entry.generation !== source?.liveGeneration || !entry.binding.active) await this.unbind(view);
    }
    let missing = false;
    for (const [view, path] of wanted) {
      if (this.bound.has(view) || !source) continue;
      const startText = view.state.doc.toString();
      const generation = source.liveGeneration;
      const handle = await source.openLive(path, startText);
      if (!handle) { missing = true; continue; }
      const stillShown = this.options.editors().some((editor) => editor.view === view && editor.path === path);
      if (!stillShown || this.bound.has(view) || source.liveGeneration !== generation) { await handle.release(); continue; }
      const binding = LiveEditorBinding.bind(view, handle, startText, this.options.logger);
      const stopPresence = handle.presence.onChange(() => this.publishPresence());
      this.bound.set(view, { path, generation, binding, stopPresence });
    }
    this.publishPresence();
    this.scheduleRetry(missing);
  }

  /** The same note under a new name keeps its binding, cursors and undo history. */
  private async followRename(source: LiveSource, view: BindableView, entry: Bound, path: string): Promise<boolean> {
    let handle: LiveHandle | undefined;
    // The file engine records the new name just after the editor shows it; give it a moment.
    for (let attempt = 0; attempt < 10 && !handle; attempt++) {
      handle = await source.openLive(path, view.state.doc.toString());
      if (!handle) await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (!handle) return false;
    const same = handle.doc === entry.binding.handle.doc;
    await handle.release();
    if (same) entry.path = path;
    return same;
  }

  /**
   * A note that cannot go live yet (just renamed, or edits still uploading) is retried a
   * few times with growing delays; any workspace or sync event also retries it.
   */
  private scheduleRetry(missing: boolean): void {
    if (!missing) { this.retries = 0; return; }
    if (this.retryTimer || this.retries >= 8) return;
    const delay = Math.min(500 * 2 ** this.retries, 15_000);
    this.retries++;
    this.retryTimer = setTimeout(() => { this.retryTimer = undefined; void this.refresh(); }, delay);
  }

  private async unbind(view: BindableView): Promise<void> {
    const entry = this.bound.get(view);
    if (!entry) return;
    this.bound.delete(view);
    entry.stopPresence();
    entry.binding.unbind();
    await entry.binding.handle.release();
  }

  private publishPresence(): void {
    this.options.onPresence(this.activePeers());
  }
}
