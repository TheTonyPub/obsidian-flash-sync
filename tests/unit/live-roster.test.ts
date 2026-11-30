import { afterEach, describe, expect, it, vi } from "vitest";
import { LiveRoster, rosterSubject } from "../../packages/plugin/src/live/roster.js";
import { NatsKvDouble } from "../doubles/index.js";
import { LivePortDouble, SubjectBusDouble } from "../doubles/live.js";

const subject = rosterSubject("team");

function client(bus: SubjectBusDouble, id: string, name: string, color = "#0090ff") {
  const roster = new LiveRoster(new LivePortDouble(new NatsKvDouble(), bus), subject, { id, name, color });
  return { roster, names: () => roster.members().map((member) => member.name) };
}

afterEach(() => { vi.useRealTimers(); });

describe("live roster", () => {
  it("lists you first and everyone else by name, without opening any note", async () => {
    vi.useFakeTimers();
    const bus = new SubjectBusDouble();
    const zoe = client(bus, "z", "Zoe");
    const anna = client(bus, "a", "Anna");
    const boris = client(bus, "b", "Boris");
    for (const c of [zoe, anna, boris]) c.roster.start();
    await vi.advanceTimersByTimeAsync(100);
    expect(zoe.names()).toEqual(["Zoe", "Anna", "Boris"]);
    expect(anna.names()).toEqual(["Anna", "Boris", "Zoe"]);
    expect(anna.roster.members().map((member) => member.self)).toEqual([true, false, false]);
    for (const c of [zoe, anna, boris]) c.roster.stop();
  });

  it("shows the note each member has open and updates when it changes", async () => {
    vi.useFakeTimers();
    const bus = new SubjectBusDouble();
    const anna = client(bus, "a", "Anna");
    const boris = client(bus, "b", "Boris");
    anna.roster.start(); boris.roster.start();
    const changed = vi.fn();
    anna.roster.onChange(changed);
    boris.roster.setActivePath("Planning/Sprint.md");
    await vi.advanceTimersByTimeAsync(100);
    expect(anna.roster.members()[1]).toMatchObject({ name: "Boris", path: "Planning/Sprint.md", color: "#0090ff" });
    expect(changed).toHaveBeenCalled();
    anna.roster.setActivePath("Notes.md");
    expect(anna.roster.members()[0]).toMatchObject({ self: true, path: "Notes.md" });
    anna.roster.stop(); boris.roster.stop();
  });

  it("removes a member who leaves and one who goes silent, and keeps one who refreshes", async () => {
    vi.useFakeTimers();
    const bus = new SubjectBusDouble();
    const anna = client(bus, "a", "Anna");
    const boris = client(bus, "b", "Boris");
    const cora = client(bus, "c", "Cora");
    anna.roster.start(); boris.roster.start(); cora.roster.start();
    await vi.advanceTimersByTimeAsync(100);
    expect(anna.names()).toEqual(["Anna", "Boris", "Cora"]);
    boris.roster.stop();
    await vi.advanceTimersByTimeAsync(10);
    expect(anna.names()).toEqual(["Anna", "Cora"]);
    (cora.roster as unknown as { stopped: boolean }).stopped = true; // crash: no leave message, no more beats
    await vi.advanceTimersByTimeAsync(31_000);
    expect(anna.names()).toEqual(["Anna"]);
    anna.roster.stop();
  });

  it("ignores malformed messages and its own beats", async () => {
    vi.useFakeTimers();
    const bus = new SubjectBusDouble();
    const anna = client(bus, "a", "Anna");
    anna.roster.start();
    bus.publish(subject, new TextEncoder().encode("not json"));
    bus.publish(subject, new TextEncoder().encode(JSON.stringify({ v: 2, id: "x", name: "Future" })));
    await vi.advanceTimersByTimeAsync(100);
    expect(anna.names()).toEqual(["Anna"]);
    anna.roster.stop();
  });
});
