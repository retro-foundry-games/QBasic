#!/usr/bin/env python3
"""Which routines run while the original parses each captured line.

    uv run tools/trace_parser.py build/game > build/parser_trace.json
"""
import json, sys
from unicorn import UC_HOOK_CODE
from qbasic_machine import QBasic, type_text

lines = [l["typed"] for l in json.load(open("test/fixtures/pcode.json"))["lines"]]
known = {}
for row in open("docs/functions.tsv").read().splitlines()[1:]:
    c = row.split("\t")
    known[int(c[1], 16)] = c[0]

steps, traces, state = ["\x1b"] + lines, [], {"line": None, "seen": []}

def idle(m):
    if state["line"] is not None:
        traces.append({"typed": state["line"], "routines": state["seen"]})
    if not steps:
        m.finished = "done"
        return
    step = steps.pop(0)
    state["seen"] = []
    state["line"] = None if step == "\x1b" else step
    type_text(m, step if step == "\x1b" else step + "\r")

def enter(uc, address, size, name):
    # only between the first emitted header and the end of the line
    state["seen"].append(name)

m = QBasic(sys.argv[1], idle, max_insns=2_000_000_000)
load = (m.psp_seg + 0x10) * 16
parser = [a for a, n in known.items() if n.split(":")[0] in ("0203", "0c14", "14fb", "2258", "2731", "2b04")]
for a in parser:
    if known[a].startswith("0203"):
        m.uc.hook_add(UC_HOOK_CODE, enter, known[a], load + a, load + a)
m.run()
print(json.dumps(traces), file=open("build/parser_trace.json", "w"))
