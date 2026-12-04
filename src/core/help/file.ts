// QuickHelp database (QBASIC.HLP). Addresses are image offsets in segment 3ae3 of the unpacked EXE.

const SECTION_COUNT = 9;

export interface HelpFile {
  data: Uint8Array;
  control: number;
  topicCount: number;
  contextCount: number;
  width: number;
  caseSensitive: boolean;
  /** Offsets of: topic index, context strings, context map, keywords, Huffman tree, ... */
  sections: number[];
  keywords: Uint8Array[];
}

const u16 = (d: Uint8Array, o: number): number => d[o]! | (d[o + 1]! << 8);
const u32 = (d: Uint8Array, o: number): number => (u16(d, o) | (u16(d, o + 2) << 16)) >>> 0;

// 3ae3:00f6
export function openHelp(data: Uint8Array): HelpFile {
  if (u16(data, 0) !== 0x4e4c || u16(data, 2) > 2) throw new Error("not a QuickHelp database");
  const sections = Array.from({ length: SECTION_COUNT }, (_, i) => u32(data, 0x22 + 4 * i));
  return {
    data,
    control: data[6]!,
    topicCount: u16(data, 8),
    contextCount: u16(data, 10),
    width: u16(data, 12),
    caseSensitive: (u16(data, 4) & 1) !== 0,
    sections,
    keywords: indexKeywords(data.subarray(sections[3], sections[4])),
  };
}

// 3ae3:15fd
function indexKeywords(table: Uint8Array): Uint8Array[] {
  const out: Uint8Array[] = [];
  for (let at = 0; at < table.length; at += 1 + table[at]!) {
    out.push(table.subarray(at + 1, at + 1 + table[at]!));
  }
  return out;
}

// 3ae3:13f6, with the Huffman walk of 3ae3:149c
export function decompress(help: HelpFile, source: Uint8Array): Uint8Array {
  const tree = help.data.subarray(help.sections[4], help.sections[5] || help.sections[8]);
  const out = new Uint8Array(u16(source, 0));
  let next = 2;
  let mask = 1;
  let bits = 0;
  const symbol = (): number => {
    let node = 0;
    for (;;) {
      const word = u16(tree, node);
      if (word & 0x8000) return word & 0xff;
      mask = ((mask >> 1) | (mask << 7)) & 0xff;
      if (mask === 0x80) {
        if (next >= source.length) throw new Error("compressed data ran out");
        bits = source[next++]!;
      }
      node = bits & mask ? node + 2 : word;
    }
  };

  let at = 0;
  const put = (byte: number): void => {
    if (at >= out.length) throw new Error("topic overflows its stated length");
    out[at++] = byte;
  };
  while (at < out.length) {
    const code = symbol();
    if (code < 0x10 || code > 0x1a) {
      put(code);
      continue;
    }
    const operand = symbol();
    if (code <= 0x17) {
      const word = help.keywords[((code & 3) << 8) | operand];
      if (!word) throw new Error("keyword out of range");
      word.forEach(put);
      if (code >= 0x14) put(0x20);
    } else if (code === 0x18) {
      for (let n = 0; n < operand; n++) put(0x20);
    } else if (code === 0x19) {
      for (let n = symbol(); n > 0; n--) put(operand);
    } else {
      put(operand);
    }
  }
  return out;
}

// 3ae3:0bde
export function readTopic(help: HelpFile, topic: number): Uint8Array {
  if (topic < 0 || topic >= help.topicCount) throw new RangeError(`no topic ${topic}`);
  const entry = help.sections[0]! + 4 * topic;
  return decompress(help, help.data.subarray(u32(help.data, entry), u32(help.data, entry + 4)));
}

export function contextNames(help: HelpFile): string[] {
  const raw = help.data.subarray(help.sections[1], help.sections[2]);
  return String.fromCharCode(...raw).split("\0").slice(0, help.contextCount);
}

// 3ae3:0389 (name to context) and 3ae3:0d0b (context to topic)
export function findTopic(help: HelpFile, name: string): number | undefined {
  const fold = (s: string): string => (help.caseSensitive ? s : s.replace(/[A-Z]/g, (c) => c.toLowerCase()));
  const index = contextNames(help).findIndex((n) => fold(n) === fold(name));
  return index < 0 ? undefined : u16(help.data, help.sections[2]! + 2 * index);
}
