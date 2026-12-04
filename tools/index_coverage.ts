// Which entries of the help index (statements, functions, keywords) are shown to work.
//   node tools/index_coverage.ts [-v]
// The index is read from the help file each time. An entry counts through the programs in test/programs and
// test/examples that use it:
//   verified  a program using it has the original's p-code and the original's non-empty output
//   runs      the p-code matches and the program runs without being refused, but no output confirms it
//   parses    the p-code matches; running throws, or its output differs
//   none      no program using it has matching p-code
// A match says nothing about the cases no program tries.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { openHelp, readTopic } from "../src/core/help/file.ts";
import { parseTopic } from "../src/core/help/topic.ts";
import { loadTables } from "../src/core/parser/data.ts";
import { loadProgram, runProgram } from "../src/core/run.ts";

const INDEX_TITLE = "QBasic Online Help Index";

const help = openHelp(readFileSync("build/game/QBASIC.HLP"));
const entries: string[] = [];
for (let n = 0; n < help.topicCount; n++) {
  const topic = parseTopic(readTopic(help, n), help.control);
  if (topic.commands.find((c) => c.startsWith("n"))?.slice(1) !== INDEX_TITLE) continue;
  for (const line of topic.lines) {
    for (const part of Buffer.from(line.text).toString("latin1").split(/\s{2,}/)) {
      const name = part.trim();
      if (/ (Functions?|Statements?|Keywords?|Operator|Metacommand)$/.test(name)) entries.push(name);
    }
  }
}
// headings of topics about several things
const GENERAL = new Set(["Data Type Keywords"]);

const SPECIAL: Record<string, RegExp> = {
  "GET (File I/O) Statement": /\bGET\s*(#|\d)/,
  "GET (Graphics) Statement": /\bGET\s*(STEP\s*)?\(/,
  "PUT (File I/O) Statement": /\bPUT\s*(#|\d)/,
  "PUT (Graphics) Statement": /\bPUT\s*(STEP\s*)?\(/,
  "LINE (Graphics) Statement": /\bLINE\s*(\(|-|STEP)/,
  "INPUT Statement": /(?<!LINE )\bINPUT\b(?!\$)(?!\s*(FOR|AS))/,
  "KEY (Assignment) Statement": /\bKEY\s+(?!\()(\d|LIST|ON|OFF|[A-Z])/,
  "KEY (Event Trapping) Statement": /\bKEY\s*\(/,
  "PLAY (Music) Statement": /(^|:)\s*PLAY\s+(?!ON\b|OFF\b|STOP\b)[^( ]/m,
  "PLAY (Event Trapping) Statements": /\bPLAY\s+(ON|OFF|STOP)\b/,
  "PLAY Function": /\bPLAY\s*\(/,
  "PEN Function": /\bPEN\s*\(/,
  "PEN Statement": /\bPEN\s+(ON|OFF|STOP)\b/,
  "STRIG Function": /(?<!ON )\bSTRIG\s*\(\d+\)(?!\s*(ON|OFF|STOP|GOSUB))/,
  "STRIG Statements": /\bSTRIG(\(\d+\))?\s+(ON|OFF|STOP)\b/,
  "TIMER Statements": /\bTIMER\s+(ON|OFF|STOP)\b/,
  "TIMER Function": /\bTIMER\b(?!\s*(\(|ON\b|OFF\b|STOP\b))/,
  "COM Statement": /\bCOM\s*\(\d\)\s+(ON|OFF|STOP)\b/,
  "MID$ Statement": /(^|:|THEN)\s*MID\$\s*\(/m,
  "MID$ Function": /[=;,+(]\s*MID\$|PRINT\s+MID\$/,
  "DEF FN Statement": /\bDEF\s+FN/,
  "REM Statement": /^\s*REM\b/m,
  "DATE$ Statement": /(^|:)\s*DATE\$\s*=/m,
  "TIME$ Statement": /(^|:)\s*TIME\$\s*=/m,
  "DATE$ Function": /[;,+(]\s*DATE\$|PRINT\s+DATE\$/,
  "TIME$ Function": /[;,+(]\s*TIME\$|PRINT\s+TIME\$/,
  "ENVIRON Statement": /\bENVIRON\b(?!\$)/,
  "SEEK Statement": /(^|:)\s*SEEK\b/m,
  "SEEK Function": /[;,+(=]\s*SEEK\s*\(|PRINT\s+SEEK/,
  "SCREEN Statement": /(^|:)\s*SCREEN\s+[^( ]/m,
  "SCREEN Function": /\bSCREEN\s*\(/,
  "IOCTL Statement": /\bIOCTL\b(?!\$)/,
  "ERROR Statement": /(?<!ON )\bERROR\b/,
  "DO...LOOP Statement": /\bDO\b/,
  "FOR...NEXT Statement": /\bFOR\b[^:\n]*=/,
  "IF...THEN...ELSE Statement": /\bIF\b/,
  "ON...GOSUB Statement": /\bON\s+(?!ERROR|COM|KEY|PEN|PLAY|STRIG|TIMER)[^:\n]*\bGOSUB\b/,
  "ON...GOTO Statement": /\bON\s+(?!ERROR)[^:\n]*\bGOTO\b/,
  "WHILE...WEND Statement": /(^|:)\s*WHILE\b/m,
  "LOCK...UNLOCK Statements": /\bLOCK\s*#/,
  "PALETTE Statements": /\bPALETTE\b/,
  "WIDTH Statements": /\bWIDTH\b/,
  "VIEW Statement": /\bVIEW\b(?!\s+PRINT)/,
};

function pattern(entry: string): RegExp {
  const special = SPECIAL[entry];
  if (special) return special;
  const words = entry.replace(/ (Functions?|Statements?|Keywords?|Operator|Metacommand)$/, "");
  const escaped = words.replace(/[$.]/g, "\\$&").replace(/ /g, "\\s+");
  return new RegExp(`${words.startsWith("$") ? "" : "\\b"}${escaped}${words.endsWith("$") ? "" : "(?![\\w$])"}`);
}

const tables = loadTables(
  readFileSync("build/QBASIC.img"),
  JSON.parse(readFileSync("build/parser_tables.json", "utf8")),
);

interface Program {
  code: string;
  raw: string;
  level: number;
  why: string;
}

const programs: Program[] = [];
for (const dir of ["test/programs", "test/examples"]) {
  if (!existsSync(dir)) continue;
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".bas"))) {
    const source = readFileSync(`${dir}/${file}`, "latin1");
    const original = JSON.parse(readFileSync(`${dir}/${file.replace(/\.bas$/, ".json")}`, "utf8")) as {
      status: string;
      output: string;
      lines: { text: string; pcode: string[] }[];
    };
    const raw = source.toUpperCase().replace(/\r/g, "");
    const code = raw.replace(/"[^"\n]*"/g, '""').replace(/('|\bREM\b).*$/gm, "");
    let level = 0;
    let why = "";
    try {
      const got = loadProgram(tables, source).pcode.map((l) => l.map((w) => w.toString(16).padStart(4, "0")).join(" "));
      // older captures also hold snapshots taken in the middle of a line
      const want = original.lines
        .filter((l, i) => {
          const next = original.lines[i + 1];
          return !(next && next.text === l.text && next.pcode.length > l.pcode.length);
        })
        .map((l) => l.pcode.join(" "));
      if (got.length === want.length && want.every((w, i) => got[i] === w)) level = 1;
      else why = "p-code differs";
      if (level) {
        const run = runProgram(tables, source);
        if (original.status !== "budget" && run.output !== original.output) why = `${file}: output differs`;
        else level = original.status !== "budget" && original.output ? 3 : 2;
      }
    } catch (error) {
      why = `${file}: ${(error as Error).message}`;
    }
    programs.push({ code, raw, level, why });
  }
}

const NAMES = ["none", "parses", "runs", "verified"];
const found: string[][] = [[], [], [], []];
for (const entry of entries) {
  if (GENERAL.has(entry)) continue;
  const p = pattern(entry);
  const using = programs.filter((x) => p.test(/Metacommand|^REM /.test(entry) ? x.raw : x.code));
  const level = Math.max(0, ...using.map((x) => x.level));
  const why = level < 2 ? (using.find((x) => x.why)?.why ?? "no program uses it") : "";
  found[level]!.push(why ? `${entry}  (${why})` : entry);
}
console.log(`help index: ${found.flat().length} entries`);
for (let level = 3; level >= 0; level--) console.log(`  ${NAMES[level]}: ${found[level]!.length}`);
for (const level of process.argv.includes("-v") ? [3, 2, 1, 0] : [1, 0]) {
  console.log(`\n${NAMES[level]}:`);
  for (const entry of found[level]!) console.log(`  ${entry}`);
}
