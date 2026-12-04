#!/usr/bin/env python3
"""Capture the screen each graphics, PEEK or POKE help example leaves on the original.

    uv run tools/capture_examples.py [NAME-SUBSTRING]

Writes test/examples/screens/NAME.json (out of git, like the examples). Machine: tools/qbasic_vga.py. Programs run
until QBasic's "Press any key to continue". Programs that wait for input are fed the keys in POINTS, a line each
time the machine goes idle. Endless INKEY$ loops get a key on the Nth call of INKEY$ (14FB:BE94), and run on to the
end. In graphics modes the screen is the one from just before that message is drawn; in text modes the message is
there already and test/graphics_examples.test.ts leaves its row out.
"""
import base64, glob, json, os, re, shutil, sys, tempfile, zlib
from unicorn import UC_HOOK_CODE

here = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, here)
from qbasic_machine import type_text
from qbasic_vga import Vga

ROOT = os.path.dirname(here)
INKEY = (0x14FB, 0xBE94)
LATER = re.compile(r"\b(SCREEN|PSET|PRESET|CIRCLE|PAINT|DRAW|PALETTE|PCOPY|VIEW|WINDOW|PMAP|POINT|BSAVE|BLOAD|PEEK|"
                   r"POKE|DEF SEG)\b|\bLINE\s*(\(|-|STEP)", re.I)
# how each program that needs it is driven; the test gives our run the same
POINTS = {
    "049": {"lines": ["Ann", "41", "y", "Bob", "7", "n"]},
    "055": {"lines": ["Ann", "41", "y", "Bob", "7", "n"]},
    "104": {"lines": ["2"]},
    "082": {"inkey": 40},
    "086": {"inkey": 25},
}


def planes(m):
    if m.text_mode:
        return bytes(m.uc.mem_read(0xB8000, 4000))
    if m.mode in (0x0D, 0x0E, 0x0F, 0x10, 0x11, 0x12):
        row = m.width // 8
        return bytes(sum((m.planes[p][y * row + x // 8] >> (7 - x % 8) & 1) << p for p in range(4))
                     for y in range(m.height) for x in range(m.width))
    return bytes(m.framebuffer())


class Capture(Vga):
    started = False
    snapshot = None
    wanted = []

    left = None
    blanked = None  # the screen from before the last blanking of the bottom row

    def _bios_video(self):
        ax = self._reg_ax()
        # leaving a graphics mode: what the program left, whether it ended or stopped with an error
        if self.started and not self.text_mode and ax >> 8 == 0 and self.left is None and (ax & 0x7F) <= 3:
            self.left = (planes(self), self.mode, self.width, self.height)
        return super()._bios_video()

    def _reg_ax(self):
        from dos_emulator import emulator as e
        return self._reg(e.UC_X86_REG_AX)

    def _glyph(self, char, colour, page, count):
        # the first letter of "Press any key to continue", on the bottom row
        row, column = self.cursor[page]
        last = row == self.height // self._height() - 1
        if self.started and last and column == 0 and char == 32 and count >= self.width // 8:
            self.blanked = planes(self)
        # QBasic blanks the row when the program ends and then writes the message
        if self.started and char == ord("P") and last and column == 0 and self.snapshot is None:
            self.snapshot = self.blanked
        super()._glyph(char, colour, page, count)

    def _bios_kbd(self):
        if self.started and not self.key_buf and self._reg_ah() in (0x00, 0x10) and self.wanted:
            type_text(self, self.wanted.pop(0) + "\r")
        return super()._bios_kbd()

    def _reg_ah(self):
        from dos_emulator import emulator as e
        return self._reg(e.UC_X86_REG_AX) >> 8


def text_rows(m):
    cells = bytes(m.uc.mem_read(0xB8000, 4000))
    return [bytes(c or 32 for c in cells[r * 160:r * 160 + 160:2]).decode("cp437") for r in range(25)]


def capture(path, out):
    number = os.path.basename(path)[:3]
    point = POINTS.get(number, {})
    game = tempfile.mkdtemp()
    for name in ("QBASIC.EXE", "QBASIC.HLP"):
        shutil.copy(os.path.join(ROOT, "build/game", name), game)
    shutil.copy(path, os.path.join(game, "T.BAS"))
    state = {"idles": 0, "after": 0, "calls": 0, "ended": False, "quiet": 0}

    def idle(m):
        state["idles"] += 1
        if state["idles"] == 2:
            m.started = True
            m.key_buf.append((0x3F, 0))  # F5
            return
        if not m.started:
            return
        ended = (m.snapshot is not None or m.left is not None
                 or (m.text_mode and "Press any key" in text_rows(m)[24]))
        if ended:
            state["ended"] = True
            state["after"] += 1
            if state["after"] >= 3:
                m.finished = "ended"
        elif m.wanted and not m.key_buf and state["idles"] % 3 == 0:
            type_text(m, m.wanted.pop(0) + "\r")
        else:
            state["quiet"] += 1
            if state["quiet"] >= 400:
                m.finished = "gave up"

    m = Capture(game, idle, cmdline="T.BAS", max_insns=int(os.environ.get("BUDGET", 3_000_000_000)))
    m.wanted = list(point.get("lines", []))
    if "inkey" in point:
        def on_inkey(*_):
            if m.started:
                state["calls"] += 1
                if state["calls"] == point["inkey"]:
                    m.key_buf.append((0x10, ord("q")))
        address = (m.psp_seg + 0x10 + INKEY[0]) * 16 + INKEY[1]
        m.uc.hook_add(UC_HOOK_CODE, on_inkey, None, address, address)
    m.run()
    error = None
    if m.text_mode:
        rows = text_rows(m)
        for r, row in enumerate(rows):
            at = row.find("<  OK  >")
            if at >= 0:
                line = rows[r - 3]
                error = line[line.rfind("│", 0, at) + 1:line.find("│", at)].strip()
    mode, width, height, text = m.mode, m.width, m.height, m.text_mode
    if m.snapshot is not None:
        screen = m.snapshot
        if m.left is not None:
            mode, width, height, text = *m.left[1:], False
    elif m.left is not None:
        screen, mode, width, height, text = *m.left, False
    else:
        screen = planes(m)
    result = {"ended": state["ended"], "mode": mode, "text": text, "width": width, "height": height,
              "error": error, "left_graphics": m.snapshot is None and m.left is not None, "before_message": m.snapshot is not None,
              "masked_row": 24 if text else None, "point": point, "inkey_calls": state["calls"],
              "keyboard_flags": m.uc.mem_read(0x417, 1)[0], "screen": base64.b64encode(zlib.compress(screen, 9)).decode(),
              "rows": text_rows(m) if text else None}
    json.dump(result, open(out, "w"))
    shutil.rmtree(game)
    return result


if __name__ == "__main__":
    only = sys.argv[1] if len(sys.argv) > 1 else ""
    for path in sorted(glob.glob(os.path.join(ROOT, "test/examples/*.bas"))):
        source = open(path, encoding="latin1").read()
        name = os.path.basename(path)[:-4]
        if only not in name or not LATER.search(source) or "REMLINE.BAS illustrates" in source:
            continue
        r = capture(path, os.path.join(ROOT, "test/examples/screens", name + ".json"))
        print(name, "ended" if r["ended"] else "NOT ENDED", "mode", r["mode"], "inkey", r["inkey_calls"],
              r["error"] or "", flush=True)
