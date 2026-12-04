// Parses every DIR/NAME.bas and compares with DIR/NAME.load.json from tools/capture_load.py.
//   node tools/compare_load.ts DIR
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { loadTables } from "../src/core/parser/data.ts";
import { loadProgram } from "../src/core/run.ts";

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
  try {
    const hex = loadProgram(t, readFileSync(`${dir}/${file}`, "latin1")).pcode.map((l) =>
      l.map((w) => w.toString(16).padStart(4, "0")).join(" "));
    const good = want.filter((w, i) => hex[i] === w).length;
    matching += good;
    if (good === want.length && hex.length === want.length) identical++;
    else {
      const bad = want.findIndex((w, i) => hex[i] !== w);
      console.log(`${file} ${names[file] ?? ""}: ${good}/${want.length}, first at ${bad}\n  want ${want[bad]}\n  got  ${hex[bad]}`);
    }
  } catch (error) {
    console.log(`${file} ${names[file] ?? ""}: original recorded ${want.length} lines; ${(error as Error).message}`);
  }
}
console.log(`files ${files}, p-code identical ${identical}; lines ${lines}, matching ${matching}`);
