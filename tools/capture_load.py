#!/usr/bin/env python3
"""Load .BAS files into the original without running them and record each line's p-code.

    uv run tools/capture_load.py DIR [JOBS]    -> DIR/NAME.load.json for every DIR/NAME.bas not yet captured

status: "loaded" (the editor went idle), "error" (a dialog: loading stopped at a line), "budget" (not finished).
"""
import glob, json, multiprocessing, os, re, shutil, struct, sys, tempfile
from unicorn import UC_HOOK_CODE
from unicorn.x86_const import UC_X86_REG_AX, UC_X86_REG_DS, UC_X86_REG_SP, UC_X86_REG_SS
from qbasic_machine import QBasic

def capture(src):
    game = tempfile.mkdtemp()
    shutil.copy("QBASIC.EXE", game)
    shutil.copy("QBASIC.HLP", game)
    shutil.copy(src, os.path.join(game, "T.BAS"))
    pcode, state = [], {"status": "budget", "idles": 0, "message": None}

    def idle(m):
        state["idles"] += 1
        if state["idles"] < 3:
            return
        cells = bytes(m.uc.mem_read(0xB8000, 4000))[::2].decode("cp437")
        found = re.search(r"Expected: [^│]+", cells)
        state.update(status="error" if "<  OK  >" in cells else "loaded", message=found and found[0].strip())
        m.finished = "done"

    m = QBasic(game, idle, cmdline="T.BAS", max_insns=1_500_000_000)
    word = lambda a: struct.unpack("<H", bytes(m.uc.mem_read(a, 2)))[0]

    def on_read(*_):
        state["ended"] = False

    def on_emit(uc, *_):
        # the end-of-line emit returns to 0203:1F2D; a rejected line ends with one that returns to 0203:868B,
        # which can follow a 1F2D emit for the same line
        if uc.reg_read(UC_X86_REG_AX) != 0x0008:
            return
        ret = bytes(uc.mem_read(uc.reg_read(UC_X86_REG_SS) * 16 + uc.reg_read(UC_X86_REG_SP), 2))
        if ret == b"\x8b\x86" and state.get("ended"):
            pcode.pop()
            state["ended"] = False
        if ret != b"\x2d\x1f":
            return
        state["ended"] = True
        ds = uc.reg_read(UC_X86_REG_DS) * 16
        start, ptr = word(ds + 0x7236), word(ds + 0x723A)
        code = bytes(uc.mem_read(ds + start, max(0, ptr - start)))
        pcode.append([f"{w:04x}" for (w,) in struct.iter_unpack("<H", code)] + ["0008"])

    emit = (m.psp_seg + 0x10 + 0x0203) * 16 + 0x3AE9
    reader = (m.psp_seg + 0x10 + 0x0203) * 16 + 0x7B2D
    m.uc.hook_add(UC_HOOK_CODE, on_read, None, reader, reader)
    m.uc.hook_add(UC_HOOK_CODE, on_emit, None, emit, emit)
    m.run()
    shutil.rmtree(game)
    with open(src[:-4] + ".load.json", "w") as f:
        json.dump({"status": state["status"], "message": state["message"], "lines": pcode}, f)
    return os.path.basename(src), state["status"], len(pcode)

if __name__ == "__main__":
    todo = [f for f in sorted(glob.glob(sys.argv[1] + "/*.bas")) if not os.path.exists(f[:-4] + ".load.json")]
    with multiprocessing.Pool(int(sys.argv[2]) if len(sys.argv) > 2 else 4, maxtasksperchild=1) as pool:
        for name, status, lines in pool.imap_unordered(capture, todo):
            if status != "loaded":
                print(name, status, lines, flush=True)
    print("done", len(todo))
