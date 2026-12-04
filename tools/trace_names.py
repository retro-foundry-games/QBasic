#!/usr/bin/env python3
"""Record every call of the name-table routine 0203:5537 while the captured lines are typed.

    uv run tools/trace_names.py build/game    -> build/names_trace.json, test/fixtures/symbols.json
"""
import json, struct, sys
from unicorn import UC_HOOK_CODE
from unicorn.x86_const import *
from qbasic_machine import QBasic, type_text

lines = [l["typed"] for l in json.load(open("test/fixtures/pcode.json"))["lines"]]
steps, calls, state = ["\x1b"] + lines, [], {"line": None}

tables = {}

def idle(m):
    # both tables as they stand after the last line made only of assignments
    if state["line"] == "x% = 7" and calls:
        ds, es = state["ds"], calls[-1]["es"] * 16
        base, used = word(ds + 0x70CA), word(ds + 0x70C8)
        tables.update(names=rd(es, word(es + 0x52)).hex(), variables=rd(ds + base, used).hex(),
                      variable_flags=[word(ds + 0x715C), word(ds + 0x157C)])
    if not steps:
        m.finished = "done"
        return
    step = steps.pop(0)
    state["line"] = None if step == "\x1b" else step
    type_text(m, step if step == "\x1b" else step + "\r")

m = QBasic(sys.argv[1], idle, max_insns=2_000_000_000)
code = (m.psp_seg + 0x10 + 0x0203) * 16
rd = lambda a, n: bytes(m.uc.mem_read(a, n))
word = lambda a: struct.unpack("<H", rd(a, 2))[0]
pending = []

def enter(uc, *_):
    ds = uc.reg_read(UC_X86_REG_DS) * 16
    ax, cx = uc.reg_read(UC_X86_REG_AX), uc.reg_read(UC_X86_REG_CX)
    pending.append({"line": state["line"], "cx": cx, "name": rd(ds + ax, cx & 0xFF).decode("latin1"), "ds": ds})

def leave(uc, *_):
    if not pending:
        return
    c = pending.pop()
    ds = c.pop("ds")
    state["ds"] = ds
    es = uc.reg_read(UC_X86_REG_ES)
    c["ax"] = uc.reg_read(UC_X86_REG_AX)
    # the table's descriptor and its header words
    bx = 0x70D6
    c["descriptor"] = rd(ds + bx - 4, 8).hex()
    c["es"] = es
    c["free"] = word(es * 16 + 0x52)
    c["entry"] = rd(es * 16 + c["ax"], 12).hex()
    if not calls:
        c["head"] = rd(es * 16, 0x60).hex()
    calls.append(c)

for off, fn in ((0x5537, enter), (0x567A, leave)):
    m.uc.hook_add(UC_HOOK_CODE, fn, None, code + off, code + off)
m.run()
json.dump(calls, open("build/names_trace.json", "w"), indent=1)
json.dump(tables, open("test/fixtures/symbols.json", "w"), indent=1)
seen = set()
for c in calls:
    key = (c["name"], c["ax"])
    if key in seen:
        continue
    seen.add(key)
    print(f"{c['name']!r:10} cx={c['cx']:04x} -> {c['ax']:04x} free={c['free']:04x} es={c['es']:04x} entry={c['entry']}  ({c['line']})")
print("calls", len(calls), "head", calls[0]["head"])
