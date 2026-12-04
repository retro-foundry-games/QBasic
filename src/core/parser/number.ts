// Numeric constants. Stands in for 2258:0100.
//
// Not transcribed: written from the p-code the original produced. The type is DS:154A's index:
// 0 INTEGER, 1 &O, 2 &H, 3 LONG, 4 &O long, 5 &H long, 6 SINGLE, 7 DOUBLE.
import { NotTranscribed, type Stubs } from "./lexer.ts";

const floatWords = (value: number, size: 4 | 8): number[] => {
  const view = new DataView(new ArrayBuffer(8));
  if (size === 4) view.setFloat32(0, value, true);
  else view.setFloat64(0, value, true);
  return Array.from({ length: size / 2 }, (_, i) => view.getUint16(2 * i, true));
};

// Not transcribed (2258:0100).
export const scanNumber: Stubs["number"] = (line, at) => {
  const rest = line.slice(at);
  const radix = /^&(?:h([0-9a-f]+)|o?([0-7]+))([%&]?)/i.exec(rest);
  if (radix) {
    const hex = radix[1] !== undefined;
    const value = parseInt(hex ? radix[1]! : radix[2]!, hex ? 16 : 8);
    if (value > 0xffffffff) throw new NotTranscribed("overflow in a constant");
    const long = radix[3] === "&" || value > 0xffff;
    const type = long ? (hex ? 5 : 4) : hex ? 2 : 1;
    const words = long ? [value & 0xffff, (value / 0x10000) & 0xffff] : [value];
    return { type, words, end: at + radix[0].length };
  }
  const m = /^(\d*)(\.\d*)?([ed][+-]?\d*)?([%&!#]?)/i.exec(rest);
  if (!m || !(m[1] || m[2])) throw new NotTranscribed("number form");
  const [text, whole, fraction, exponent, mark] = m as unknown as [string, string, string?, string?, string?];
  const end = at + text.length;
  const value = Number(`${whole || "0"}${fraction ?? ""}${(exponent ?? "").replace(/d/i, "e").replace(/e[+-]?$/i, "")}`);
  if (!Number.isFinite(value)) throw new NotTranscribed("overflow in a constant");
  const digits = whole.replace(/^0+/, "").length + (fraction ?? ".").length - 1;
  const real = fraction !== undefined || exponent !== undefined;
  const single = (): ReturnType<Stubs["number"]> => ({ type: 6, words: floatWords(value, 4), end });
  const double = (): ReturnType<Stubs["number"]> => ({ type: 7, words: floatWords(value, 8), end });
  if (mark === "#" || /^d/i.test(exponent ?? "")) return double();
  if (mark === "!") return single();
  if (mark === "%" || (!mark && !real && value <= 32767)) {
    if (value > 32767 || real) throw new NotTranscribed("overflow in a constant");
    return { type: 0, words: [value], end };
  }
  if (mark === "&" || (!real && value <= 2147483647)) {
    if (value > 2147483647 || real) throw new NotTranscribed("overflow in a constant");
    return { type: 3, words: [value & 0xffff, (value / 0x10000) & 0xffff], end };
  }
  return digits > 7 ? double() : single();
};
