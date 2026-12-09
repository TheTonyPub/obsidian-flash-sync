import { describe, expect, it, vi } from "vitest";
import { CollaboratorsView, noteLabel, type CollaboratorsSource } from "../../packages/plugin/src/collaborators-view.js";

class El {
  children: El[] = []; text = ""; classes = new Set<string>(); attrs = new Map<string, string>(); handlers = new Map<string, (event: unknown) => void>();
  constructor(readonly tag: string) {}
  empty() { this.children = []; this.text = ""; }
  addClass(name: string) { this.classes.add(name); }
  setAttribute(name: string, value: string) { this.attrs.set(name, value); }
  addEventListener(type: string, handler: (event: unknown) => void) { this.handlers.set(type, handler); }
  private make(tag: string, options: { cls?: string; text?: string; attr?: Record<string, string> } = {}) {
    const el = new El(tag);
    if (options.cls) for (const name of options.cls.split(" ")) el.classes.add(name);
    el.text = options.text ?? "";
    for (const [key, value] of Object.entries(options.attr ?? {})) el.attrs.set(key, value);
    this.children.push(el);
    return el;
  }
  createDiv(options?: { cls?: string; text?: string }) { return this.make("div", options); }
  createSpan(options?: { cls?: string; text?: string }) { return this.make("span", options); }
  createEl(tag: string, options?: { cls?: string; text?: string; attr?: Record<string, string> }) { return this.make(tag, options); }
  all(): El[] { return [this, ...this.children.flatMap((child) => child.all())]; }
  get textContent(): string { return this.all().map((el) => el.text).join("|"); }
}

function render(source: CollaboratorsSource) {
  const view = new CollaboratorsView({} as never, source);
  const root = new El("div");
  (view as unknown as { contentEl: El }).contentEl = root;
  view.render();
  return root;
}

describe("collaborators view", () => {
  it("labels a note by its file name", () => {
    expect(noteLabel("Planning/Sprint 24-1.md")).toBe("Sprint 24-1");
    expect(noteLabel(undefined)).toBe("");
  });

  it("lists you and everyone else with their open note", () => {
    const openNote = vi.fn();
    const root = render({
      members: () => [
        { id: "a", name: "Tony", color: "#6e56cf", path: "Planning/Sprint.md", self: true },
        { id: "b", name: "Anna", color: "#e5484d", self: false },
      ],
      state: () => ({ enabled: true, label: "Connected" }), openNote, openSettings: vi.fn(),
    });
    const items = root.all().filter((el) => el.tag === "li");
    expect(items).toHaveLength(2);
    expect(items[0]!.textContent).toContain("Tony (you)");
    expect(items[0]!.textContent).toContain("Sprint");
    expect(items[1]!.textContent).toContain("Anna");
    expect(items[1]!.textContent).toContain("No shared note open");
    root.all().find((el) => el.tag === "a")!.handlers.get("click")!({ preventDefault: () => {} });
    expect(openNote).toHaveBeenCalledWith("Planning/Sprint.md");
  });

  it("explains that collaboration is off and offers the settings", () => {
    const openSettings = vi.fn();
    const root = render({ members: () => [], state: () => ({ enabled: false, label: "Off" }), openNote: vi.fn(), openSettings });
    expect(root.all().some((el) => el.tag === "li")).toBe(false);
    expect(root.textContent).toContain("Collaboration is off");
    root.all().find((el) => el.tag === "button")!.handlers.get("click")!({});
    expect(openSettings).toHaveBeenCalled();
  });

  it("lists notes that need attention in the upload queue section, also when collaboration is off", () => {
    const source: CollaboratorsSource = {
      members: () => [], state: () => ({ enabled: false, label: "Off" }), openNote: () => {}, openSettings: () => {},
      queue: () => [{ label: "Your vault", pending: 5, stuck: ["Plans/a.md", "b.md"] }],
    };
    const text = render(source).textContent;
    expect(text).toContain("Upload queue");
    expect(text).toContain("Your vault");
    expect(text).toContain("3 waiting");
    expect(text).toContain("Plans/a.md");
    expect(text).toContain("2 need attention");
  });

  it("omits the upload queue section when nothing is queued", () => {
    const source: CollaboratorsSource = {
      members: () => [], state: () => ({ enabled: false, label: "Off" }), openNote: () => {}, openSettings: () => {},
      queue: () => [{ label: "Your vault", pending: 0, stuck: [] }],
    };
    expect(render(source).textContent).not.toContain("Upload queue");
  });
});
