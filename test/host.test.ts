import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { defaultHost, type Host } from "../src/core/exec/host.ts";
import { loadTables } from "../src/core/parser/data.ts";
import { runProgram } from "../src/core/run.ts";

const IMAGE = "build/QBASIC.img";
const RUNTIME = "build/parser_tables.json";
const skip = !existsSync(IMAGE) || !existsSync(RUNTIME);

const run = (lines: string[], host: Host = defaultHost()): string =>
  runProgram(loadTables(readFileSync(IMAGE), JSON.parse(readFileSync(RUNTIME, "utf8"))), lines.join("\r\n"), host).output;

test("hardware, devices and the shell are the host's", { skip }, () => {
  const log: string[] = [];
  const host: Host = {
    ...defaultHost(),
    ports: { in: (port) => (port === 0x3da ? 8 : port & 0xff), out: (port, value) => log.push(`out ${port} ${value}`) },
    memory: { peek: (a) => a & 0xff, poke: (a, v) => log.push(`poke ${a} ${v}`) },
    shell: (command) => log.push(`shell ${command}`),
    open: (name) => ({
      write: (text) => log.push(`${name} ${text}`),
      control: (text) => log.push(`ioctl ${text}`),
      status: () => "ready",
    }),
  };
  const got = run(
    ["PRINT INP(97)", "OUT 97, 3", "WAIT &H3DA, 8", "DEF SEG = &H40", "POKE 23, 64: PRINT PEEK(23)", 'SHELL "DIR"',
      'OPEN "COM1:" FOR OUTPUT AS #1', 'PRINT #1, "x";', 'IOCTL #1, "reset"', "PRINT IOCTL$(#1)"],
    host,
  );
  assert.equal(got, " 97 \r\n 23 \r\nready\r\n");
  assert.deepEqual(log, ["out 97 3", "poke 1047 64", "shell DIR", "COM1: x", "ioctl reset"]);
});

test("without them nothing succeeds", { skip }, () => {
  for (const line of ["PRINT INP(97)", "OUT 97, 3", "WAIT 97, 1", "SHELL", 'OPEN "COM1:" FOR OUTPUT AS #1', "PRINT FRE(0)",
    "DEF SEG = 0: POKE 0, 1", "x = PEEK(0)"])
    assert.throws(() => run([line]), { name: "Error" }, line);
});
