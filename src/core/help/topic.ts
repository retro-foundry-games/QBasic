// Decompressed topic: lines of [u8 textLength+1][text][u16 attrLength+2][(style, length) runs][0xff links].

export interface Run {
  length: number;
  style: number;
}

export interface Link {
  /** 1-based, inclusive. */
  start: number;
  end: number;
  target: string | number;
}

export interface Line {
  text: Uint8Array;
  runs: Run[];
  links: Link[];
}

export interface Topic {
  /** Lines beginning with the control character, without it. */
  commands: string[];
  lines: Line[];
}

// 3ae3:1620 (line walk), 3ae3:10aa (runs), 3ae3:121d (links)
export function parseTopic(data: Uint8Array, control: number): Topic {
  const topic: Topic = { commands: [], lines: [] };
  let at = 0;
  while (at < data.length && data[at] !== 0) {
    const text = data.subarray(at + 1, at + data[at]!);
    at += data[at]!;
    const end = at + (data[at]! | (data[at + 1]! << 8));
    if (end <= at + 1 || end > data.length) throw new Error("bad attribute block");
    let p = at + 2;
    at = end;
    if (text[0] === control) {
      topic.commands.push(String.fromCharCode(...text.subarray(1)));
      continue;
    }

    const runs: Run[] = [];
    while (p < end && data[p] !== 0xff) {
      runs.push({ style: data[p]!, length: data[p + 1]! });
      p += 2;
    }

    const links: Link[] = [];
    p++;
    while (p < end) {
      const start = data[p]!;
      const stop = data[p + 1]!;
      p += 2;
      if (data[p] === 0) {
        links.push({ start, end: stop, target: data[p + 1]! | (data[p + 2]! << 8) });
        p += 3;
      } else {
        const zero = data.indexOf(0, p);
        links.push({ start, end: stop, target: String.fromCharCode(...data.subarray(p, zero)) });
        p = zero + 1;
      }
    }
    topic.lines.push({ text, runs, links });
  }
  return topic;
}
