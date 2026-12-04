// The loader's line reader. Offsets are in segment 0203.

/** DS:2094 */
const TAB_SIZE = 8;

// 0203:7B2D, 0203:7BCD. CR is dropped; tabs become blanks except while an odd number of '"' has been seen on the
// line; Ctrl-Z ends the file at the start of a line. A line has no length limit: the buffer grows.
function physicalLines(source: string): string[] {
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

// Where the tokenizer would meet a '_': outside strings, comments and DATA. A '_' ends a name or keyword.
// Not transcribed: stands for the test the tokenizer makes (0203:1B43).
function continuation(line: string): number {
  const token = /"[^"]*"?|'|(?<![A-Za-z0-9.])(REM|DATA)(?![A-Za-z0-9.$%&!#])|_/gi;
  for (let m = token.exec(line); m; m = token.exec(line)) {
    if (m[0] === "_") return m.index;
    if (m[0] === "'" || m[1]?.toUpperCase() === "REM") break;
    if (m[1]) {
      // DATA runs to a ':' outside quotes
      const end = /^(?:"[^"]*"?|[^":])*/.exec(line.slice(token.lastIndex))![0].length;
      token.lastIndex += end;
    }
  }
  return -1;
}

/**
 * The lines the parser sees. 0203:1B56: while loading, a '_' is replaced, with all that follows it, by the next
 * line. The tokenizer does this as it reaches the '_'; here it is done before parsing, so a name the original had
 * already seen when a '_' inside a line cut it short is not entered in the name table.
 */
export function readLines(source: string): string[] {
  const physical = physicalLines(source);
  const lines: string[] = [];
  for (let i = 0; i < physical.length; i++) {
    let line = physical[i]!;
    for (let at = continuation(line); at >= 0 && i + 1 < physical.length; at = continuation(line))
      line = line.slice(0, at) + physical[++i]!;
    lines.push(line);
  }
  return lines;
}
