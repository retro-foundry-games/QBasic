import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { findTopic, openHelp, readTopic } from "../src/core/help/file.ts";
import { parseTopic } from "../src/core/help/topic.ts";
import { createViewer, links, press, resolve } from "../src/core/viewer.ts";

const skip = !existsSync("QBASIC.HLP");

test("every topic decodes and every link resolves", { skip }, () => {
  const help = openHelp(readFileSync("QBASIC.HLP"));
  const unresolved: string[] = [];
  for (let n = 0; n < help.topicCount; n++) {
    const topic = parseTopic(readTopic(help, n), help.control);
    for (const line of topic.lines) {
      assert.ok(line.runs.reduce((sum, r) => sum + r.length, 0) <= line.text.length);
    }
    for (const { link } of links(topic)) {
      if (typeof link.target === "string" && link.target.startsWith("!")) continue;
      const to = resolve(help, link.target);
      if (to === undefined || to >= help.topicCount) unresolved.push(`${n}: ${link.target}`);
    }
  }
  assert.deepEqual(unresolved, []);
});

test("following a link and going back", { skip }, () => {
  const help = openHelp(readFileSync("QBASIC.HLP"));
  const viewer = createViewer(help, findTopic(help, "-9995")!);
  const first = viewer.number;
  press(viewer, "next");
  press(viewer, "next");
  press(viewer, "next");
  press(viewer, "enter");
  assert.notEqual(viewer.number, first);
  press(viewer, "back");
  assert.equal(viewer.number, first);
});
