import assert from "node:assert/strict";
import { test } from "node:test";
import { createScreen } from "../src/core/screen.ts";

test("a new screen is 80x25 blanks", () => {
  const cells = createScreen();
  assert.equal(cells.length, 4000);
  assert.deepEqual([...cells.subarray(0, 4)], [0x20, 0x07, 0x20, 0x07]);
});
