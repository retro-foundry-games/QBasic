// Prints what the TypeScript decodes, one JSON object per topic, for verify_help.py.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { openHelp, readTopic } from "../src/core/help/file.ts";
import { parseTopic } from "../src/core/help/topic.ts";

const help = openHelp(readFileSync("QBASIC.HLP"));
for (let n = 0; n < help.topicCount; n++) {
  const data = readTopic(help, n);
  const lines = parseTopic(data, help.control).lines;
  console.log(JSON.stringify({
    sha: createHash("sha256").update(data).digest("hex"),
    lines: lines.map((l) => ({
      text: Buffer.from(l.text).toString("hex"),
      runs: l.runs.map((r) => [r.style, r.length]),
      links: l.links.map((k) => [k.start, k.end, k.target]),
    })),
  }));
}
