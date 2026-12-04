import type { Stubs } from "../src/core/parser/parser.ts";

// Stands in for 2258:0100.
export const stubs: Stubs = {
  number(line, at) {
    const rest = line.slice(at);
    const hex = /^&h([0-9a-f]+)/i.exec(rest);
    if (hex) return { type: 2, words: [parseInt(hex[1]!, 16)], end: at + hex[0].length };
    const [text, digits, mark] = /^(\d+(?:\.\d+)?)(#?)/.exec(rest)!;
    const value = Number(digits);
    const end = at + text.length;
    const view = new DataView(new ArrayBuffer(8));
    const words = (n: number): number[] => Array.from({ length: n }, (_, i) => view.getUint16(2 * i, true));
    if (mark === "#") {
      view.setFloat64(0, value, true);
      return { type: 7, words: words(4), end };
    }
    if (digits!.includes(".")) {
      view.setFloat32(0, value, true);
      return { type: 6, words: words(2), end };
    }
    view.setUint32(0, value, true);
    return value <= 32767 ? { type: 0, words: words(1), end } : { type: 3, words: words(2), end };
  },
};

