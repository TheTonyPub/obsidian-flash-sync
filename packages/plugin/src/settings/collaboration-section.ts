import { Notice, Setting } from "obsidian";
import { CURSOR_COLORS, presenceName, type CollaborationErrors, type CollaborationField } from "../collaboration.js";
import type { SyncStatus } from "../connection.js";
import { button, groupHeading, icon, statusPill, withDisabled, type SectionContext } from "./dom.js";
import type { CollaborationUpdate } from "./model.js";
import type { StatusFact } from "./status-facts.js";

const FIELD_HELP: Record<CollaborationField, string> = {
  folder: "A folder in this vault, for example Team. Everything inside it is shared; personal sync skips it.",
  vaultId: "The shared vault ID from your invitation. It must differ from this device's own vault.",
  server: "Secure WebSocket, starts with wss://",
  username: "Your member login, like fos-vault-team@anna.",
  password: "Kept in Obsidian's keychain, never in plugin settings.",
  displayName: "Shown next to your cursor. Defaults to your member name.",
  s3Endpoint: "HTTPS endpoint of the S3 service used only for the shared folder.",
  s3Bucket: "Bucket for the shared folder's files.",
  s3Region: "Region, for example us-east-1.",
  s3AccessKeyId: "Access key ID of an account that can read and write this bucket.",
  s3Secret: "Kept in Obsidian's keychain, never in plugin settings.",
  color: "Your cursor color for other members. If you don't pick one, a random color is chosen when you save.",
};

/** Plain-language state of the shared folder session. */
export function sharedFact(status: SyncStatus | undefined, enabled: boolean): Pick<StatusFact, "tone" | "value"> {
  if (!enabled) return { tone: "gray", value: "Off" };
  if (!status) return { tone: "gray", value: "Not configured" };
  if (status.connectionState === "AUTH_ERROR") return { tone: "red", value: "Login rejected" };
  if (status.connectionState === "CONNECTING") return { tone: "gray", value: "Connecting…" };
  if (!status.connected) return { tone: "yellow", value: status.retrying ? "Offline, retrying" : "Offline" };
  if (status.conflicts > 0) return { tone: "yellow", value: `${status.conflicts} to review` };
  if (status.pending > 0 || !status.reconciled) return { tone: "gray", value: "Syncing…" };
  return { tone: "green", value: "Connected" };
}

/** One shared folder per device, saved as a unit with an explicit Save step. */
export class CollaborationSection {
  private draft: CollaborationUpdate = {};
  private readonly rows = new Map<CollaborationField, { row: Setting; input?: HTMLInputElement }>();
  private statusEl?: HTMLElement;

  constructor(private readonly ctx: SectionContext) {}

  reset(): void { this.draft = {}; }

  render(panel: HTMLElement): void {
    this.rows.clear();
    const saved = this.ctx.host.config.collaboration;
    const value = <K extends keyof CollaborationUpdate>(key: K): CollaborationUpdate[K] =>
      (key in this.draft ? this.draft[key] : (saved as CollaborationUpdate)[key]);

    panel.createEl("p", { cls: "flash-sync-intro", text: "Work on notes together with your team. One folder of this vault " +
      "syncs with a shared vault on your server; the rest of the vault stays personal." });
    const banner = panel.createDiv({ cls: "flash-sync-banner" });
    icon(banner, "user-plus");
    banner.createSpan({ text: "Got an invitation link or code from your server administrator? Paste it to fill these fields." });
    button(banner, "Paste invitation", { onClick: () => this.ctx.openImport() });

    const head = groupHeading(panel, "Shared folder", "users");
    this.statusEl = head.createDiv({ cls: "flash-sync-group-status" });
    const card = panel.createDiv({ cls: "flash-sync-card" });
    new Setting(card).setName("Collaborate in a folder")
      .setDesc("Turning this off stops sharing. Files stay where they are on this device and on the server.")
      .addToggle((toggle) => toggle.setValue(Boolean(value("enabled"))).onChange((enabled) => { this.draft.enabled = enabled; }));
    new Setting(card).setName("Merge edits to closed notes")
      .setDesc("When on, an edit made outside the editor merges into the shared note like typing, so edits to the same line from different people are kept. Off by default.")
      .addToggle((toggle) => toggle.setValue(Boolean(value("documentSync"))).onChange((documentSync) => { this.draft.documentSync = documentSync; }));
    this.text(card, "folder", "Folder", String(value("folder") ?? ""), "Team");
    this.text(card, "vaultId", "Shared vault ID", String(value("vaultId") ?? ""));
    this.text(card, "server", "Server address", String(value("server") ?? ""), "wss://sync.example.com");
    this.text(card, "username", "Member login", String(value("username") ?? ""));
    const passwordRow = new Setting(card).setName("Password").setDesc(saved.passwordSecretKey ? `Saved. ${FIELD_HELP.password}` : FIELD_HELP.password);
    passwordRow.addText((text) => {
      text.inputEl.type = "password";
      text.inputEl.autocomplete = "new-password";
      text.setPlaceholder(saved.passwordSecretKey ? "Leave empty to keep the saved password" : "");
      text.onChange((next) => { this.draft.password = next; });
      this.rows.set("password", { row: passwordRow, input: text.inputEl });
    });

    groupHeading(panel, "File storage", "image");
    panel.createEl("p", { cls: "flash-sync-group-desc", text: "Required. One S3 is shared by everyone in the team: images, other files and " +
      "large notes in the shared folder are stored there. Use the same values as your teammates; your personal S3 is never used." });
    const storage = panel.createDiv({ cls: "flash-sync-card" });
    this.text(storage, "s3Endpoint", "Endpoint", String(value("s3Endpoint") ?? ""), "https://s3.example.com");
    this.text(storage, "s3Bucket", "Bucket", String(value("s3Bucket") ?? ""));
    this.text(storage, "s3Region", "Region", String(value("s3Region") ?? ""), "us-east-1");
    this.text(storage, "s3AccessKeyId", "Access key ID", String(value("s3AccessKeyId") ?? ""));
    const secretRow = new Setting(storage).setName("Secret access key")
      .setDesc(saved.s3SecretKeySecretKey ? `Saved. ${FIELD_HELP.s3Secret}` : FIELD_HELP.s3Secret);
    secretRow.addText((text) => {
      text.inputEl.type = "password";
      text.inputEl.autocomplete = "new-password";
      text.setPlaceholder(saved.s3SecretKeySecretKey ? "Leave empty to keep the saved key" : "");
      text.onChange((next) => { this.draft.s3Secret = next; });
      this.rows.set("s3Secret", { row: secretRow, input: text.inputEl });
    });

    groupHeading(panel, "How others see you", "mouse-pointer-2");
    const you = panel.createDiv({ cls: "flash-sync-card" });
    this.text(you, "displayName", "Display name", String(value("displayName") ?? ""), presenceName(saved) || "Anna");
    const colorRow = new Setting(you).setName("Cursor color").setDesc(FIELD_HELP.color);
    const current = String(value("color") ?? "");
    // Plain elements, not buttons: mobile themes restyle buttons and would hide the colors.
    const swatches = colorRow.controlEl.createDiv({ cls: "flash-sync-swatches", attr: { role: "radiogroup", "aria-label": "Cursor color" } });
    const all: HTMLElement[] = [];
    const select = (swatch: HTMLElement, color: string): void => {
      this.draft.color = color;
      for (const other of all) {
        other.setAttribute("aria-checked", String(other === swatch));
        other.tabIndex = other === swatch ? 0 : -1;
      }
    };
    CURSOR_COLORS.forEach((color, index) => {
      const checked = color === current;
      const swatch = swatches.createDiv({ cls: "flash-sync-swatch", attr: { role: "radio", tabindex: checked || (!current && index === 0) ? "0" : "-1",
        "aria-label": color, "aria-checked": String(checked) } });
      swatch.setAttribute("style", `--flash-sync-swatch: ${color}; background-color: ${color}`);
      swatch.addEventListener("click", () => select(swatch, color));
      swatch.addEventListener("keydown", (event: KeyboardEvent) => {
        const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
        if (event.key === "Enter" || event.key === " ") { event.preventDefault(); select(swatch, color); return; }
        if (!step) return;
        event.preventDefault();
        const next = (index + step + CURSOR_COLORS.length) % CURSOR_COLORS.length;
        all[next]!.focus();
        select(all[next]!, CURSOR_COLORS[next]!);
      });
      all.push(swatch);
    });
    this.rows.set("color", { row: colorRow });

    const actions = panel.createDiv({ cls: "flash-sync-modal-actions" });
    button(actions, "Discard", { onClick: () => { this.reset(); this.ctx.rerender(); } });
    button(actions, "Save and connect", { cta: true, onClick: (target) => withDisabled(target, () => this.save()) });
    panel.createEl("p", { cls: "flash-sync-muted", text: "Notes already in the folder are added to the shared vault on the first sync. " +
      "Moving a note out of the folder removes it from the shared vault and keeps it in your personal vault." });
    this.refresh();
  }

  refresh(): void {
    if (!this.statusEl) return;
    this.statusEl.empty();
    statusPill(this.statusEl, sharedFact(this.ctx.host.sharedStatus, this.ctx.host.config.collaboration.enabled));
  }

  private text(parent: HTMLElement, field: Exclude<CollaborationField, "password" | "color" | "s3Secret">, name: string, initial: string, placeholder = ""): void {
    const row = new Setting(parent).setName(name).setDesc(FIELD_HELP[field]);
    row.addText((text) => {
      text.setValue(initial).setPlaceholder(placeholder);
      text.inputEl.setAttribute("aria-label", name);
      text.inputEl.setAttribute("spellcheck", "false");
      text.onChange((next) => { this.draft[field] = next.trim(); });
      this.rows.set(field, { row, input: text.inputEl });
    });
  }

  private async save(): Promise<void> {
    const update = { ...this.draft };
    if (!update.password) delete update.password;
    if (!update.s3Secret) delete update.s3Secret;
    const outcome = await this.ctx.host.applyCollaboration(update);
    if (outcome.kind === "validation-error") { this.showErrors(outcome.errors); return; }
    if (outcome.kind === "persistence-error") { new Notice(`Could not save settings: ${outcome.message}`); return; }
    this.reset();
    new Notice(outcome.kind === "connection-error" ? "Collaboration saved. Not connected yet." : "Collaboration saved.");
    this.ctx.rerender();
  }

  private showErrors(errors: CollaborationErrors): void {
    for (const [field, entry] of this.rows) {
      const message = errors[field];
      entry.row.setDesc(message ?? FIELD_HELP[field]);
      entry.row.descEl.classList.toggle("flash-sync-field-error", Boolean(message));
    }
    const first = (Object.keys(errors) as CollaborationField[]).find((field) => this.rows.get(field)?.input);
    if (first) this.rows.get(first)!.input!.focus();
  }
}
