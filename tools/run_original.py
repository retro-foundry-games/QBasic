#!/usr/bin/env python3
"""Load one .BAS file into the original, run it with F5, record its p-code and what it printed.

    uv run tools/run_original.py FILE.bas OUT.json

output: bytes the program wrote through DOS (PRINT to the screen).
status: "ran" (reached a blocking key read: "Press any key to continue", or the program asking for input),
"waiting" (idle elsewhere, such as an error dialog) or "budget" (never idle).
"""
import json, os, shutil, struct, sys, tempfile
from unicorn import UC_HOOK_CODE
from unicorn.x86_const import UC_X86_REG_AX, UC_X86_REG_DS, UC_X86_REG_SP, UC_X86_REG_SS
from qbasic_machine import QBasic

src, out = sys.argv[1], sys.argv[2]
game = tempfile.mkdtemp()
shutil.copy("QBASIC.EXE", game)
shutil.copy("QBASIC.HLP", game)
shutil.copy(src, os.path.join(game, "T.BAS"))
pcode, state = [], {"status": "budget", "idles": 0, "started": False, "mark": 0}

def screen(m):
    page = m.uc.mem_read(0x462, 1)[0]
    cells = bytes(m.uc.mem_read(0xB8000 + page * 4096, 4000))
    return [bytes(c or 32 for c in cells[r * 160:r * 160 + 160:2]).decode("cp437").rstrip() for r in range(25)]

class Runner(QBasic):
    def _bios_kbd(self):
        if state["started"] and not self.key_buf and self._reg(UC_X86_REG_AX) >> 8 in (0x00, 0x10):
            state["status"] = "ran"
            self.finished = "done"
            self.uc.emu_stop()
        return super()._bios_kbd()

def idle(m):
    state["idles"] += 1
    if state["idles"] == 2:
        state.update(started=True, mark=len(m.stdout))
        m.key_buf.append((0x3F, 0))  # F5
    elif state["idles"] >= 12:
        state["status"] = "waiting"
        m.finished = "done"

m = Runner(game, idle, cmdline="T.BAS", max_insns=int(os.environ.get("BUDGET", 300_000_000)))
word = lambda a: struct.unpack("<H", bytes(m.uc.mem_read(a, 2)))[0]

def on_emit(uc, *_):
    if uc.reg_read(UC_X86_REG_AX) != 0x0008 or state["started"]:
        return
    # only the end-of-line emit returns to 0203:1F2D; any other 8 is data
    sp = uc.reg_read(UC_X86_REG_SS) * 16 + uc.reg_read(UC_X86_REG_SP)
    if bytes(uc.mem_read(sp, 2)) != b"\x2d\x1f":
        return
    ds = uc.reg_read(UC_X86_REG_DS) * 16
    start, ptr = word(ds + 0x7236), word(ds + 0x723A)
    code = bytes(uc.mem_read(ds + start, max(0, ptr - start)))
    text = bytes(uc.mem_read(ds + word(ds + 0x7210), 256)).split(b"\0")[0]
    pcode.append({"text": text.decode("latin1"),
                  "pcode": [f"{w:04x}" for (w,) in struct.iter_unpack("<H", code)] + ["0008"]})

emit = (m.psp_seg + 0x10 + 0x0203) * 16 + 0x3AE9
m.uc.hook_add(UC_HOOK_CODE, on_emit, None, emit, emit)
m.run()
output = bytes(m.stdout[state["mark"]:]).decode("cp437")
result = {"status": state["status"], "output": output, "lines": pcode}
if state["status"] != "ran":
    result["screen"] = screen(m)
json.dump(result, open(out, "w"), indent=1)
shutil.rmtree(game)
print(state["status"], len(pcode))
