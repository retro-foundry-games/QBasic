// The loader's line reader. Offsets are in segment 0203.

/** DS:2094 */
const TAB_SIZE = 8;

// 0203:7B2D. CR is dropped; tabs become blanks except while an odd number of '"' has been seen on the line;
// Ctrl-Z ends the file at the start of a line. A line has no length limit: the buffer grows (0203:7BCD).
// These are the file's lines; the tokenizer takes the next one itself where a '_' continues a line.
export function readLines(source: string): string[] {
  const lines: string[] = [];
  let at = 0;
  while (at < source.length) {
    let line = "";
    let quoted = false;
    while (at < source.length) {
      const c = source[at++]!;
      if (c === '"') quoted = !quoted;
      if (c === "\x1a" && line === "") return lines;
      if (c === "\r") continue;
      if (c === "\n") break;
      if (c === "\t" && !quoted) line += " ".repeat(TAB_SIZE - (line.length % TAB_SIZE));
      else line += c;
    }
    lines.push(line);
  }
  return lines;
}
