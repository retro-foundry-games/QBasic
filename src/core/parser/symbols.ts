// Name table and module-level variable table, with the original's byte layout. Offsets are in segment 0203.
import { u16 } from "./data.ts";

const put = (d: Uint8Array, at: number, value: number): void => {
  d[at] = value & 0xff;
  d[at + 1] = (value >> 8) & 0xff;
};

/** Bytes per value, by type: 1 INTEGER, 2 LONG, 3 SINGLE, 4 DOUBLE, 5 STRING. */
const SIZES = [0, 2, 4, 4, 8, 4];

// 0203:46EE with no DEFtype statement in force
const DEFAULT_TYPE = 3;

export class SymbolTables {
  // 32 hash heads from 0, the free pointer at 52h
  readonly names = new Uint8Array(0x10000);
  // 16 chain heads from 0, entries from 24h
  readonly variables = new Uint8Array(0x10000);
  variablesUsed = 36;
  /** DS:15A0, PRINT's flag. Not a table, but it lives from line to line; nonzero when the first line is typed. */
  printed = true;
  /** The code buffer's bytes, which keep what earlier lines left in them. */
  readonly code = new Uint8Array(0x10000);
  /** Names marked as record variables (flag 8), in order; a refused line takes its marks back. */
  readonly recordMarks: number[] = [];

  unmarkRecords(from: number): void {
    for (const at of this.recordMarks.splice(from)) this.names[at + 2]! &= ~8;
  }

  /** Between a SUB or FUNCTION line and its END while a file loads. */
  inProcedure = false;
  /** The line buffer, likewise. */
  readonly source = new Uint8Array(0x10000);
  /** DS:14AE, 09FC's flag; lives from line to line. */
  branched = false;
  /** DS:7219: default type of each initial letter, set by 0203:2309. */
  readonly defaults = new Array<number>(26).fill(DEFAULT_TYPE);

  // 0203:2309: bit 31 of the mask is 'A'
  setDefaultType(mask: number, type: number): void {
    for (let i = 0; i < 26; i++) if (mask & (0x80000000 >>> i)) this.defaults[i] = type;
  }

  /** `firstName` is where the original's free pointer stands before the first line is typed. */
  constructor(firstName = 0x56) {
    put(this.names, 0x52, firstName);
  }

  /** Procedure ids as p-code holds them, to name offsets. */
  readonly procedures = new Map<number, number>();

  // Not transcribed (0203:6181, 0203:6348): ids as captured, 00F8h and then 2Ch apart in order of first mention
  procedure(name: number): number {
    for (const [id, n] of this.procedures) if (n === name) return id;
    const id = 0xf8 + 0x2c * this.procedures.size;
    this.procedures.set(id, name);
    return id;
  }

  /** Put a line, from `at` on, into the line buffer. */
  fill(line: string, at = 0): void {
    for (let i = at; i < line.length; i++) this.source[i] = line.charCodeAt(i) & 0xff;
    this.source[line.length] = 0;
  }

  nameFlags(at: number): number {
    return this.names[at + 2]!;
  }

  // 0203:578E
  setNameFlag(at: number, flag: number): void {
    if (flag & 8 && !(this.names[at + 2]! & 8)) this.recordMarks.push(at);
    this.names[at + 2]! |= flag;
  }

  nameAt(at: number): string {
    return String.fromCharCode(...this.names.subarray(at + 4, at + 4 + this.names[at + 3]!));
  }

  get namesUsed(): number {
    return u16(this.names, 0x52);
  }

  // 0203:5537: entries are [u16 next][u8 flags][u8 length][name]; 32 chains from 0, compared ignoring case
  intern(name: string): number {
    const bytes = Array.from(name, (c) => c.charCodeAt(0) & 0xff);
    let hash = bytes[0]!;
    if (bytes.length > 2) hash ^= bytes[1]!;
    if (bytes.length > 1) hash ^= bytes[bytes.length - 1]!;
    return this.lookup(bytes, 2 * (hash & 0x1f), 0xdf, 0);
  }

  // 0203:5515: line numbers, keyed by their two bytes; 8 chains from 40h, flag 2
  internNumber(value: number): number {
    const bytes = [value & 0xff, (value >> 8) & 0xff];
    return this.lookup(bytes, 0x40 + 2 * (((bytes[0]! ^ bytes[1]!) >> 1) & 7), 0xff, 2);
  }

  // 0203:5546, shared by both
  private lookup(bytes: number[], head: number, fold: number, flags: number): number {
    const d = this.names;
    const length = bytes.length;
    let link = head;
    for (let at = u16(d, link); at !== 0; at = u16(d, link)) {
      link = at;
      if (d[at + 3] === length && bytes.every((b, i) => (b & fold) === (d[at + 4 + i]! & fold))) return at;
    }
    const at = u16(d, 0x52);
    if (at + length + 4 > 0x7fff) throw new RangeError("name table full");
    put(d, at, 0);
    d[at + 2] = flags;
    d[at + 3] = length;
    d.set(bytes, at + 4);
    put(d, link, at);
    put(d, 0x52, at + length + 4);
    return at;
  }

  // 0203:4F61 finds, 0203:4219 creates; entries are [u16 name][u16 link][u16 flags|type][value], and the
  // number is the offset of the value
  variable(name: number, suffix: number): number {
    const type = suffix || DEFAULT_TYPE;
    const d = this.variables;
    const head = name & 0x1e;
    let last = 0;
    for (let at = u16(d, head); at !== 0; at = u16(d, at - 4) & ~1) {
      if (u16(d, at - 6) === name && (d[at - 2]! & 7) === type) {
        // 0203:4C60: any reference with a suffix marks the variable
        if (suffix) d[at - 1]! |= 0x02;
        return at;
      }
      last = at;
    }
    const size = (SIZES[type]! + 1) & ~1;
    const at = this.variablesUsed + 6;
    this.variablesUsed = at + size;
    d.fill(0, at - 6, at + size);
    put(d, at - 6, name);
    // 1000h, and 0200h when the type came from a suffix
    put(d, at - 2, 0x1000 | (suffix ? 0x0200 : 0) | type);
    // 0203:5789: the name is in use as a variable
    this.names[name + 2]! |= 0x80;
    // appended at the tail of its chain
    if (last === 0) put(d, head, at);
    else put(d, last - 4, u16(d, last - 4) | at);
    return at;
  }
}
