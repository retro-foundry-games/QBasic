// The graphics, PEEK and POKE help examples, screen and output against the original.
// Captures (out of git, like the examples): uv run tools/capture_examples.py
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { inflateSync } from "node:zlib";
import { defaultHost, type Host } from "../src/core/exec/host.ts";
import { loadTables } from "../src/core/parser/data.ts";
import { runProgram, type Result } from "../src/core/run.ts";

const IMAGE = "build/QBASIC.img";
const RUNTIME = "build/parser_tables.json";
const EXAMPLES = "test/examples";
const SCREENS = "test/examples/screens";
const LATER =
  /\b(SCREEN|PSET|PRESET|CIRCLE|PAINT|DRAW|PALETTE|PCOPY|VIEW|WINDOW|PMAP|POINT|BSAVE|BLOAD|PEEK|POKE|DEF SEG)\b|\bLINE\s*(\(|-|STEP)/i;
// examples that cannot be compared
const CANNOT: Record<string, string> = {
  "138": "CALL ABSOLUTE runs machine code at a VARPTR address; neither is modelled",
};

// the baseline captures' stdout is redirected, where LOCATE does not move PRINT's column; the screen is the check
const OUTPUT_REDIRECTED = new Set(["091"]);

interface Capture {
  ended: boolean;
  mode: number;
  text: boolean;
  error: string | null;
  point: { lines?: string[]; inkey?: number };
  keyboard_flags: number;
  screen: string;
}

const examples = existsSync(EXAMPLES)
  ? readdirSync(EXAMPLES).filter((f) => {
      if (!f.endsWith(".bas")) return false;
      const source = readFileSync(`${EXAMPLES}/${f}`, "latin1");
      return LATER.test(source) && !source.includes("REMLINE.BAS illustrates");
    })
  : [];
const skip =
  !existsSync(IMAGE) || !existsSync(RUNTIME) || !examples.length || !existsSync(SCREENS)
    ? "the examples or their screen captures are not here"
    : false;

// the made-up glyphs tools/qbasic_vga.py draws
const font = (height: number): Uint8Array =>
  Uint8Array.from({ length: 256 * height }, (_, i) => {
    const c = Math.floor(i / height);
    return (((c * 37) ^ ((i % height) * 11) ^ (c >> 3)) | 1) & 0xff;
  });

// drive the program as the capture drove the original
function host(point: Capture["point"], memory: Map<number, number>): Host {
  const lines = [...(point.lines ?? [])];
  let calls = 0;
  return {
    ...defaultHost(),
    font,
    line: () => lines.shift(),
    inkey: () => (++calls === point.inkey ? "q" : ""),
    memory: { peek: (a) => memory.get(a) ?? 0, poke: (a, v) => void memory.set(a, v) },
  };
}

function compare(capture: Capture, got: Result): void {
  assert.equal(got.ending.error?.message ?? null, capture.error, "how the program ended");
  const screen = inflateSync(Buffer.from(capture.screen, "base64"));
  if (!capture.text) {
    const pixels = got.picture!.pixels;
    assert.equal(pixels.length, screen.length);
    assert.equal(pixels.filter((p, i) => p !== screen[i]).length, 0, "pixels that differ");
    return;
  }
  const { characters, attributes } = got.text!;
  const wrong: string[] = [];
  // row 25 holds QBasic's own "Press any key to continue"
  for (let i = 0; i < 80 * 24; i++) {
    const character = screen[2 * i] || 32;
    if (characters[i] !== character) wrong.push(`character at ${i % 80},${Math.floor(i / 80)}`);
    else if (character !== 32 && attributes[i] !== screen[2 * i + 1]) wrong.push(`colour at ${i}`);
  }
  assert.deepEqual(wrong.slice(0, 5), [], `${wrong.length} cells differ`);
}

test("graphics, PEEK and POKE help examples", { skip }, async (t) => {
  const tables = loadTables(readFileSync(IMAGE), JSON.parse(readFileSync(RUNTIME, "utf8")));
  for (const file of examples) {
    const name = file.replace(/\.bas$/, "");
    const path = `${SCREENS}/${name}.json`;
    const capture = existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as Capture) : undefined;
    const why = CANNOT[name.slice(0, 3)] ?? (!capture ? "no capture" : !capture.ended ? "the capture never ended" : "");
    await t.test(name, { skip: why || false }, () => {
      const memory = new Map([[0x417, 0x80]]);
      const got = runProgram(tables, readFileSync(`${EXAMPLES}/${file}`, "latin1"), host(capture!.point, memory));
      compare(capture!, got);
      // PRINT's bytes, against tools/run_original.py's capture where that settled
      const original = JSON.parse(readFileSync(`${EXAMPLES}/${name}.json`, "utf8")) as { status: string; output: string };
      if (original.status !== "budget" && !OUTPUT_REDIRECTED.has(name.slice(0, 3)))
        assert.equal(got.output, original.output);
      // the keyboard flags the PEEK and POKE examples change
      if (/POKE &H417/.test(readFileSync(`${EXAMPLES}/${file}`, "latin1")))
        assert.equal(memory.get(0x417), capture!.keyboard_flags);
    });
  }
});
