#!/usr/bin/env python3
"""Instruction coverage and call records for the name and variable tables while the captured lines are typed.

    uv run tools/trace_symbols.py build/game    -> build/symbols_trace.json
"""
import json, struct, sys
from unicorn import UC_HOOK_CODE
from unicorn.x86_const import *
from qbasic_machine import QBasic, type_text

lines = [l["typed"] for l in json.load(open("test/fixtures/pcode.json"))["lines"]]
steps, state = ["\x1b"] + lines, {"line": None}
executed, calls = set(), []
ROUTINES = {0x5537: 0x567A, 0x4710: None, 0x4F61: None, 0x4219: None, 0x0D90: None}

def idle(m):
    if not steps:
        m.finished = "done"
        return
    step = steps.pop(0)
    state["line"] = None if step == "\x1b" else step
    type_text(m, step if step == "\x1b" else step + "\r")

m = QBasic(sys.argv[1], idle, max_insns=2_000_000_000)
code = (m.psp_seg + 0x10 + 0x0203) * 16
word = lambda a: struct.unpack("<H", bytes(m.uc.mem_read(a, 2)))[0]
pending = {}
GLOBALS = (0x7160, 0x7162, 0x7164, 0x715C, 0x157C, 0x70C8, 0x70CA, 0x2D8C, 0x2D8E, 0x7128, 0x2D9C, 0x7366)

def snap(uc):
    ds = uc.reg_read(UC_X86_REG_DS) * 16
    return {"ax": uc.reg_read(UC_X86_REG_AX), "g": {f"{g:04x}": word(ds + g) for g in GLOBALS}}

def span(uc, address, size, _):
    off = address - code
    executed.add(off)
    if off in (0x4710, 0x4F61, 0x4219):
        sp = uc.reg_read(UC_X86_REG_SS) * 16 + uc.reg_read(UC_X86_REG_SP)
        ret = word(sp)
        calls.append({"line": state["line"], "routine": f"{off:04x}", "ret": f"{ret:04x}", "in": snap(uc)})
        pending.setdefault(ret, []).append(calls[-1])
    elif off in pending and pending[off]:
        pending[off].pop()["out"] = snap(uc)

m.uc.hook_add(UC_HOOK_CODE, span, None, code, code + 0xA110)
m.run()
json.dump({"executed": sorted(executed), "calls": calls}, open("build/symbols_trace.json", "w"))
