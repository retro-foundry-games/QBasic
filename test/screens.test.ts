import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { inflateSync } from "node:zlib";
import { loadTables } from "../src/core/parser/data.ts";
import { runProgram } from "../src/core/run.ts";

const IMAGE = "build/QBASIC.img";
const RUNTIME = "build/parser_tables.json";
const skip = !existsSync(IMAGE) || !existsSync(RUNTIME);
// captured by tools/capture_screen.py
const DIR = "test/screens";

const capture = (name: string): { mode: number; pixels: Buffer } => {
  const j = JSON.parse(readFileSync(`${DIR}/${name}.json`, "utf8")) as { mode: number; pixels: string };
  return { mode: j.mode, pixels: inflateSync(Buffer.from(j.pixels, "base64")) };
};

test("screens match the original's video memory", { skip }, async (t) => {
  const tables = loadTables(readFileSync(IMAGE), JSON.parse(readFileSync(RUNTIME, "utf8")));
  for (const file of readdirSync(DIR).filter((f) => f.endsWith(".bas") && !f.startsWith("blank"))) {
    await t.test(file, () => {
      const source = readFileSync(`${DIR}/${file}`, "latin1");
      const original = capture(file.replace(".bas", ""));
      const mode = /SCREEN (\d+)/.exec(source)![1]!;
      // what the emulator itself leaves on an empty screen is not the program's
      const blank = capture(`blank${mode}`).pixels;
      const got = runProgram(tables, source).picture!.pixels;
      assert.equal(got.length, original.pixels.length);
      const differ = [...got].filter((p, i) => !blank[i] && p !== original.pixels[i]).length;
      assert.equal(differ, 0);
    });
  }
});
