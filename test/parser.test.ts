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

test("p-code matches the original's", { skip }, async (t) => {
  const tables = loadTables(readFileSync(IMAGE), JSON.parse(readFileSync(RUNTIME, "utf8")));
  const { lines, ...end } = JSON.parse(readFileSync("test/fixtures/pcode.json", "utf8")) as {
    lines: { typed: string; seen: string; pcode: string[] }[];
    names: string;
    variables: string;
  };
  // one session: the tables carry over from line to line, as in the original
  const symbols = new SymbolTables();
  // written by tools/trace_names.py: the original's tables after the last line made only of assignments
  const original = JSON.parse(readFileSync("test/fixtures/symbols.json", "utf8")) as {
    names: string;
    variables: string;
  };
  const hex = (d: Uint8Array): string => Buffer.from(d).toString("hex");
  // the editor indents the lines after an indented one
  let indented = false;
  for (const { typed, pcode } of lines) {
    indented ||= typed.startsWith("    ");
    const source = indented ? "    " + typed.trimStart() : typed;
    await t.test(typed, () => {
      const got = parseLine(tables, symbols, source, stubs).map((w) => w.toString(16).padStart(4, "0"));
      assert.deepEqual(got, pcode);
    });
    if (typed === "x% = 7") {
      await t.test("both symbol tables match the original's memory", () => {
        assert.equal(hex(symbols.names.subarray(0, symbols.namesUsed)), original.names);
        assert.equal(hex(symbols.variables.subarray(0, symbols.variablesUsed)), original.variables);
      });
    }
  }
  await t.test("symbol tables at the end", () => {
    assert.equal(hex(symbols.names.subarray(0, symbols.namesUsed)), end.names);
    assert.equal(hex(symbols.variables.subarray(0, symbols.variablesUsed)), end.variables);
  });
});
