import { Text } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { tableCellAt } from "../../packages/plugin/src/live/table-cursors.js";

const doc = Text.of([
  "Intro line",
  "",
  "| Name | Role |",
  "| ---- | ---- |",
  "| Anna | Lead |",
  "| Bo\\|ris | Dev |",
  "",
  "After",
]);
const at = (line: number, column: number) => doc.line(line).from + column;

describe("table cursor location", () => {
  it("finds the rendered row and column of a position in a table", () => {
    expect(tableCellAt(doc, at(3, 3))).toEqual({ startLine: 3, row: 0, column: 0 });
    expect(tableCellAt(doc, at(3, 10))).toEqual({ startLine: 3, row: 0, column: 1 });
    expect(tableCellAt(doc, at(5, 9))).toEqual({ startLine: 3, row: 1, column: 1 });
    expect(tableCellAt(doc, at(6, 6))).toEqual({ startLine: 3, row: 2, column: 0 });
    expect(tableCellAt(doc, at(6, 12))).toEqual({ startLine: 3, row: 2, column: 1 });
  });

  it("ignores text outside tables and pipes without a delimiter row", () => {
    expect(tableCellAt(doc, at(1, 2))).toBeUndefined();
    expect(tableCellAt(doc, at(8, 1))).toBeUndefined();
    expect(tableCellAt(Text.of(["a | b", "c"]), 2)).toBeUndefined();
  });

  it("supports tables without outer pipes", () => {
    const plain = Text.of(["a | b", "--|--", "1 | 2"]);
    expect(tableCellAt(plain, plain.line(3).from + 4)).toEqual({ startLine: 1, row: 1, column: 1 });
  });
});
