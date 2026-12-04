// Not transcribed. Text colours are read off the original's screen; layout, keys, link selection and the
// status line are placeholders.
import { findTopic, readTopic, type HelpFile } from "./help/file.ts";
import { parseTopic, type Line, type Link, type Topic } from "./help/topic.ts";
import { COLUMNS, ROWS, createScreen } from "./screen.ts";

const TEXT = 0x07;
// plain, bold, italic
const STYLE_ATTR = [TEXT, 0x0f, 0x0a];
const SELECTED = 0x70;
const STATUS = 0x3f;
const BODY_ROWS = ROWS - 1;

export type Key = "up" | "down" | "pageup" | "pagedown" | "next" | "previous" | "enter" | "back" | "contents";

export interface Viewer {
  help: HelpFile;
  number: number;
  topic: Topic;
  top: number;
  selected: number;
  history: { number: number; top: number; selected: number }[];
}

// 3ae3:0d0b for the numeric forms
export function resolve(help: HelpFile, target: string | number): number | undefined {
  if (typeof target === "string") return findTopic(help, target);
  if (target & 0x8000) return target & 0x7fff;
  const entry = help.sections[2]! + 2 * (target - 1);
  return target === 0 ? undefined : help.data[entry]! | (help.data[entry + 1]! << 8);
}

const load = (help: HelpFile, n: number): Topic => parseTopic(readTopic(help, n), help.control);

export function createViewer(help: HelpFile, number: number): Viewer {
  return { help, number, topic: load(help, number), top: 0, selected: 0, history: [] };
}

export function links(topic: Topic): { row: number; link: Link }[] {
  return topic.lines.flatMap((line, row) => line.links.map((link) => ({ row, link })));
}

function go(v: Viewer, number: number): void {
  v.history.push({ number: v.number, top: v.top, selected: v.selected });
  Object.assign(v, { number, topic: load(v.help, number), top: 0, selected: 0 });
}

function back(v: Viewer): void {
  const last = v.history.pop();
  if (last) Object.assign(v, last, { topic: load(v.help, last.number) });
}

export function follow(v: Viewer, link: Link): void {
  if (link.target === "!B") return back(v);
  const number = resolve(v.help, link.target);
  if (number !== undefined && number < v.help.topicCount) go(v, number);
}

const clampTop = (v: Viewer, top: number): number =>
  Math.max(0, Math.min(top, v.topic.lines.length - BODY_ROWS));

export function press(v: Viewer, key: Key): void {
  const all = links(v.topic);
  if (key === "up") v.top = clampTop(v, v.top - 1);
  else if (key === "down") v.top = clampTop(v, v.top + 1);
  else if (key === "pageup") v.top = clampTop(v, v.top - BODY_ROWS);
  else if (key === "pagedown") v.top = clampTop(v, v.top + BODY_ROWS);
  else if (key === "back") back(v);
  else if (key === "contents") {
    const contents = findTopic(v.help, "-9995");
    if (contents !== undefined) go(v, contents);
  } else if (key === "enter") {
    const current = all[v.selected];
    if (current) follow(v, current.link);
  } else if (all.length) {
    v.selected = (v.selected + (key === "next" ? 1 : all.length - 1)) % all.length;
    const { row } = all[v.selected]!;
    if (row < v.top || row >= v.top + BODY_ROWS) v.top = clampTop(v, row);
  }
}

export function click(v: Viewer, column: number, row: number): void {
  const hit = v.topic.lines[v.top + row]?.links.find((l) => column + 1 >= l.start && column + 1 <= l.end);
  if (hit && row < BODY_ROWS) follow(v, hit);
}

function attributes(line: Line): number[] {
  return line.runs.flatMap((run) => Array<number>(run.length).fill(STYLE_ATTR[run.style] ?? TEXT));
}

export function render(v: Viewer): Uint8Array {
  const cells = createScreen();
  const put = (x: number, y: number, byte: number, attr: number): void => {
    cells[(y * COLUMNS + x) * 2] = byte;
    cells[(y * COLUMNS + x) * 2 + 1] = attr;
  };
  const current = links(v.topic)[v.selected];
  for (let y = 0; y < BODY_ROWS; y++) {
    const line = v.topic.lines[v.top + y];
    const attrs = line ? attributes(line) : [];
    for (let x = 0; x < COLUMNS; x++) {
      const chosen =
        current && current.row === v.top + y && x + 1 >= current.link.start && x + 1 <= current.link.end;
      put(x, y, line?.text[x] ?? 0x20, chosen ? SELECTED : (attrs[x] ?? TEXT));
    }
  }
  const title = v.topic.commands.find((c) => c.startsWith("n"))?.slice(1) ?? "";
  const status = ` ${title}  |  Tab/Shift+Tab link  Enter follow  Backspace back  C contents  Q quit`;
  for (let x = 0; x < COLUMNS; x++) put(x, BODY_ROWS, status.charCodeAt(x) || 0x20, STATUS);
  return cells;
}
