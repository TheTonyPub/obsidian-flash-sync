import { afterEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { LivePresence } from "../../packages/plugin/src/live/awareness.js";
import { NatsKvDouble } from "../doubles/index.js";
import { LivePortDouble, SubjectBusDouble } from "../doubles/live.js";

const subject = "fos.live.team.aw.note";

function member(bus: SubjectBusDouble, name: string) {
  const port = new LivePortDouble(new NatsKvDouble(), bus);
  const presence = new LivePresence(new Y.Doc(), port, subject, { name, color: "#0090ff" });
  return { port, presence, names: () => presence.peers().map((peer) => peer.name) };
}

afterEach(() => { vi.useRealTimers(); });

describe("live presence", () => {
  it("shows members who join and removes members who leave", async () => {
    vi.useFakeTimers();
    const bus = new SubjectBusDouble();
    const anna = member(bus, "Anna");
    const boris = member(bus, "Boris");
    anna.presence.start();
    boris.presence.start();
    await vi.advanceTimersByTimeAsync(200);
    expect(anna.names()).toEqual(["Boris"]);
    expect(boris.names()).toEqual(["Anna"]);
    expect(anna.presence.peers()[0]!.color).toBe("#0090ff");
    expect([anna.presence.isLeader(), boris.presence.isLeader()].filter(Boolean)).toHaveLength(1);
    boris.presence.stop();
    await vi.advanceTimersByTimeAsync(10);
    expect(anna.names()).toEqual([]);
    expect(anna.presence.isLeader()).toBe(true);
    anna.presence.stop();
  });

  it("drops a member who goes silent for 30 seconds and keeps one who refreshes", async () => {
    vi.useFakeTimers();
    const bus = new SubjectBusDouble();
    const anna = member(bus, "Anna");
    const boris = member(bus, "Boris");
    const vera = member(bus, "Vera");
    for (const item of [anna, boris, vera]) item.presence.start();
    await vi.advanceTimersByTimeAsync(200);
    expect(anna.names().sort()).toEqual(["Boris", "Vera"]);
    boris.port.offline = true;
    // y-protocols reads the real clock, so age the last-seen times instead of the fake one.
    // Vera's own 15 s renewal is simulated by aging only Boris, the silent member.
    const borisId = boris.presence.awareness.clientID;
    anna.presence.awareness.meta.get(borisId)!.lastUpdated -= 31_000;
    await vi.advanceTimersByTimeAsync(3_100);
    expect(anna.names()).toEqual(["Vera"]);
    for (const item of [anna, boris, vera]) item.presence.stop();
  });

  it("throttles cursor updates to one message per 100 ms", async () => {
    vi.useFakeTimers();
    const bus = new SubjectBusDouble();
    const anna = member(bus, "Anna");
    anna.presence.start();
    const before = bus.published;
    for (let index = 0; index < 50; index++) {
      anna.presence.awareness.setLocalStateField("cursor", { index });
      await vi.advanceTimersByTimeAsync(10);
    }
    expect(bus.published - before).toBeLessThanOrEqual(6);
    anna.presence.stop();
  });
});
