// Tokenizer. Addresses are offsets in segment 0203.
import { u16, type Tables } from "./data.ts";
import type { SymbolTables } from "./symbols.ts";

export const Kind = {
  Word: 0, // keyword or punctuation
  Name: 2,
  Constant: 3,
  Other: 4,
} as const;
export type Kind = (typeof Kind)[keyof typeof Kind];

/** The 16-byte token record. */
export interface Token {
  kind: Kind;
  position: number;
  /** +4: keyword or punctuation id, name-table offset, or the character of an Other token. */
  id: number;
  /** +6: keyword flags; type suffix of a name; result type of a constant. */
  flags: number;
  /** +8: operator id, or FFFF. */
  op: number;
  /** Offset in 0203 of the keyword's rule data. */
  data: number;
  /** Constants: DS:153A index and value words. Strings: index 8 and the length. */
  constant?: { type: number; words: number[] };
  /** Constants: where the next token starts (DS:7214). */
  end?: number;
  /** +B: the name stopped at a '.'. */
  dot?: boolean;
  /** +C bit 0: '.' was taken into the name. */
  dotted?: boolean;
  /** +9 bit 6: an FN name. */
  fn?: boolean;
}

/** Parts of the original that are not transcribed. */
export interface Stubs {
  /** 2258:0100, the number scanner. `at` is the first character. */
  number(line: string, at: number): { type: number; words: number[]; end: number };
}

export class NotTranscribed extends Error {}

/** DS:157C, the parser's mode bits. */
export const Mode = {
  bind: 0x01,
  noDot: 0x02,
  takeDot: 0x04,
  tookDot: 0x08,
  lineHasDot: 0x10,
  notFirst: 0x20,
  def: 0x40,
} as const;

const blank = (): Token => ({ kind: Kind.Word, position: 0, id: 0, flags: 0, op: 0xffff, data: 0 });

// 0203:19E2
export function findKeyword(t: Tables, name: string, dollar: boolean): Token | undefined {
  const first = name.charCodeAt(0) - 0x41;
  if (first < 0 || first > 0x19) return undefined;
  const d = t.code;
  let at = u16(d, 0x2c7e + 2 * first);
  let id = u16(d, at);
  at += 2;
  const rest = name.length - 1;
  while (d[at] !== 0) {
    let byte = d[at++]!;
    let extra = byte & 15;
    let length = byte >> 4;
    if (byte === 0xff) {
      extra = d[at]!;
      length = d[at + 1]!;
      at += 2;
    }
    const next = at + length + extra;
    if (length === rest) {
      let order = 0;
      for (let i = 0; i < rest && order === 0; i++) order = d[at + i]! - name.charCodeAt(i + 1);
      if (order > 0) return undefined; // entries are sorted
      if (order === 0) {
        let p = at + length;
        const flags = d[p++]!;
        if (((flags & 4) !== 0) === dollar) {
          const op = flags & 0x80 ? d[p++]! : 0xffff;
          return { ...blank(), id, flags: flags | (dollar ? 0x100 : 0), op, data: p };
        }
      }
    }
    id++;
    at = next;
  }
  return undefined;
}

// 0203:1A7C
export class Lexer {
  /** DS:7214: where the next token starts. */
  at = 0;
  /** DS:157C */
  mode = 0;
  private readonly t: Tables;
  line: string;
  /** DS:1798: set while a file loads; gives the file's next line, for a '_'. */
  private readonly more: (() => string | undefined) | undefined;
  private readonly stubs: Stubs;
  readonly symbols: SymbolTables;

  constructor(
    t: Tables,
    line: string,
    stubs: Stubs,
    symbols: SymbolTables,
    more?: () => string | undefined,
  ) {
    this.more = more;
    this.symbols = symbols;
    this.t = t;
    this.line = line;
    this.stubs = stubs;
  }

  byte(at: number): number {
    return at < this.line.length ? this.line.charCodeAt(at) & 0xff : 0;
  }

  /** cs:1962: 0,1 letter; 2 digit; 3 '.'; 4 end; 5 blank; 6 other; 7 '?'; else token id + 8. */
  private class(byte: number): number {
    return byte & 0x80 ? 6 : this.t.code[0x1962 + byte]!;
  }

  // 0203:1A7C; the handlers of classes 0..7 are DS:1569's
  next(): Token {
    this.mode &= ~Mode.tookDot;
    const token = blank();
    token.position = this.at;
    let c = this.byte(this.at++);
    let cls = this.class(c);
    while (cls === 5) {
      token.position++;
      c = this.byte(this.at++);
      cls = this.class(c);
    }
    if (cls <= 1) return this.name(token, c); // 1BA6
    if (cls === 2) return this.number(token); // 1B19
    if (cls === 3) {
      // 1B0F
      const next = this.byte(this.at);
      if (next >= 0x30 && next <= 0x39) return this.number(token);
      return this.other(token, c);
    }
    if (cls === 4) {
      // 1B2D
      this.at--;
      token.id = 7;
      return token;
    }
    if (cls === 6) {
      // 0203:1B4A, 0203:1B56: '_' gives way, with all that follows it, to the next line, and the scan goes on
      if (c === 0x5f && this.more) {
        this.splice(this.at - 1);
        return this.next();
      }
      return this.other(token, c);
    }
    if (cls === 7) {
      // 1B8C: '?' is PRINT
      return { ...findKeyword(this.t, "PRINT", false)!, position: token.position };
    }

    token.id = cls - 8;
    const op = this.t.code[0x2503 + token.id]!;
    if (!(op & 0x80)) {
      token.op = op;
      return token;
    }
    if (c === 0x26) return this.number(token); // &
    if (c === 0x22) {
      const start = this.at;
      let b = this.byte(this.at++);
      while (b !== 0x22 && b !== 0) b = this.byte(this.at++);
      if (b === 0) this.at--;
      const length = b === 0 ? this.at - start : this.at - start - 1;
      token.kind = Kind.Constant;
      token.id = 0;
      token.flags = 5;
      token.constant = { type: 8, words: [length] };
    }
    return token;
  }

  // 0203:7BCD: the next line is read into the line buffer at `at`; past the file's end nothing is added
  private splice(at: number): void {
    this.line = this.line.slice(0, at) + (this.more!() ?? "");
    this.at = at;
    this.symbols.fill(this.line, at);
  }

  // 0203:1B43
  private other(token: Token, c: number): Token {
    token.kind = Kind.Other;
    token.id = c;
    return token;
  }

  private number(token: Token): Token {
    const { type, words, end } = this.stubs.number(this.line, this.at - 1);
    this.at = end;
    token.end = end;
    token.kind = Kind.Constant;
    // +6: 1 INTEGER, 2 LONG, 3 SINGLE, 4 DOUBLE
    token.flags = [1, 1, 1, 2, 2, 2, 3, 4][type]!;
    token.constant = { type, words };
    return token;
  }

  // 0203:1BA6
  private name(token: Token, first: number): Token {
    const start = this.at - 1;
    let text = String.fromCharCode(first & 0xdf);
    let c: number;
    let cls: number;
    for (;;) {
      c = this.byte(this.at++);
      cls = this.class(c);
      if (cls < 3 || (cls === 3 && (this.mode & (Mode.takeDot | Mode.tookDot) || text.startsWith("FN")))) {
        if (text.length >= 40) throw new NotTranscribed("name longer than 40 characters");
        text += cls === 2 ? String.fromCharCode(c) : String.fromCharCode(c & 0xdf);
        continue;
      }
      // 0203:1BF7: "GO TO" is not transcribed
      if (text === "GO" && c === 0x20 && /^ *(TO|SUB)/i.test(this.line.slice(this.at)))
        throw new NotTranscribed("GO TO");
      break;
    }
    // 0203:1C1C: FN names are never keywords
    const fn = text.startsWith("FN");
    if (fn && text.length === 2) throw new NotTranscribed("FN followed by a space");
    this.at--;
    const end = this.at;
    // a type character is classes 8..12 (% & ! # $)
    let suffix = cls - 8;
    if (suffix >= 0 && suffix < 5) suffix += 1;
    else suffix = 0;
    if (!fn && text.length > 1 && cls !== 3) {
      const keyword = findKeyword(this.t, text, suffix === 5);
      if (keyword) {
        if (suffix === 5) this.at++;
        return { ...keyword, position: token.position };
      }
    }
    if (suffix) this.at++;
    token.kind = Kind.Name;
    token.fn = fn;
    // the name is stored as typed, without its type character; id is its offset in the name table
    token.id = this.symbols.intern(this.line.slice(start, end));
    token.flags = suffix;
    token.dot = cls === 3;
    token.dotted = !!(this.mode & Mode.tookDot) && this.line.slice(start, end).includes(".");
    // 0203:1CFF: a name that is not a record variable takes the '.' with it
    if (cls === 3 && !(this.mode & Mode.noDot) && !(this.symbols.nameFlags(token.id) & 8)) {
      this.mode |= Mode.tookDot | Mode.lineHasDot;
      this.at = start + 1;
      const merged = this.name(token, first);
      merged.dotted = true;
      return merged;
    }
    return token;
  }
}
