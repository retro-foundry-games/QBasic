import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { loadTables } from "../src/core/parser/data.ts";
import { parseLine } from "../src/core/parser/parser.ts";
import { SymbolTables } from "../src/core/parser/symbols.ts";
import { stubs } from "./stubs.ts";

// written by tools/unpack.py and tools/capture_pcode.py
const IMAGE = "build/QBASIC.img";
const RUNTIME = "build/parser_tables.json";
const skip = !existsSync(IMAGE) || !existsSync(RUNTIME);

test("a session with many variables", { skip }, () => {
  const tables = loadTables(readFileSync(IMAGE), JSON.parse(readFileSync(RUNTIME, "utf8")));
  const original = JSON.parse(readFileSync("test/fixtures/stress.json", "utf8")) as {
    lines: { typed: string; pcode: string[] }[];
    names: string;
    variables: string;
  };
  const symbols = new SymbolTables();
  for (const { typed, pcode } of original.lines) {
    const got = parseLine(tables, symbols, typed, stubs).map((w) => w.toString(16).padStart(4, "0"));
    assert.deepEqual(got, pcode, typed);
  }
  const hex = (d: Uint8Array): string => Buffer.from(d).toString("hex");
  assert.equal(hex(symbols.names.subarray(0, symbols.namesUsed)), original.names);
  assert.equal(hex(symbols.variables.subarray(0, symbols.variablesUsed)), original.variables);
});
