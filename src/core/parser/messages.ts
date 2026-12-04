// The error messages, which segment 0 holds compressed.
import { u16, type Tables } from "./data.ts";

// 0000:1A79 and 0000:1AA7: a count, then a bit stream walked through the tree at 0000:0000
export function message(t: Tables, code: number): string {
  const d = t.messages;
  // codes without a message get the one at 0187h
  let at = u16(d, 0x00ef + 2 * (code - 1)) || u16(d, 0x0187);
  let left = (d[at++]! << 24) >> 24;
  let text = "";
  let node = 0;
  for (let bit = 0; left > 0; bit++) {
    if (d[at + (bit >> 3)]! & (0x80 >> (bit & 7))) node++;
    const entry = d[node]!;
    if (entry & 0x80) {
      text += String.fromCharCode(d[0x009f + (entry & 0x7f)]!);
      left--;
      node = 0;
    } else node = 2 * entry;
  }
  return text;
}

// 0203:3C5B: a token's text: a character from cs:24EA, or a keyword from the table at cs:2C7E
export function tokenText(t: Tables, id: number): string {
  const d = t.code;
  if (id < 0x19) return String.fromCharCode(d[0x24ea + id]!);
  let next = 0x19;
  for (let letter = 0; letter < 26; letter++) {
    let at = u16(d, 0x2c7e + 2 * letter);
    if (!at) continue;
    at += 2;
    while (d[at] !== 0) {
      let byte = d[at++]!;
      let extra = byte & 15;
      let length = byte >> 4;
      if (byte === 0xff) {
        extra = d[at]!;
        length = d[at + 1]!;
        at += 2;
      }
      if (next === id) {
        const rest = String.fromCharCode(...d.subarray(at, at + length));
        const dollar = extra && d[at + length]! & 4 ? "$" : "";
        return String.fromCharCode(0x41 + letter) + rest + dollar;
      }
      next++;
      at += length + extra;
    }
  }
  return "";
}
