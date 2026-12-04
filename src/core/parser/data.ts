// The parser's tables, read from the unpacked EXE and from a running original. Nothing here is written by us.

const SEG = 0x0203 * 16;

export interface Tables {
  /** Segment 0203. */
  code: Uint8Array;
  /** Segment 0, which holds the error messages. */
  messages: Uint8Array;
  /** DS:14E0, DS:14B0, DS:153A, DS:154A, which the program builds at run time. */
  precedence: Uint8Array;
  operatorWords: Uint8Array;
  constantWords: Uint8Array;
  constantSizes: Uint8Array;
}

const hex = (s: string): Uint8Array => Uint8Array.from(s.match(/../g) ?? [], (b) => parseInt(b, 16));

export function loadTables(image: Uint8Array, runtime: Record<string, string>): Tables {
  const table = (name: string): Uint8Array => {
    const value = runtime[name];
    if (!value) throw new Error(`missing run-time table ${name}`);
    return hex(value);
  };
  return {
    code: image.subarray(SEG, 0x0c14 * 16),
    messages: image.subarray(0, 0x1f20),
    precedence: table("operator_precedence"),
    operatorWords: table("operator_words"),
    constantWords: table("constant_words"),
    constantSizes: table("constant_sizes"),
  };
}

export const u16 = (d: Uint8Array, o: number): number => d[o]! | (d[o + 1]! << 8);
