import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { loadTables } from "../src/core/parser/data.ts";
import { loadProgram, runProgram } from "../src/core/run.ts";

const IMAGE = "build/QBASIC.img";
const RUNTIME = "build/parser_tables.json";
const skip = !existsSync(IMAGE) || !existsSync(RUNTIME);

// captured by tools/run_original.py
const DIR = "test/programs";
// output depends on the emulated machine: its stdout is redirected, so neither PRINT nor LOCATE moves the other's
// position; INKEY$ returns a key; MKDIR fails. loadcases.bas is for the p-code: arrays in COMMON do not run;
// longline.bas likewise, for the loader's line joining
const OUTPUT_DIFFERS = new Set(["cursor.bas", "key.bas", "dirs.bas", "layout.bas", "loadcases.bas", "longline.bas", "continue.bas"]);

test("loaded files parse and run as the original did", { skip }, async (t) => {
  const tables = loadTables(readFileSync(IMAGE), JSON.parse(readFileSync(RUNTIME, "utf8")));
  // refused.bas has lines the original refuses; test/load.test.ts checks it
  for (const file of readdirSync(DIR).filter((f) => f.endsWith(".bas") && f !== "refused.bas")) {
    const source = readFileSync(`${DIR}/${file}`, "latin1");
    const original = JSON.parse(readFileSync(`${DIR}/${file.replace(".bas", ".json")}`, "utf8")) as {
      output: string;
      lines: { text: string; pcode: string[] }[];
    };
    await t.test(file, () => {
      const got = loadProgram(tables, source).pcode.map((l) => l.map((w) => w.toString(16).padStart(4, "0")));
      // the capture also records a snapshot whenever a word 0008 is written inside a line
      const want = original.lines.filter((l, i) => {
        const next = original.lines[i + 1];
        return !(next && next.text === l.text && next.pcode.length > l.pcode.length);
      });
      assert.deepEqual(
        got,
        want.map((l) => l.pcode),
      );
      if (!OUTPUT_DIFFERS.has(file)) assert.equal(runProgram(tables, source).output, original.output);
    });
  }
});

const tables = (): ReturnType<typeof loadTables> =>
  loadTables(readFileSync(IMAGE), JSON.parse(readFileSync(RUNTIME, "utf8")));

test("what is not implemented is refused", { skip }, () => {
  for (const source of ["PRINT FRE(0)\r\n", "SHELL\r\n", 'x = VARPTR(a)\r\n'])
    assert.throws(() => runProgram(tables(), source), /./);
});

test("nothing stops silently", { skip }, () => {
  const run = (source: string): unknown => runProgram(tables(), source).ending;
  assert.deepEqual(run("x% = 40000\r\n"), { reason: "error", error: { code: 6, message: "Overflow", line: 0 } });
  assert.deepEqual(run("DO\r\nLOOP\r\n"), { reason: "step limit" });
  assert.deepEqual(run("INPUT a\r\n"), { reason: "waiting for input" });
  assert.deepEqual(run("FOR i = 1 TO 2\r\n"), {
    reason: "error",
    error: { code: 0, message: "for block not closed", line: 0 },
  });
});

test("timer events", { skip }, () => {
  let seconds = 100;
  const host = {
    now: () => ({ year: 2000, month: 1, day: 1, seconds: (seconds += 0.25) }),
    inkey: () => "",
    line: () => undefined,
  };
  const source = ["ON TIMER(1) GOSUB t", "TIMER ON", "DO WHILE n < 2: LOOP", 'PRINT "got"; n', "END", "t: n = n + 1: RETURN"];
  const got = runProgram(tables(), source.join("\r\n"), host);
  assert.match(got.output, /^got [23] \r\n$/);
});

test("keyboard INPUT", { skip }, () => {
  const typed = ["x", "5", "1,2", "a, b"];
  const host = { now: () => ({ year: 2000, month: 1, day: 1, seconds: 0 }), inkey: () => "", line: () => typed.shift() };
  const source = ["INPUT a%", 'INPUT "two: ", x, y', 'LINE INPUT "line? "; l$', "PRINT a%; x + y; l$"].join("\r\n");
  const got = runProgram(tables(), source, host);
  assert.deepEqual(got.output.split("\r\n"), ["? x", "", "Redo from start", "? 5", "two: 1,2", "line? a, b", " 5  3 a, b", ""]);
});
