// A table of the graphics, PEEK and POKE help examples against their captures.
//   node tools/graphics_examples.ts
// Runs test/graphics_examples.test.ts, which compares, and prints one row per example.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const run = spawnSync("node", ["--test", "--test-reporter=tap", "test/graphics_examples.test.ts"], { encoding: "utf8" });
const rows = [...run.stdout.matchAll(/^ {4}(not ok|ok) \d+ - (\S+)(?: # (TODO|SKIP) ?(.*))?$/gm)];
if (!rows.length) {
  console.log("nothing compared: are test/examples and test/examples/screens there?");
  process.exit(1);
}
console.log("example".padEnd(46), "screen".padEnd(10), "captured at".padEnd(34), "result");
for (const [, ok, name, mark, why] of rows) {
  const path = `test/examples/screens/${name}.json`;
  let screen = "-";
  let point = "-";
  if (existsSync(path)) {
    const c = JSON.parse(readFileSync(path, "utf8"));
    screen = c.text ? "text" : `mode ${c.mode}`;
    point = c.point.inkey
      ? `key on INKEY$ call ${c.point.inkey}`
      : c.point.lines
        ? `typed ${c.point.lines.length} lines, then end`
        : c.error
          ? "error dialog"
          : "program end";
  }
  const result = mark ? `NOT COMPARED: ${why}` : ok === "ok" ? "identical" : "DIFFERS";
  console.log(name!.padEnd(46), screen.padEnd(10), point.padEnd(34), result);
}
const count = (f: (r: (typeof rows)[number]) => boolean): number => rows.filter(f).length;
console.log(
  `\nidentical ${count((r) => r[1] === "ok" && !r[3])}, differ ${count((r) => r[1] !== "ok" && !r[3])},` +
    ` not compared ${count((r) => !!r[3])} of ${rows.length}`,
);
console.log("text screens: row 25 left out (QBasic's message). Graphics: every pixel. Glyph shapes are made up.");
console.log("PRINT output is also compared where run_original.py's capture settled, except 091 (redirected there).");
