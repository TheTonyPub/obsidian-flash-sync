import { ItemView, type WorkspaceLeaf } from "obsidian";
import type { RosterMember } from "./live/roster.js";

export const COLLABORATORS_VIEW_TYPE = "flash-sync-collaborators";

export interface CollaboratorsSource {
  /** Everyone connected, you first; empty when collaboration is off. */
  members(): RosterMember[];
  /** Plain-language state of the shared folder connection. */
  state(): { enabled: boolean; label: string };
  openNote(path: string): void;
  openSettings(): void;
}

/** Display text for a member's current note: its file name without the folder or extension. */
export function noteLabel(path: string | undefined): string {
  if (!path) return "";
  const name = path.split("/").pop() ?? path;
  return name.replace(/\.md$/i, "");
}

/** Right-sidebar list of every member connected to the shared folder, including you. */
export class CollaboratorsView extends ItemView {
  constructor(leaf: WorkspaceLeaf, private readonly source: CollaboratorsSource) {
    super(leaf);
  }

  getViewType(): string { return COLLABORATORS_VIEW_TYPE; }
  getDisplayText(): string { return "Collaborators"; }
  getIcon(): string { return "users"; }

  async onOpen(): Promise<void> { this.render(); }

  render(): void {
    const root = this.contentEl;
    root.empty();
    root.addClass("flash-sync-collaborators");
    const { enabled, label } = this.source.state();
    const head = root.createDiv({ cls: "flash-sync-collaborators-head" });
    head.createSpan({ cls: "flash-sync-collaborators-title", text: "Collaborators" });
    head.createSpan({ cls: "flash-sync-collaborators-state", text: label });
    if (!enabled) {
      root.createEl("p", { cls: "flash-sync-muted", text: "Collaboration is off. Turn it on in flash-sync › Collaboration to see who is working with you." });
      const open = root.createEl("button", { text: "Open Collaboration settings", attr: { type: "button" } });
      open.addEventListener("click", () => this.source.openSettings());
      return;
    }
    const list = root.createEl("ul", { cls: "flash-sync-collaborators-list", attr: { "aria-label": "People in the shared folder" } });
    for (const member of this.source.members()) {
      const item = list.createEl("li", { cls: member.self ? "flash-sync-collaborator is-self" : "flash-sync-collaborator" });
      const dot = item.createSpan({ cls: "flash-sync-collaborator-dot", attr: { "aria-hidden": "true" } });
      dot.setAttribute("style", `background-color: ${/^#[0-9a-f]{6}$/i.test(member.color) ? member.color : "var(--text-muted)"}`);
      const text = item.createDiv({ cls: "flash-sync-collaborator-text" });
      text.createDiv({ cls: "flash-sync-collaborator-name", text: member.self ? `${member.name} (you)` : member.name });
      const note = noteLabel(member.path);
      if (note) {
        const link = text.createEl("a", { cls: "flash-sync-collaborator-note", text: note, attr: { href: "#", title: member.path ?? "" } });
        link.addEventListener("click", (event) => { event.preventDefault(); this.source.openNote(member.path!); });
      } else text.createDiv({ cls: "flash-sync-collaborator-note is-idle", text: "No shared note open" });
    }
  }
}
