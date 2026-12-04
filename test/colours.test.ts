import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { findTopic, openHelp } from "../src/core/help/file.ts";
import { createViewer, render } from "../src/core/viewer.ts";

// written by tools/capture_help.py
const CAPTURE = "build/help_screen.bin";
const skip = !existsSync(CAPTURE) || !existsSync("QBASIC.HLP");

test("the Survival Guide's text area matches the original screen", { skip }, () => {
  const help = openHelp(readFileSync("QBASIC.HLP"));
  const viewer = createViewer(help, findTopic(help, "-9995")!);
  viewer.selected = -1;
  const mine = render(viewer);
  const real = readFileSync(CAPTURE);
  // original: text starts at row 2, column 1; 19 rows, 77 columns left of the scroll bar
  for (let y = 0; y < 19; y++) {
    for (let x = 0; x < 77; x++) {
      const a = (y * 80 + x) * 2;
      const b = ((y + 2) * 80 + x + 1) * 2;
      assert.deepEqual([mine[a] || 32, mine[a + 1]], [real[b] || 32, real[b + 1]], `row ${y} column ${x}`);
    }
  }
});
