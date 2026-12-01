import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { applyTextChange, textEdits } from "../../packages/plugin/src/live/text-diff.js";

function text(initial: string): Y.Text {
  const doc = new Y.Doc();
  const value = doc.getText("md");
  value.insert(0, initial);
  return value;
}

describe("live text diff", () => {
  it("turns an insert into one Yjs insert", () => {
    const value = text("hello world");
    const ops: unknown[] = [];
    value.observe((event) => ops.push(...event.delta));
    applyTextChange(value, "hello brave world");
    expect(value.toString()).toBe("hello brave world");
    expect(ops).toEqual([{ retain: 6 }, { insert: "brave " }]);
  });

  it("deletes and replaces only the changed span", () => {
    const value = text("one\ntwo\nthree\n");
    applyTextChange(value, "one\nthree\n");
    expect(value.toString()).toBe("one\nthree\n");
    applyTextChange(value, "one\nTHREE\nfour\n");
    expect(value.toString()).toBe("one\nTHREE\nfour\n");
  });

  it("keeps surrogate pairs whole", () => {
    const value = text("a😀b");
    applyTextChange(value, "a😁b");
    expect(value.toString()).toBe("a😁b");
    for (const edit of textEdits("x😀😀y", "x😀y")) {
      expect(edit.insert).not.toMatch(/^[\uDC00-\uDFFF]/);
    }
  });

  it("does nothing when the text is unchanged", () => {
    const value = text("same");
    let events = 0;
    value.observe(() => events++);
    applyTextChange(value, "same");
    expect(events).toBe(0);
  });

  it("edits several separate lines without touching the lines between", () => {
    const before = "a\nb\nc\nd\ne\n";
    const after = "A\nb\nc\nd\nE\n";
    const edits = textEdits(before, after);
    expect(edits).toHaveLength(2);
    const value = text(before);
    applyTextChange(value, after);
    expect(value.toString()).toBe(after);
  });

  it("merges concurrent edits made from the same base", () => {
    const base = new Y.Doc();
    base.getText("md").insert(0, "line one\nline two\n");
    const left = new Y.Doc();
    const right = new Y.Doc();
    Y.applyUpdate(left, Y.encodeStateAsUpdate(base));
    Y.applyUpdate(right, Y.encodeStateAsUpdate(base));
    applyTextChange(left.getText("md"), "line ONE\nline two\n");
    applyTextChange(right.getText("md"), "line one\nline two\nline three\n");
    Y.applyUpdate(left, Y.encodeStateAsUpdate(right));
    Y.applyUpdate(right, Y.encodeStateAsUpdate(left));
    expect(left.getText("md").toString()).toBe("line ONE\nline two\nline three\n");
    expect(right.getText("md").toString()).toBe(left.getText("md").toString());
  });
});
