// Not transcribed: terminal adapter.
import { readFileSync } from "node:fs";
import { glyph } from "../core/cp437.ts";
import { openHelp, findTopic } from "../core/help/file.ts";
import { COLUMNS, PALETTE, ROWS } from "../core/screen.ts";
import { createViewer, press, render, click, type Key } from "../core/viewer.ts";

const help = openHelp(readFileSync(process.argv[2] ?? "QBASIC.HLP"));
const name = process.argv[3];
const start = findTopic(help, name ?? "-9995");
if (start === undefined) {
  console.error(`no help for ${name}`);
  process.exit(1);
}
const viewer = createViewer(help, start);

const rgb = (c: number): string => `${PALETTE[c]! >> 16};${(PALETTE[c]! >> 8) & 255};${PALETTE[c]! & 255}`;
const colour = (a: number): string => `\x1b[38;2;${rgb(a & 15)};48;2;${rgb(a >> 4)}m`;

function draw(): void {
  const cells = render(viewer);
  let out = "";
  for (let y = 0; y < ROWS; y++) {
    out += `\x1b[${y + 1};1H`;
    for (let x = 0; x < COLUMNS; x++) {
      const at = (y * COLUMNS + x) * 2;
      out += colour(cells[at + 1]!) + glyph(cells[at]!);
    }
  }
  process.stdout.write(out + "\x1b[0m");
}

if (!process.stdout.isTTY) {
  const cells = render(viewer);
  for (let y = 0; y < ROWS; y++) {
    console.log(Array.from({ length: COLUMNS }, (_, x) => glyph(cells[(y * COLUMNS + x) * 2]!)).join(""));
  }
  process.exit(0);
}

function leave(): void {
  process.stdout.write("\x1b[?1000l\x1b[?1006l\x1b[0m\x1b[?25h\x1b[?1049l");
  process.exit(0);
}
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, leave);

const KEYS: Record<string, Key> = {
  "\x1b[A": "up", "\x1b[B": "down", "\x1b[5~": "pageup", "\x1b[6~": "pagedown",
  "\t": "next", "\x1b[Z": "previous", "\r": "enter", "\x7f": "back", c: "contents",
};

process.stdout.write("\x1b[?1049h\x1b[?25l\x1b[?1000h\x1b[?1006h");
process.stdin.setRawMode(true);
process.stdin.setEncoding("utf8");
process.stdin.on("data", (input: string) => {
  if (input === "q" || input === "\x1b" || input === "\x03") leave();
  const mouse = /^\x1b\[<0;(\d+);(\d+)M/.exec(input);
  if (mouse) click(viewer, Number(mouse[1]) - 1, Number(mouse[2]) - 1);
  else if (KEYS[input]) press(viewer, KEYS[input]);
  draw();
});
draw();
