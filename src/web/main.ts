// Not transcribed: canvas adapter. Uses the browser's monospace font, not the VGA one.
import { glyph } from "../core/cp437.ts";
import { openHelp, findTopic } from "../core/help/file.ts";
import { COLUMNS, PALETTE, ROWS } from "../core/screen.ts";
import { createViewer, press, render, click, type Key, type Viewer } from "../core/viewer.ts";

const W = 9;
const H = 16;
const KEYS: Record<string, Key> = {
  ArrowUp: "up", ArrowDown: "down", PageUp: "pageup", PageDown: "pagedown",
  Enter: "enter", Backspace: "back", c: "contents",
};

const css = (c: number): string => `#${PALETTE[c]!.toString(16).padStart(6, "0")}`;

const canvas = document.createElement("canvas");
canvas.width = COLUMNS * W;
canvas.height = ROWS * H;
const context = canvas.getContext("2d")!;
let viewer: Viewer | undefined;

function draw(): void {
  if (!viewer) return;
  const cells = render(viewer);
  context.font = `${H - 2}px monospace`;
  context.textBaseline = "top";
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLUMNS; x++) {
      const at = (y * COLUMNS + x) * 2;
      context.fillStyle = css(cells[at + 1]! >> 4);
      context.fillRect(x * W, y * H, W, H);
      context.fillStyle = css(cells[at + 1]! & 15);
      context.fillText(glyph(cells[at]!), x * W, y * H + 1, W);
    }
  }
}

function open(bytes: ArrayBuffer): void {
  const help = openHelp(new Uint8Array(bytes));
  viewer = createViewer(help, findTopic(help, "-9995") ?? 0);
  document.body.replaceChildren(canvas);
  draw();
}

addEventListener("keydown", (event) => {
  const key: Key | undefined = event.key === "Tab" ? (event.shiftKey ? "previous" : "next") : KEYS[event.key];
  if (!viewer || !key) return;
  event.preventDefault();
  press(viewer, key);
  draw();
});
canvas.addEventListener("click", (event) => {
  if (!viewer) return;
  const box = canvas.getBoundingClientRect();
  click(viewer, Math.floor((event.clientX - box.left) / W), Math.floor((event.clientY - box.top) / H));
  draw();
});

const response = await fetch("QBASIC.HLP");
if (response.ok) {
  open(await response.arrayBuffer());
} else {
  const picker = document.createElement("input");
  picker.type = "file";
  picker.addEventListener("change", async () => open(await picker.files![0]!.arrayBuffer()));
  document.body.replaceChildren("Choose QBASIC.HLP: ", picker);
}
