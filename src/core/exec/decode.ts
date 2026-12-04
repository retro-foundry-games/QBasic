// P-code lines to a flat list of operations.
//
// Not transcribed: the original compiles its p-code to threaded code (segment 14FB). The operand layouts
// here are read from what the parser (parser.ts) writes.
import { unsupported } from "./values.ts";

export interface Op {
  /** Low 10 bits of the opcode word. */
  code: number;
  /** High 6 bits. */
  hi: number;
  /** Operand words. */
  args: number[];
  line: number;
}

/** Operand words, for operations with a fixed number. */
const FIXED: Record<number, number> = {
  0x000b: 1, 0x000c: 1, 0x000d: 1, 0x000e: 2, 0x000f: 2, 0x0010: 2, 0x0011: 1, 0x0012: 1, 0x0013: 1,
  0x0019: 1, 0x001b: 3, 0x001d: 1,
  0x0047: 1, 0x0048: 1, 0x0049: 1, 0x004a: 1, 0x004d: 1,
  0x0053: 1, 0x0054: 1, 0x0055: 1, 0x0056: 2, 0x0057: 2, 0x0059: 1, 0x005b: 1, 0x005d: 1, 0x005e: 1,
  0x0060: 1, 0x0061: 1, 0x0062: 1, 0x0063: 1, 0x0064: 1, 0x0065: 2, 0x0066: 2, 0x0067: 1,
  0x006b: 1, 0x0070: 1, 0x0074: 1, 0x0079: 1, 0x007a: 1,
  0x00a1: 1, 0x00a2: 1, 0x00a4: 1, 0x00ac: 1, 0x00b2: 1, 0x00b3: 1, 0x00b8: 1,
  0x00c0: 1, 0x00c1: 1, 0x00c9: 1, 0x00ca: 1, 0x00de: 1, 0x00df: 1, 0x00ed: 1,
  0x0165: 1, 0x0166: 2, 0x0167: 1, 0x0168: 2, 0x0169: 1, 0x016a: 2, 0x016b: 2, 0x016c: 4,
  // LEN is followed by a word for its binding
  0x012d: 1, 0x015c: 1, 0x015d: 1,
  0x0028: 1, 0x006d: 1, 0x0037: 2, 0x0038: 2, 0x0026: 2, 0x004f: 2, 0x001e: 1, 0x001f: 1,
  0x00a5: 2, 0x0072: 1, 0x00b5: 1, 0x0078: 0, 0x00e7: 1, 0x009f: 0, 0x00a0: 0, 0x00b4: 0, 0x00bb: 1, 0x00bc: 1, 0x00bd: 1, 0x00be: 1, 0x00b0: 0, 0x00c2: 1, 0x00f2: 1, 0x017d: 1,
};

// Not transcribed
export function decode(lines: number[][]): Op[] {
  const ops: Op[] = [];
  lines.forEach((words, line) => {
    // the first word is the indent; an indent over 24 columns takes two
    let i = (words[0]! & 0x3ff) === 0 ? 1 : (words[0]! & 0x3ff) === 1 ? 2 : 0;
    while (i < words.length) {
      const word = words[i++]!;
      const code = word & 0x3ff;
      const hi = word >> 10;
      let length = FIXED[code] ?? 0;
      let skip = 0;
      switch (code) {
        case 0x0004: // label: 0, name
        case 0x0034:
          length = 2;
          break;
        case 0x0005:
        case 0x0035:
          length = 3;
          break;
        case 0x0007:
          length = 1;
          break;
        case 0x0015: // AS name, column
          length = 2;
          break;
        case 0x0016: // AS type, column; ANY has none
          length = 2;
          break;
        case 0x017c: // STRING * n: 6, length, column
          length = 3;
          break;
        case 0x0020: // TYPE: ffff, name
          length = 2;
          break;
        case 0x0021:
        case 0x0022:
        case 0x0099:
        case 0x0097:
        case 0x00e3:
          skip = 1 + ((words[i]! + 1) >> 1);
          break;
        case 0x00a6: // DATA: length, column, text
          length = 2 + ((words[i]! - 2 + 1) >> 1);
          break;
        case 0x016d:
          length = 1 + ((words[i]! + 1) >> 1);
          break;
        case 0x0044: // DECLARE, DEF FN, FUNCTION, SUB: the length in bytes of the rest
        case 0x0045:
        case 0x0058:
        case 0x0076:
          length = 1 + (words[i]! >> 1);
          break;
        case 0x0089: // INPUT: items + 1, flags, then a word per two further items
          length = 2 + ((words[i]! - 1) >> 1);
          break;
        case 0x0068:
        case 0x0069:
          length = 1 + (words[i]! >> 1);
          break;
      }
      if (skip) {
        i += skip;
        continue;
      }
      if (i + length > words.length) unsupported(`p-code ${word.toString(16)} on line ${line + 1}`);
      const args = words.slice(i, i + length);
      i += length;
      // layout words and the end of the line; ':' (0006, 0007) is kept as a statement boundary
      if (code === 0x0008 || code === 0x0017) continue;
      ops.push({ code, hi, args, line });
    }
  });
  return ops;
}

// Not transcribed
export const text = (words: number[], length: number): string => {
  let s = "";
  for (let i = 0; i < length; i++) s += String.fromCharCode((words[i >> 1]! >> (i & 1 ? 8 : 0)) & 0xff);
  return s;
};
