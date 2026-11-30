import { diff3Merge, diffPatch } from "node-diff3";
import { textEdits } from "./text-diff.js";

/** Texts of a live note after an offline session: before going offline, this device's version and the server's. */
export interface OfflineVersions {
  base: string;
  local: string;
  server: string;
}

function lines(value: string): string[] {
  return value.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

/**
 * True when this device and other members changed the same text while the device was
 * offline. Changes to different lines, or to different words of one line, still merge.
 */
export function offlineConflict({ base, local, server }: OfflineVersions): boolean {
  if (local === base || server === base || local === server) return false;
  return diff3Merge(lines(local), lines(base), lines(server)).some((region) => {
    if (!("conflict" in region) || !region.conflict) return false;
    // Same lines, but maybe different words: those still merge. Only overlapping characters conflict.
    const { a, o, b: other } = region.conflict;
    const [mine, original, theirs] = [a.join(""), o.join(""), other.join("")];
    if (mine.length + original.length + theirs.length > 20_000) return true;
    return diff3Merge([...mine], [...original], [...theirs]).some((part) => "conflict" in part && part.conflict);
  });
}

function wrap(text: string, mark: "==" | "~~"): string {
  const newline = text.endsWith("\n") ? "\n" : "";
  const body = newline ? text.slice(0, -1) : text;
  if (!body.trim()) return text;
  // Highlights do not span lines in Obsidian, so each line is marked on its own.
  // Marks hug the text: Markdown ignores `== x==` with inner spaces at the edges.
  return body.split("\n").map((line) => {
    const [, lead, core, trail] = /^(\s*)(.*?)(\s*)$/.exec(line)!;
    return core ? `${lead}${mark}${core}${mark}${trail}` : line;
  }).join("\n") + newline;
}

/** One changed line: inserted text highlighted, removed text struck through. */
function markLine(before: string, after: string): string {
  let result = "";
  let position = 0;
  for (const edit of textEdits(before, after)) {
    result += before.slice(position, edit.from);
    if (edit.to > edit.from) result += wrap(before.slice(edit.from, edit.to), "~~");
    if (edit.insert) result += wrap(edit.insert, "==");
    position = edit.to;
  }
  return result + before.slice(position);
}

/** This device's version with its offline changes marked: `==added==` and `~~removed~~`. */
export function markOfflineChanges(base: string, local: string): string {
  const oldLines = lines(base);
  const newLines = lines(local);
  let output = "";
  let position = 0;
  for (const hunk of diffPatch(oldLines, newLines)) {
    output += oldLines.slice(position, hunk.buffer1.offset).join("");
    const removed = oldLines.slice(hunk.buffer1.offset, hunk.buffer1.offset + hunk.buffer1.length);
    const added = hunk.buffer2.chunk;
    if (removed.length === added.length) {
      output += removed.map((line, index) => markLine(line, added[index]!)).join("");
    } else {
      if (removed.length) output += wrap(removed.join(""), "~~");
      if (added.length) output += wrap(added.join(""), "==");
    }
    position = hunk.buffer1.offset + hunk.buffer1.length;
  }
  return output + oldLines.slice(position).join("");
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/** File name and content of the local note that keeps conflicting offline changes. */
export function offlineChangesNote(notePath: string, versions: OfflineVersions, now = new Date()):
  { name: string; content: string } {
  const title = (notePath.split("/").pop() ?? notePath).replace(/\.md$/i, "");
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}-${pad(now.getMinutes())}`;
  const header = `> [!warning] Offline changes to [[${notePath.replace(/\.md$/i, "")}|${title}]]\n` +
    "> You edited this note offline while others changed the same lines. The note now shows the version from the server. " +
    "Your version is below: ==highlighted== text is what you added, ~~struck~~ text is what you removed. " +
    "Copy what you need back into the note, then delete this file.\n\n";
  return { name: `${title} (offline changes ${stamp}).md`, content: header + markOfflineChanges(versions.base, versions.local) };
}
