import { describe, expect, it } from "vitest";
import { markOfflineChanges, offlineChangesNote, offlineConflict } from "../../packages/plugin/src/live/offline-conflict.js";

describe("offline conflict", () => {
  it("merges changes to different lines and flags changes to the same line", () => {
    const base = "one\ntwo\nthree\n";
    expect(offlineConflict({ base, local: "ONE\ntwo\nthree\n", server: "one\ntwo\nTHREE\n" })).toBe(false);
    expect(offlineConflict({ base, local: "one\ntwo mine\nthree\n", server: "one\ntwo theirs\nthree\n" })).toBe(true);
    expect(offlineConflict({ base: "one", local: "one two", server: "zero one" })).toBe(false);
    expect(offlineConflict({ base: "the cat", local: "the dog", server: "the bird" })).toBe(true);
    expect(offlineConflict({ base, local: base, server: "x\n" })).toBe(false);
    expect(offlineConflict({ base, local: "same\n", server: "same\n" })).toBe(false);
  });

  it("highlights added text and strikes removed text", () => {
    expect(markOfflineChanges("one\ntwo\nthree\n", "one\ntwo and more\nthree\nfour\nfive\n"))
      .toBe("one\ntwo ==and more==\nthree\n==four==\n==five==\n");
    expect(markOfflineChanges("keep\ndrop me\nkeep\n", "keep\nkeep\n")).toBe("keep\n~~drop me~~\nkeep\n");
  });

  it("names a local note after the original and explains it", () => {
    const note = offlineChangesNote("Team/Plan.md", { base: "a\n", local: "a\nb\n", server: "c\n" }, new Date(2026, 10, 30, 9, 5));
    expect(note.name).toBe("Plan (offline changes 2026-11-30 09-05).md");
    expect(note.content).toContain("[[Team/Plan|Plan]]");
    expect(note.content).toContain("==b==");
  });
});
