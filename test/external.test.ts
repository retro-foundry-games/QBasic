import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { loadTables } from "../src/core/parser/data.ts";
import { readLines } from "../src/core/parser/load.ts";
import { loadProgram } from "../src/core/run.ts";

const IMAGE = "build/QBASIC.img";
const RUNTIME = "build/parser_tables.json";
// third-party programs, kept out of git: NAME.bas with NAME.load.json from tools/capture_load.py
const DIR = "build/grumbel/cases";
const skip = !existsSync(IMAGE) || !existsSync(RUNTIME) || !existsSync(DIR);

test("p-code of the external programs matches the original's", { skip }, () => {
  const tables = loadTables(readFileSync(IMAGE), JSON.parse(readFileSync(RUNTIME, "utf8")));
  const differing: string[] = [];
  let files = 0;
  for (const file of readdirSync(DIR).filter((f) => f.endsWith(".bas"))) {
    const json = `${DIR}/${file.slice(0, -4)}.load.json`;
    if (!existsSync(json)) continue;
    files++;
    const want = (JSON.parse(readFileSync(json, "utf8")).lines as string[][]).map((l) => l.join(" "));
    let lines = readLines(readFileSync(`${DIR}/${file}`, "latin1"));
    // the original stops at a line it refuses; so must we, with everything before it matching
    if (want.length < lines.length) {
      assert.throws(() => loadProgram(tables, lines.slice(0, want.length + 1).join("\n")), { message: "Expected: expression" }, file);
      lines = lines.slice(0, want.length);
    }
    const got = loadProgram(tables, lines.join("\n") + "\n").pcode.map((l) =>
      l.map((w) => w.toString(16).padStart(4, "0")).join(" "));
    if (got.join("\n") !== want.join("\n")) differing.push(file);
  }
  assert.ok(files > 0);
  assert.deepEqual(differing, []);
});
