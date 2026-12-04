// Value types, conversions and number formatting.
//
// Not transcribed: the original's conversion and formatting routines (segment 2258) were not read. Written
// from the output the original produced for test/programs/numbers*.bas and the help examples.
import { NotTranscribed } from "../parser/lexer.ts";

export const T = { int: 1, long: 2, single: 3, double: 4, string: 5 } as const;

export interface Value {
  t: number;
  v: number | string;
}

/** Run-time error codes and messages, from the help topic "Run-Time Error Codes". */
const MESSAGES: Record<number, string> = {
  1: "NEXT without FOR", 2: "Syntax error", 3: "RETURN without GOSUB", 4: "Out of DATA",
  5: "Illegal function call", 6: "Overflow", 7: "Out of memory", 8: "Label not defined",
  9: "Subscript out of range", 10: "Duplicate definition", 11: "Division by zero", 12: "Illegal in direct mode",
  13: "Type mismatch", 14: "Out of string space", 16: "String formula too complex", 17: "Cannot continue",
  18: "Function not defined", 19: "No RESUME", 20: "RESUME without error", 24: "Device timeout",
  25: "Device fault", 26: "FOR without NEXT", 27: "Out of paper", 29: "WHILE without WEND",
  30: "WEND without WHILE", 33: "Duplicate label", 35: "Subprogram not defined", 37: "Argument-count mismatch",
  38: "Array not defined", 39: "CASE ELSE expected", 40: "Variable required", 50: "FIELD overflow",
  51: "Internal error", 52: "Bad file name or number", 53: "File not found", 54: "Bad file mode",
  55: "File already open", 56: "FIELD statement active", 57: "Device I/O error", 58: "File already exists",
  59: "Bad record length", 61: "Disk full", 62: "Input past end of file", 63: "Bad record number",
  64: "Bad file name", 67: "Too many files", 68: "Device unavailable", 69: "Communication-buffer overflow",
  70: "Permission denied", 71: "Disk not ready", 72: "Disk-media error", 73: "Feature unavailable",
  74: "Rename across disks", 75: "Path/File access error", 76: "Path not found",
};

/** A BASIC run-time error. */
export class BasicError extends Error {
  readonly code: number;

  // Not transcribed
  constructor(code: number) {
    super(MESSAGES[code] ?? "Unprintable error");
    this.code = code;
  }
}

/** An error found before the program runs. */
export class CompileError extends Error {
  /** Source line, from 0. */
  readonly line: number;

  // Not transcribed
  constructor(message: string, line: number) {
    super(message);
    this.line = line;
  }
}

// Not transcribed
export const compileFail = (message: string, line: number): never => {
  throw new CompileError(message, line);
};

// Not transcribed
export const fail = (message: string): never => {
  const code = Number(Object.keys(MESSAGES).find((k) => MESSAGES[Number(k)] === message));
  if (!code) throw new Error(`no error code for ${message}`);
  throw new BasicError(code);
};

// Not transcribed: round half to even
export function roundEven(x: number): number {
  const floor = Math.floor(x);
  const rest = x - floor;
  if (rest > 0.5 || (rest === 0.5 && floor % 2 !== 0)) return floor + 1;
  return floor;
}

// Not transcribed
export function convert(value: Value, t: number): Value {
  if ((value.t === T.string) !== (t === T.string)) fail("Type mismatch");
  if (t === T.string) return value;
  let v = value.v as number;
  if (t === T.int || t === T.long) {
    v = roundEven(v) + 0;
    const limit = t === T.int ? 32768 : 2147483648;
    if (!(v >= -limit && v < limit)) fail("Overflow");
  } else if (t === T.single) v = Math.fround(v);
  if (!Number.isFinite(v)) fail("Overflow");
  return { t, v };
}

// Not transcribed
export const num = (value: Value): number => {
  if (value.t === T.string) fail("Type mismatch");
  return value.v as number;
};

// Not transcribed
export const str = (value: Value): string => {
  if (value.t !== T.string) fail("Type mismatch");
  return value.v as string;
};

// Not transcribed: digits of a number without sign padding
export function format(value: Value): string {
  if (value.t === T.int || value.t === T.long) return String(value.v);
  // printing a SINGLE rounds it first
  const v = value.t === T.single ? Math.fround(value.v as number) : (value.v as number);
  const precision = value.t === T.single ? 7 : 16;
  if (v === 0) return "0";
  let [mantissa, power] = Math.abs(v).toExponential(precision - 1).split("e") as [string, string];
  // an exact half goes down for a DOUBLE and up for a SINGLE (test/programs/ties.bas)
  const [exact, exactPower] = Math.abs(v).toExponential(80).split("e") as [string, string];
  if (precision === 16 && /^50*$/.test(exact.replace(".", "").slice(16))) {
    mantissa = exact.slice(0, 17);
    power = exactPower;
  }
  const digits = mantissa.replace(".", "").replace(/0+$/, "");
  const exponent = Number(power);
  const sign = v < 0 ? "-" : "";
  const places = digits.length - exponent - 1;
  if (exponent >= precision || places > precision) {
    const head = digits.length > 1 ? `${digits[0]}.${digits.slice(1)}` : digits;
    const e = String(Math.abs(exponent)).padStart(2, "0");
    return `${sign}${head}${value.t === T.single ? "E" : "D"}${exponent < 0 ? "-" : "+"}${e}`;
  }
  if (exponent < 0) return `${sign}.${"0".repeat(-exponent - 1)}${digits}`;
  const whole = digits.slice(0, exponent + 1).padEnd(exponent + 1, "0");
  const fraction = digits.slice(exponent + 1);
  return sign + whole + (fraction ? `.${fraction}` : "");
}

// Not transcribed: VAL
export function parseValue(text: string): Value {
  const s = text.replace(/[ \t\n]/g, "");
  const radix = /^&(h[0-9a-f]*|o?[0-7]*)/i.exec(s);
  if (radix) {
    const body = radix[1]!;
    let v = /^h/i.test(body) ? parseInt(body.slice(1) || "0", 16) : parseInt(body.replace(/^o/i, "") || "0", 8);
    if (v > 0xffff) v = v | 0;
    else if (v > 0x7fff) v -= 0x10000;
    return { t: T.double, v };
  }
  const m = /^[+-]?(\d+(\.\d*)?|\.\d+)([ed][+-]?\d+)?/i.exec(s);
  return { t: T.double, v: m ? Number(m[0].replace(/d/i, "e")) : 0 };
}

// Not transcribed: the byte images of MKI$ and its relatives
export function toBytes(value: Value): string {
  const view = new DataView(new ArrayBuffer(8));
  const v = value.v as number;
  const size = value.t === T.int ? 2 : value.t === T.double ? 8 : 4;
  if (value.t === T.int) view.setInt16(0, v, true);
  else if (value.t === T.long) view.setInt32(0, v, true);
  else if (value.t === T.single) view.setFloat32(0, v, true);
  else view.setFloat64(0, v, true);
  return String.fromCharCode(...new Uint8Array(view.buffer, 0, size));
}

// Not transcribed
export function fromBytes(bytes: string, t: number): Value {
  const size = t === T.int ? 2 : t === T.double ? 8 : 4;
  if (bytes.length < size) fail("Illegal function call");
  const view = new DataView(new ArrayBuffer(8));
  for (let i = 0; i < size; i++) view.setUint8(i, bytes.charCodeAt(i));
  const v =
    t === T.int
      ? view.getInt16(0, true)
      : t === T.long
        ? view.getInt32(0, true)
        : t === T.single
          ? view.getFloat32(0, true)
          : view.getFloat64(0, true);
  return { t, v };
}

// Not transcribed: Microsoft Binary Format (exponent in the top byte, biased 129; sign below it)
export function toMbf(v: number, size: 4 | 8): string {
  const out = new Array<number>(size).fill(0);
  if (v !== 0) {
    const view = new DataView(new ArrayBuffer(8));
    view.setFloat64(0, v);
    const bits = view.getBigUint64(0);
    const sign = Number(bits >> 63n);
    let exponent = Number((bits >> 52n) & 0x7ffn) - 1023;
    const keep = BigInt(size === 4 ? 23 : 55);
    let mantissa = bits & 0xfffffffffffffn;
    if (keep >= 52n) mantissa <<= keep - 52n;
    else {
      mantissa = (mantissa + (1n << (51n - keep))) >> (52n - keep);
      if (mantissa >> keep) {
        mantissa = 0n;
        exponent++;
      }
    }
    if (exponent + 129 > 255) fail("Overflow");
    if (exponent + 129 > 0) {
      for (let i = 0; i < size - 1; i++) out[i] = Number((mantissa >> BigInt(8 * i)) & 0xffn);
      out[size - 2] = (out[size - 2]! & 0x7f) | (sign << 7);
      out[size - 1] = exponent + 129;
    }
  }
  return String.fromCharCode(...out);
}

// Not transcribed
export function fromMbf(bytes: string, size: 4 | 8): number {
  if (bytes.length < size) fail("Illegal function call");
  const b = Array.from({ length: size }, (_, i) => bytes.charCodeAt(i));
  if (b[size - 1] === 0) return 0;
  let mantissa = 1;
  let scale = 0.5;
  for (let i = size - 2; i >= 0; i--) {
    const byte = i === size - 2 ? b[i]! & 0x7f : b[i]!;
    const bits = i === size - 2 ? 7 : 8;
    for (let k = bits - 1; k >= 0; k--) {
      if (byte & (1 << k)) mantissa += scale;
      scale /= 2;
    }
  }
  return (b[size - 2]! & 0x80 ? -1 : 1) * mantissa * 2 ** (b[size - 1]! - 129);
}

// Not transcribed
export const unsupported = (what: string): never => {
  throw new NotTranscribed(what);
};
