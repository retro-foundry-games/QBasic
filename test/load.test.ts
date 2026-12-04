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
const skip = !existsSync(IMAGE) || !existsSync(RUNTIME);
// captured by tools/capture_load.py
const DIR = "test/load";

test("loading, with '_' and refused lines, gives the original's p-code", { skip }, async (t) => {
  const tables = loadTables(readFileSync(IMAGE), JSON.parse(readFileSync(RUNTIME, "utf8")));
  for (const file of readdirSync(DIR).filter((f) => f.endsWith(".bas"))) {
    await t.test(file, () => {
      const captured = JSON.parse(readFileSync(`${DIR}/${file.slice(0, -4)}.load.json`, "utf8")) as { lines: string[][] };
      const symbols = new SymbolTables();
      const lines = readLines(readFileSync(`${DIR}/${file}`, "latin1"));
      let at = 0;
      const next = (): string | undefined => lines[at++];
      const got: string[] = [];
      while (at < lines.length) {
        try {
          const words = parseLine(tables, symbols, next()!, { number: scanNumber }, false, next);
          got.push(words.map((w) => w.toString(16).padStart(4, "0")).join(" "));
        } catch (error) {
          // a refused line is left out and the rest still load; anything else is a failure
          if ((error as Error).constructor.name !== "SyntaxFault") throw error;
        }
      }
      assert.deepEqual(
        got,
        captured.lines.map((l) => l.join(" ")),
      );
    });
  }
});
