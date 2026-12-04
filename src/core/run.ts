// Loading a source file and running it.
//
// Source and output are strings of CP437 bytes on the inside; runProgram returns the output as text.
import { glyph } from "./cp437.ts";
import { defaultHost, type Host } from "./exec/host.ts";
import { Chain, Machine, type Ending } from "./exec/machine.ts";
import { CompileError } from "./exec/values.ts";
import type { Tables } from "./parser/data.ts";
import { scanNumber } from "./parser/number.ts";
import { readLines } from "./parser/load.ts";
import { parseLine } from "./parser/parser.ts";
import { SymbolTables } from "./parser/symbols.ts";

/** Operations run before an endless program is stopped. */
const STEPS = 2_000_000;

export function loadProgram(t: Tables, source: string): { pcode: number[][]; symbols: SymbolTables } {
  const symbols = new SymbolTables();
  const lines = readLines(source);
  const pcode: number[][] = [];
  let at = 0;
  const next = (): string | undefined => lines[at++];
  while (at < lines.length) pcode.push(parseLine(t, symbols, next()!, { number: scanNumber }, false, next));
  return { pcode, symbols };
}

// control characters PRINT wrote stay themselves
const decodeText = (bytes: string): string =>
  bytes.replace(/[^\r\n\t\x20-\x7e]/g, (c) => (c.charCodeAt(0) < 0x20 ? c : glyph(c.charCodeAt(0))));

export interface Result {
  pcode: number[][];
  output: string;
  /** How the run ended. Anything not transcribed or not implemented throws NotTranscribed instead. */
  ending: Ending;
  /** The graphics screen, if the program ended in a graphics mode. */
  picture?: ReturnType<Machine["picture"]>;
  /** The text screen, when the program ran and did not end in a graphics mode. */
  text?: ReturnType<Machine["textScreen"]>;
}

export function runProgram(t: Tables, source: string, host: Host = defaultHost(), steps = STEPS): Result {
  const first = loadProgram(t, source);
  const { pcode } = first;
  let output = "";
  let program = first;
  let previous: Machine | undefined;
  let carried: Chain["common"] = [];
  // CHAIN and RUN go round again
  for (let programs = 0; programs < 100; programs++) {
    try {
      const machine = new Machine(program.pcode, program.symbols, host);
      if (previous) machine.inherit(previous);
      machine.carried = carried;
      previous = machine;
      try {
        const ending = machine.run(steps);
        const picture = machine.picture();
        const shown = picture ? { picture } : { text: machine.textScreen() };
        return { pcode, output: decodeText(output + machine.output), ending, ...shown };
      } catch (signal) {
        if (!(signal instanceof Chain)) throw signal;
        output += machine.output;
        carried = signal.common;
        program = loadProgram(t, signal.source);
      }
    } catch (error) {
      // an error found before the first statement runs: nothing is printed
      if (!(error instanceof CompileError)) throw error;
      const found = { code: 0, message: error.message, line: error.line };
      return { pcode, output: decodeText(output), ending: { reason: "error", error: found } };
    }
  }
  return { pcode, output: decodeText(output), ending: { reason: "step limit" } };
}
