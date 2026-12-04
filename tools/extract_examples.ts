// Copies the example at the bottom of each help topic to test/examples/NNN-name.bas (bytes as stored).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { openHelp, readTopic } from "../src/core/help/file.ts";
import { parseTopic } from "../src/core/help/topic.ts";

const help = openHelp(readFileSync("QBASIC.HLP"));
mkdirSync("test/examples", { recursive: true });
const index: { file: string; topic: number; title: string; lines: number }[] = [];
for (let n = 0; n < help.topicCount; n++) {
  const topic = parseTopic(readTopic(help, n), help.control);
  const lines = topic.lines.map((l) => Buffer.from(l.text).toString("latin1").trimEnd());
  const at = lines.findIndex((l) => /^\s*Examples?:?\s*$|^\s*Examples?:/.test(l));
  if (at < 0) continue;
  const rest = lines.slice(at + 1);
  const also = rest.findIndex((l) => /^\s*See Also\b/.test(l));
  const body = also < 0 ? rest : rest.slice(0, also);
  while (body[0] === "") body.shift();
  while (body.at(-1) === "") body.pop();
  if (!body.length) continue;
  const indent = Math.min(...body.filter(Boolean).map((l) => l.length - l.trimStart().length));
  const title = topic.commands.find((c) => c.startsWith("n"))?.slice(1) ?? `topic ${n}`;
  const name = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50);
  const file = `${String(n).padStart(3, "0")}-${name}.bas`;
  writeFileSync(`test/examples/${file}`, Buffer.from(body.map((l) => l.slice(indent)).join("\r\n") + "\r\n", "latin1"));
  index.push({ file, topic: n, title, lines: body.length });
}
writeFileSync("test/examples/index.json", JSON.stringify(index, null, 1));
console.log(`${index.length} examples from ${help.topicCount} topics`);
