import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { loadTables } from "../src/core/parser/data.ts";
import { loadProgram } from "../src/core/run.ts";

const IMAGE = "build/QBASIC.img";
const RUNTIME = "build/parser_tables.json";
const skip = !existsSync(IMAGE) || !existsSync(RUNTIME);

// each message as the original's dialog showed it for the same line
const CASES: [string, string][] = [
  ["x = (1 + 2", "Expected: )"],
  ["IF x PRINT 1", "Expected: THEN"],
  ['OPEN "a" FOR NOTHING AS #1', "Expected: APPEND or INPUT or OUTPUT or RANDOM or BINARY"],
  ["x = 1 : ELSE", "Must be first statement on the line"],
  ["DEFINT 1", "Expected: letter"],
  ["SUB x%", "Identifier cannot end with %, &, !, #, or $"],
  ["NEXT 5", "Expected: variable or end-of-statement"],
  ["ON x 10", "Expected: GOTO or GOSUB"],
];

test("syntax errors carry the original's words", { skip }, () => {
  const tables = loadTables(readFileSync(IMAGE), JSON.parse(readFileSync(RUNTIME, "utf8")));
  for (const [line, message] of CASES) assert.throws(() => loadProgram(tables, `${line}\r\n`), { message }, line);
});
