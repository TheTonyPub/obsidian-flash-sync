import { diffPatch } from "node-diff3";
import type * as Y from "yjs";

/** One replacement in the old text, in UTF-16 offsets. */
export interface TextEdit {
  from: number;
  to: number;
  insert: string;
}

const isLowSurrogate = (code: number): boolean => code >= 0xdc00 && code <= 0xdfff;
const isHighSurrogate = (code: number): boolean => code >= 0xd800 && code <= 0xdbff;

/** Trims the common prefix and suffix of one span, never splitting a surrogate pair. */
export function trimEdit(before: string, after: string, offset: number): TextEdit | undefined {
  if (before === after) return undefined;
  let start = 0;
  const limit = Math.min(before.length, after.length);
  while (start < limit && before.charCodeAt(start) === after.charCodeAt(start)) start++;
  if (start > 0 && start < limit + 1 && isHighSurrogate(before.charCodeAt(start - 1))) start--;
  let end = 0;
  while (end < limit - start && before.charCodeAt(before.length - 1 - end) === after.charCodeAt(after.length - 1 - end)) end++;
  if (end > 0 && isLowSurrogate(before.charCodeAt(before.length - end))) end--;
  return { from: offset + start, to: offset + before.length - end, insert: after.slice(start, after.length - end) };
}

export function lines(value: string): string[] {
  return value.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

/** Whole-line hunks of a line diff, before any character-level trimming. */
export function lineHunks(before: string, after: string): Array<{ from: number; to: number; insert: string }> {
  const oldLines = lines(before);
  const newLines = lines(after);
  const starts: number[] = [];
  let position = 0;
  for (const line of oldLines) { starts.push(position); position += line.length; }
  starts.push(position);
  return diffPatch(oldLines, newLines).map((hunk) => ({
    from: starts[hunk.buffer1.offset]!, to: starts[hunk.buffer1.offset + hunk.buffer1.length]!, insert: hunk.buffer2.chunk.join(""),
  }));
}

/**
 * Line-level diff refined to characters inside each changed hunk. Separate edits stay
 * separate, so a merge with concurrent typing elsewhere keeps both changes.
 */
export function textEdits(before: string, after: string): TextEdit[] {
  if (before === after) return [];
  const oldLines = lines(before);
  const newLines = lines(after);
  const starts: number[] = [];
  let position = 0;
  for (const line of oldLines) { starts.push(position); position += line.length; }
  starts.push(position);
  const edits: TextEdit[] = [];
  for (const hunk of diffPatch(oldLines, newLines)) {
    const from = starts[hunk.buffer1.offset]!;
    const to = starts[hunk.buffer1.offset + hunk.buffer1.length]!;
    const edit = trimEdit(before.slice(from, to), hunk.buffer2.chunk.join(""), from);
    if (edit) edits.push(edit);
  }
  return edits;
}

/** Applies the difference between the current Yjs text and `next` as minimal deletes and inserts. */
export function applyTextChange(text: Y.Text, next: string): void {
  const current = text.toString();
  const edits = textEdits(current, next);
  if (!edits.length) return;
  const apply = (): void => {
    for (const edit of [...edits].reverse()) {
      if (edit.to > edit.from) text.delete(edit.from, edit.to - edit.from);
      if (edit.insert) text.insert(edit.from, edit.insert);
    }
  };
  if (text.doc) text.doc.transact(apply);
  else apply();
}
