#!/usr/bin/env python3
"""Boot the original, press Enter on the welcome box, dump the 80x25 text page.

    uv run tools/capture_help.py GAMEDIR OUT.bin     (GAMEDIR holds QBASIC.EXE and QBASIC.HLP)
"""
import sys
from qbasic_machine import QBasic, type_text

steps = ["\r", None]

def idle(m):
    keys = steps.pop(0)
    if keys is None:
        m.finished = "captured"
    else:
        type_text(m, keys)

game, out = sys.argv[1], sys.argv[2]
m = QBasic(game, idle)
m.run()
assert m.finished == "captured", m.finished
open(out, "wb").write(bytes(m.uc.mem_read(0xB8000, 4000)))
