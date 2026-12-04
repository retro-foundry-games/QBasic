// Parses every DIR/NAME.bas and compares with DIR/NAME.load.json from tools/capture_load.py.
//   node tools/compare_load.ts DIR
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { loadTables } from "../src/core/parser/data.ts";
import { readLines } from "../src/core/parser/load.ts";
import { scanNumber } from "../src/core/parser/number.ts";
import { parseLine } from "../src/core/parser/parser.ts";
import { SymbolTables } from "../src/core/parser/symbols.ts";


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

const dir = process.argv[2]!;
const t = loadTables(readFileSync("build/QBASIC.img"), JSON.parse(readFileSync("build/parser_tables.json", "utf8")));
const names = existsSync(`${dir}/names.json`) ? JSON.parse(readFileSync(`${dir}/names.json`, "utf8")) : {};
let files = 0, identical = 0, lines = 0, matching = 0;
for (const file of readdirSync(dir).filter((f) => f.endsWith(".bas")).sort()) {
  const json = `${dir}/${file.slice(0, -4)}.load.json`;
  if (!existsSync(json)) continue;
  const want: string[] = JSON.parse(readFileSync(json, "utf8")).lines.map((l: string[]) => l.join(" "));
  files++;
  lines += want.length;
  const got = load(t, readFileSync(`${dir}/${file}`, "latin1"));
  const good = want.filter((w, i) => got.pcode[i] === w).length;
  matching += good;
  if (good === want.length && got.pcode.length === want.length) identical++;
  else {
    const bad = want.findIndex((w, i) => got.pcode[i] !== w);
    console.log(`${file} ${names[file] ?? ""}: ${good}/${want.length}, first at ${bad}\n  want ${want[bad]}\n  got  ${got.pcode[bad]}`);
  }
  for (const r of got.refused) console.log(`${file} ${names[file] ?? ""}: refused ${r}`);
}
console.log(`files ${files}, p-code identical ${identical}; lines ${lines}, matching ${matching}`);
