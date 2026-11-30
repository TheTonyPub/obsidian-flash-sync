import type { Extension, Text } from "@codemirror/state";
import { ViewPlugin, type EditorView, type ViewUpdate } from "@codemirror/view";
import * as Y from "yjs";
import type { LiveHandle } from "./live-collaboration.js";

/** A position inside a Markdown table: the table's first line and the rendered row and column. */
export interface TableCell {
  /** 1-based line number of the header row. */
  startLine: number;
  /** Rendered row: 0 for the header, then the body rows (the delimiter row is not rendered). */
  row: number;
  column: number;
}

const delimiter = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const isRow = (line: string): boolean => line.includes("|") && line.trim() !== "";

/** Unescaped pipes before `offset` in a table line, adjusted for an optional leading pipe. */
function columnAt(line: string, offset: number): number {
  let pipes = 0;
  for (let index = 0; index < offset && index < line.length; index++) {
    if (line[index] === "\\") { index++; continue; }
    if (line[index] === "|") pipes++;
  }
  return Math.max(0, line.trimStart().startsWith("|") ? pipes - 1 : pipes);
}

/** The table cell holding `pos`, or undefined outside a Markdown table. */
export function tableCellAt(doc: Text, pos: number): TableCell | undefined {
  const line = doc.lineAt(Math.max(0, Math.min(pos, doc.length)));
  if (!isRow(line.text)) return undefined;
  let start = line.number;
  while (start > 1 && isRow(doc.line(start - 1).text)) start--;
  // The header is the row right above the first delimiter row of this block.
  let header = start;
  while (header + 1 <= doc.lines && isRow(doc.line(header + 1).text) && !delimiter.test(doc.line(header + 1).text)) header++;
  if (header + 1 > doc.lines || !delimiter.test(doc.line(header + 1).text) || line.number < header) return undefined;
  const index = line.number - header;
  const row = index === 0 ? 0 : index === 1 ? 1 : index - 1;
  return { startLine: header, row, column: columnAt(line.text, pos - line.from) };
}

interface RemoteCursor { index: number; name: string; color: string }

function remoteCursors(handle: LiveHandle): RemoteCursor[] {
  const { awareness } = handle.presence;
  const doc = handle.doc.doc;
  const cursors: RemoteCursor[] = [];
  for (const [clientId, state] of awareness.getStates()) {
    if (clientId === awareness.clientID) continue;
    const cursor = (state as { cursor?: { head?: unknown } }).cursor;
    const user = (state as { user?: { name?: string; color?: string } }).user;
    if (!cursor?.head) continue;
    const head = Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(cursor.head), doc);
    if (!head || head.type !== handle.doc.text) continue;
    cursors.push({ index: head.index, name: user?.name ?? "", color: user?.color ?? "" });
  }
  return cursors;
}

const MARK = "flash-sync-remote-cell";

/**
 * Obsidian draws tables in Live Preview as widgets with their own cell editors, so
 * CodeMirror decorations cannot appear inside them. This plugin marks the cell a remote
 * member is in, and reports this member's position while typing in a cell.
 */
export function tableCursors(handle: LiveHandle): Extension {
  return ViewPlugin.fromClass(class {
    private marked: HTMLElement[] = [];

    constructor(private readonly view: EditorView) { this.schedule(); }

    update(update: ViewUpdate): void {
      if (update.docChanged && !update.view.hasFocus && !handle.doc.applyingRemote) this.reportLocal(update);
      this.schedule();
    }

    destroy(): void { this.clear(); }

    /** Typing in a table cell editor leaves the main editor unfocused; report where the text changed. */
    private reportLocal(update: ViewUpdate): void {
      let position = -1;
      update.changes.iterChangedRanges((_fromA, _toA, _fromB, toB) => { position = toB; });
      if (position < 0) return;
      const relative = Y.createRelativePositionFromTypeIndex(handle.doc.text, position);
      handle.presence.awareness.setLocalStateField("cursor", { anchor: relative, head: relative });
    }

    private schedule(): void {
      this.view.requestMeasure({
        key: this,
        read: (view) => {
          const tables = Array.from(view.contentDOM.querySelectorAll<HTMLElement>(".cm-table-widget"));
          if (!tables.length) return [];
          const located = tables.map((element) => {
            let line = -1;
            try { line = view.state.doc.lineAt(view.posAtDOM(element)).number; } catch { /* Detached widget. */ }
            return { element, line };
          });
          const targets: Array<{ cell: HTMLElement; cursor: RemoteCursor }> = [];
          for (const cursor of remoteCursors(handle)) {
            const cell = tableCellAt(view.state.doc, cursor.index);
            if (!cell) continue;
            const table = located.find((item) => item.line >= cell.startLine - 1 && item.line <= cell.startLine + 1)?.element;
            const row = table?.querySelectorAll("tr")[cell.row];
            const target = row ? Array.from(row.children).filter((child) => /^(TD|TH)$/.test(child.tagName))[cell.column] : undefined;
            if (target) targets.push({ cell: target as HTMLElement, cursor });
          }
          return targets;
        },
        write: (targets) => {
          this.clear();
          for (const { cell, cursor } of targets) {
            cell.classList.add(MARK);
            cell.style.setProperty("--flash-sync-peer", cursor.color);
            cell.setAttribute("data-flash-sync-peer", cursor.name);
            this.marked.push(cell);
          }
        },
      });
    }

    private clear(): void {
      for (const cell of this.marked.splice(0)) {
        cell.classList.remove(MARK);
        cell.style.removeProperty("--flash-sync-peer");
        cell.removeAttribute("data-flash-sync-peer");
      }
    }
  });
}
