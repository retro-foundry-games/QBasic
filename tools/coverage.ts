// Scoreboard over the help examples: what the TypeScript parses and prints, against the original.
//   node tools/coverage.ts [-v] [name-substring]
// Needs src/core/run.ts to export:
//   loadProgram(tables: Tables, source: string): { pcode: number[][] }   (parse only)
//   runProgram(tables: Tables, source: string): { output: string }
// pcode has one entry per source line the original recorded, in the same order; output is what PRINT wrote.
import { existsSync, readFileSync } from "node:fs";
import { loadTables } from "../src/core/parser/data.ts";

const args = process.argv.slice(2);
const verbose = args.includes("-v");
const only = args.find((a) => a !== "-v");
// p-code is compared for every example; output not yet for graphics, drawing, PEEK and POKE
const LATER = /\b(SCREEN|PSET|PRESET|CIRCLE|PAINT|DRAW|PALETTE|PCOPY|VIEW|WINDOW|PMAP|POINT|BSAVE|BLOAD|PEEK|POKE|DEF SEG)\b|\bLINE\s*(\(|-|STEP)/i;

const tables = loadTables(
  readFileSync("build/QBASIC.img"),
  JSON.parse(readFileSync("build/parser_tables.json", "utf8")),
);
const run = existsSync("src/core/run.ts") ? await import("../src/core/run.ts") : undefined;
const index = JSON.parse(readFileSync("test/examples/index.json", "utf8")) as { file: string; title: string }[];

const total = { examples: 0, later: 0, pcode: 0, comparable: 0, output: 0, prose: 0, rejected: 0 };
const reasons = new Map<string, number>();
for (const { file } of index) {
  if (only && !file.includes(only)) continue;
  const source = readFileSync(`test/examples/${file}`, "latin1");
  const original = JSON.parse(readFileSync(`test/examples/${file.replace(/\.bas$/, ".json")}`, "utf8")) as {
    status: string;
    output: string;
    lines: { text: string; pcode: string[] }[];
    screen?: string[];
  };
  // some "examples" are prose, which the original refuses with a dialog; refusing with its words is the match
  const refusal = original.screen?.join("\n").match(/Expected: [a-z-]+/)?.[0];
  if (refusal) {
    total.prose++;
    try {
      run!.loadProgram(tables, source);
    } catch (error) {
      if ((error as Error).message === refusal) total.rejected++;
      else if (verbose) console.log(`${file}: original says ${refusal}, got ${(error as Error).message}`);
    }
    continue;
  }
  total.examples++;
  let note = "";
  try {
    if (!run) throw new Error("no src/core/run.ts");
    const hex = run
      .loadProgram(tables, source)
      .pcode.map((l: number[]) => l.map((w) => w.toString(16).padStart(4, "0")).join(" "));
    const want = original.lines.map((l) => l.pcode.join(" "));
    const bad = want.findIndex((w, i) => hex[i] !== w);
    if (bad < 0 && hex.length === want.length) total.pcode++;
    else note = `p-code line ${bad} of ${want.length}/${hex.length}: ${JSON.stringify(original.lines[bad]?.text)} want ${want[bad]} got ${hex[bad]}`;
  } catch (error) {
    note = `parse: ${(error as Error).message}`;
  }
  if (LATER.test(source)) total.later++;
  else if (original.status !== "budget") {
    // a program that never went idle has no settled output
    total.comparable++;
    try {
      const got = run!.runProgram(tables, source);
      if (got.output === original.output) total.output++;
      else note ||= `output want ${JSON.stringify(original.output.slice(0, 80))} got ${JSON.stringify(got.output.slice(0, 80))}`;
    } catch (error) {
      note ||= `run: ${(error as Error).message}`;
    }
  }
  if (note) {
    const key = note.replace(/ line \d+.*/, "").slice(0, 70);
    reasons.set(key, (reasons.get(key) ?? 0) + 1);
    if (verbose) console.log(`${file}: ${note}`);
  }
}
console.log(`examples ${total.examples}, of which ${total.later} graphics/PEEK/POKE (p-code only)`);
console.log(`p-code identical ${total.pcode}/${total.examples}`);
console.log(`prose the original refuses: ${total.rejected}/${total.prose} refused with the same message`);
console.log(`output identical ${total.output}/${total.comparable} (programs that settled)`);
for (const [reason, n] of [...reasons].sort((a, b) => b[1] - a[1]).slice(0, 15)) console.log(`  ${n}  ${reason}`);
