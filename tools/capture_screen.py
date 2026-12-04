#!/usr/bin/env python3
"""Run one graphics program on the original and record the screen it leaves.

    uv run tools/capture_screen.py FILE.bas OUT.json [--trace]

The program should end in `DO: LOOP`, so that nothing is drawn over its screen. Run from the directory holding
QBASIC.EXE and QBASIC.HLP. OUT: mode, size, pixel values (zlib, base64) and what PRINT wrote. --trace prints the
routines (segment:offset in the image) that wrote video memory.
"""
import base64, collections, json, os, shutil, struct, sys, tempfile, zlib
from unicorn import UC_HOOK_CODE, UC_HOOK_MEM_WRITE
from unicorn.x86_const import UC_X86_REG_CS, UC_X86_REG_IP
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from qbasic_vga import Vga as QBasic

src, out = sys.argv[1], sys.argv[2]
game = tempfile.mkdtemp()
shutil.copy("QBASIC.EXE", game)
shutil.copy("QBASIC.HLP", game)
shutil.copy(src, os.path.join(game, "T.BAS"))
state = {"idles": 0, "started": False, "mark": 0}
writers = collections.Counter()

def idle(m):
    state["idles"] += 1
    if state["idles"] == 2:
        state.update(started=True, mark=len(m.stdout))
        m.key_buf.append((0x3F, 0))  # F5
    elif state["idles"] >= 40:
        m.finished = "done"

m = QBasic(game, idle, cmdline="T.BAS", max_insns=int(os.environ.get("BUDGET", 120_000_000)))
# what a VGA BIOS leaves in its data area; the base emulator leaves it zero
for address, value in ((0x410, 0x21), (0x449, 3), (0x44A, 80), (0x463, 0xD4), (0x464, 3), (0x484, 24), (0x485, 16),
                       (0x487, 0x60), (0x488, 0xF9), (0x489, 0x11), (0x48A, 0x0B)):
    m.uc.mem_write(address, bytes([value]))
if "--trace" in sys.argv:
    load = m.psp_seg + 0x10
    def write(uc, access, address, size, value, user):
        if state["started"]:
            cs = uc.reg_read(UC_X86_REG_CS)
            writers[(cs - load, uc.reg_read(UC_X86_REG_IP))] += 1
    m.uc.hook_add(UC_HOOK_MEM_WRITE, write, None, 0xA0000, 0xAFFFF)
    m.uc.hook_add(UC_HOOK_MEM_WRITE, write, None, 0xB8000, 0xBBFFF)
m.run()
if m.text_mode:
    cells = bytes(m.uc.mem_read(0xB8000, 4000))
    for r in range(25):
        line = bytes(c or 32 for c in cells[r * 160:r * 160 + 160:2]).decode("cp437").strip()
        if line:
            print(line)
if m.text_mode:
    pixels = b""
elif m.mode in (0x0D, 0x0E, 0x0F, 0x10, 0x11, 0x12):
    # the four planes' bits, before the palette
    row = m.width // 8
    pixels = bytes(sum((m.planes[p][y * row + x // 8] >> (7 - x % 8) & 1) << p for p in range(1 if m.mode == 0x11 else 4))
                   for y in range(m.height) for x in range(m.width))
else:
    pixels = bytes(m.framebuffer())
json.dump({"mode": m.mode, "width": m.width, "height": m.height,
           "pixels": base64.b64encode(zlib.compress(pixels, 9)).decode(),
           "output": bytes(m.stdout[state["mark"]:]).decode("cp437")}, open(out, "w"))
shutil.rmtree(game)
print("mode", m.mode, m.width, m.height, "lit", sum(1 for p in pixels if p))
for (seg, ip), n in sorted(writers.items()):
    print(f"{seg & 0xffff:04x}:{ip:04x} {n}")
