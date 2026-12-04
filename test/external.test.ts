import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { loadTables } from "../src/core/parser/data.ts";
import { readLines } from "../src/core/parser/load.ts";
import { scanNumber } from "../src/core/parser/number.ts";
import { parseLine } from "../src/core/parser/parser.ts";
import { SymbolTables } from "../src/core/parser/symbols.ts";

const IMAGE = "build/QBASIC.img";
const RUNTIME = "build/parser_tables.json";
// third-party programs, kept out of git: NAME.bas with NAME.load.json from tools/capture_load.py
const DIR = "build/grumbel/cases";
const skip = !existsSync(IMAGE) || !existsSync(RUNTIME) || !existsSync(DIR);

// line by line as the original loads: a refused line is reported and left out, the rest still load
function load(tables: ReturnType<typeof loadTables>, source: string): { pcode: string[]; refused: string[] } {
  const symbols = new SymbolTables();
  const pcode: string[] = [];
  const refused: string[] = [];
  const file = readLines(source);
  let at = 0;
  // the tokenizer takes further lines itself where a '_' continues one
  const next = (): string | undefined => file[at++];
  while (at < file.length) {
    const number = at + 1;
    try {
      const words = parseLine(tables, symbols, next()!, { number: scanNumber }, false, next);
      pcode.push(words.map((w) => w.toString(16).padStart(4, "0")).join(" "));
    } catch (error) {
      refused.push(`line ${number}: ${(error as Error).message}`);
    }
  }
  return { pcode, refused };
}

test("p-code of the external programs matches the original's", { skip }, () => {
  const tables = loadTables(readFileSync(IMAGE), JSON.parse(readFileSync(RUNTIME, "utf8")));
  const differing: string[] = [];
  const refused: string[] = [];
  let files = 0;
  for (const file of readdirSync(DIR).filter((f) => f.endsWith(".bas"))) {
    const json = `${DIR}/${file.slice(0, -4)}.load.json`;
    if (!existsSync(json)) continue;
    files++;
    const want = (JSON.parse(readFileSync(json, "utf8")).lines as string[][]).map((l) => l.join(" "));
    const got = load(tables, readFileSync(`${DIR}/${file}`, "latin1"));
    if (got.pcode.join("\n") !== want.join("\n")) differing.push(file);
    for (const r of got.refused) refused.push(`${file} ${r}`);
  }
  assert.ok(files > 0);
  assert.deepEqual(differing, []);
  // 073 holds one broken line, which the original refuses with this message
  assert.deepEqual(refused.map((r) => r.replace(/ line \d+/, "")), ["073.bas: Expected: expression"]);
});
