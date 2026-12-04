#!/usr/bin/env python3
"""Run the original help routines under dos_emulator (`uv run tools/verify_help.py`) and compare with the TypeScript.

Needs build/QBASIC.unp.exe and QBASIC.HLP. The editor's handle lock/unlock (0c14:830a, 8322) are stubbed.
"""
import hashlib, json, struct, subprocess
from unicorn.x86_const import *
from qbasic_machine import DosMachine

m = DosMachine("build/QBASIC.unp.exe", verbose=False, psp_seg=0x1000)
uc, load = m.uc, m.load_seg
CODE = load + 0x3AE3
HUF, KEY, SRC, TOP, OUT, STK = 0x6000, 0x7000, 0x8000, 0x9000, 0xB000, 0xC000
STOP = 0xFFFF

# lock(handle) -> TOP:0000; unlock(handle)
uc.mem_write((load + 0x0C14) * 16 + 0x830A, b"\xBA" + struct.pack("<H", TOP) + b"\x31\xC0\xCA\x02\x00")
uc.mem_write((load + 0x0C14) * 16 + 0x8322, b"\xCA\x02\x00")

def call(off, args, far):
    """args in push order; returns DX:AX."""
    sp = 0xFFF0
    frame = list(args) + ([CODE] if far else []) + [STOP]
    for w in frame:
        sp -= 2
        uc.mem_write(STK * 16 + sp, struct.pack("<H", w & 0xFFFF))
    for r, v in ((UC_X86_REG_SS, STK), (UC_X86_REG_SP, sp), (UC_X86_REG_CS, CODE),
                 (UC_X86_REG_DS, STK), (UC_X86_REG_ES, STK)):
        uc.reg_write(r, v)
    uc.emu_start(CODE * 16 + off, CODE * 16 + STOP, count=5_000_000)
    assert uc.reg_read(UC_X86_REG_IP) == STOP, f"{off:#x} did not return"
    return uc.reg_read(UC_X86_REG_DX) << 16 | uc.reg_read(UC_X86_REG_AX)

word = lambda seg, off: struct.unpack("<H", uc.mem_read(seg * 16 + off, 2))[0]

hlp = open("QBASIC.HLP", "rb").read()
sec = struct.unpack_from("<9I", hlp, 0x22)
uc.mem_write(HUF * 16, hlp[sec[4]:sec[5] or sec[8]])
keywords = hlp[sec[3]:sec[4]]
uc.mem_write(KEY * 16 + 0x800, keywords)
call(0x15FD, [KEY, 0, len(keywords)], far=False)

mine = subprocess.run(["node", "tools/dump_help.ts"], capture_output=True, text=True, check=True).stdout.splitlines()
assert len(mine) == struct.unpack_from("<H", hlp, 8)[0]
control = hlp[6]
bad, counts = [], dict(topics=0, lines=0, links=0)
for n, row in enumerate(mine):
    t = json.loads(row)
    a, b = struct.unpack_from("<II", hlp, sec[0] + 4 * n)
    size = struct.unpack_from("<H", hlp, a)[0]
    uc.mem_write(SRC * 16, hlp[a:b])
    uc.mem_write(TOP * 16, bytes(0x10000))
    # 7-byte topic header as 3ae3:0697 writes it
    uc.mem_write(TOP * 16, struct.pack("<BBBHH", control, control, 3, 1, 7))
    call(0x13F6, [HUF, 0, KEY, 0, SRC, 0, TOP, 7], far=False)
    original = bytes(uc.mem_read(TOP * 16 + 7, size))
    if hashlib.sha256(original).hexdigest() != t["sha"]:
        bad.append((n, "decompress"))
        continue
    counts["topics"] += 1

    for i, line in enumerate(t["lines"], 1):
        uc.mem_write(OUT * 16, bytes(0x1000))
        got = call(0x0FDE, [i, 0xFF, OUT, 0, 0, 0], far=True) & 0xFFFF
        text = bytes(uc.mem_read(OUT * 16, max(got - 1, 0)))
        # the original reads an empty line as one space
        if text.hex() != (line["text"] or "20"):
            bad.append((n, i, "text", text.hex(), line["text"]))

        uc.mem_write(OUT * 16, bytes(0x1000))
        call(0x10AA, [i, 0x800, OUT, 0, 0, 0], far=True)
        runs, p = [], 0
        while word(OUT, p) != 0xFFFF and word(OUT, p + 2) != 0xFFFF:
            runs.append([word(OUT, p), word(OUT, p + 2)])
            p += 4
        if runs != line["runs"]:
            bad.append((n, i, "runs", runs, line["runs"]))
        counts["lines"] += 1

    # 121d: next link at or after (line, column)
    found, at, col = [], 1, 1
    while True:
        uc.mem_write(OUT * 16, struct.pack("<HHHHH", at, col, 0, 0, 0))
        if not call(0x121D, [0, 0, 0, OUT, 0], far=True) & 0xFFFF:
            break
        at, start, end, off, seg = struct.unpack("<5H", uc.mem_read(OUT * 16, 10))
        s = bytes(uc.mem_read(seg * 16 + off, 256))
        name = s[:s.index(0)].decode("latin1")
        found.append([at, start, end, name or s[1] | s[2] << 8])
        col = end + 1
        assert len(found) < 2000
    want = [[i, *k] for i, line in enumerate(t["lines"], 1) for k in line["links"]]
    if found != want:
        bad.append((n, "links", found[:4], want[:4]))
    counts["links"] += len(found)

print("compared", counts, "mismatches", len(bad))
for x in bad[:8]:
    print("  ", x)
raise SystemExit(bool(bad))
