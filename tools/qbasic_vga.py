"""A VGA the original accepts, over qbasic_machine.QBasic. Used by capture_screen.py.

What this adds to the base emulator, and so what captures made with it rest on:
- the VGA fields of the BIOS data area are filled in;
- INT 21h AH=44h calls handles 0-2 the console (80D3h), so the original writes the screen itself instead of
  through DOS as for redirected output;
- INT 10h AH=1Bh answers as a VGA that has every mode, which makes SCREEN 11, 12 and 13 legal;
- INT 10h AH=06h, 07h scroll the graphics screen in graphics modes;
- INT 21h AH=4Eh finds the files the program made, which the base keeps in memory only;
- INT 21h AH=41h reports success for a file the program made (the base leaves the carry flag as it was);
- INT 10h AH=09h, 0Ah draw characters in graphics modes. The glyphs are a made-up pattern (font() below), not a
  ROM's: captures show where the original puts text and in what colour, never the shapes.
"""
import struct
from dos_emulator import emulator as e
import qbasic_machine

TABLE = 0xF0000 + 0xE000  # the static functionality table, in unused BIOS space


def font(height):
    """256 glyphs of `height` bytes; test/screens.test.ts builds the same one."""
    return bytes((((c * 37) ^ (row * 11) ^ (c >> 3)) | 1) & 0xFF for c in range(256) for row in range(height))


class Vga(qbasic_machine.QBasic):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        # what a VGA BIOS leaves in its data area; the base emulator leaves it zero
        for address, value in ((0x410, 0x21), (0x449, 3), (0x44A, 80), (0x463, 0xD4), (0x464, 3), (0x484, 24),
                               (0x485, 16), (0x487, 0x60), (0x488, 0xF9), (0x489, 0x11), (0x48A, 0x0B)):
            self.uc.mem_write(address, bytes([value]))

    @staticmethod
    def device_info(handle):
        return 0x80D3 if handle in (0, 1, 2) else 0

    def _find_entries(self, pattern, attr_mask):
        found = super()._find_entries(pattern, attr_mask)
        leaf = pattern.replace("/", "\\").rpartition("\\")[2].upper()
        for key, data in self.overlay.items():
            name = key.rpartition("\\")[2]
            if self._dos_match(name, leaf) and name not in [entry[0] for entry in found]:
                found.append((name, len(data), 0, False))
        return found

    def _dos(self):
        if self._reg(e.UC_X86_REG_AX) >> 8 != 0x41:
            return super()._dos()
        name = self._str(self.uc.reg_read(e.UC_X86_REG_DS), self._reg(e.UC_X86_REG_DX))
        existed = name.replace("/", "\\").upper() in self.overlay
        super()._dos()
        self._cf(not existed)

    def _bios_video(self):
        ax = self._reg(e.UC_X86_REG_AX)
        ah, al = ax >> 8, ax & 0xFF
        bx = self._reg(e.UC_X86_REG_BX)
        if ah == 0x1B:
            at = self.uc.reg_read(e.UC_X86_REG_ES) * 16 + self._reg(e.UC_X86_REG_DI)
            self.uc.mem_write(TABLE, bytes((0xFF, 0xE0, 0x0F, 0, 0, 0, 0, 0x07)) + bytes(8))
            info = bytearray(64)
            struct.pack_into("<HH", info, 0, TABLE & 0xFFFF, 0xF000)
            info[4] = self.mode
            struct.pack_into("<H", info, 5, 80)
            info[0x25] = 8  # active display: VGA colour
            info[0x31] = 3  # 256K
            self.uc.mem_write(at, bytes(info))
            self._set(e.UC_X86_REG_AX, (ax & 0xFF00) | 0x1B)
            return
        if ah in (0x09, 0x0A) and not self.text_mode:
            return self._glyph(al, bx & 0xFF, bx >> 8 & 7, self._reg(e.UC_X86_REG_CX))
        if ah in (0x06, 0x07) and not self.text_mode:
            cx, dx = self._reg(e.UC_X86_REG_CX), self._reg(e.UC_X86_REG_DX)
            return self._roll(ah, al, bx >> 8, cx >> 8, cx & 0xFF, dx >> 8, dx & 0xFF)
        return super()._bios_video()

    def _height(self):
        return {0x0F: 14, 0x10: 14, 0x11: 16, 0x12: 16}.get(self.mode, 8)

    def _read(self, x, y):
        if self.mode in (0x04, 0x05, 0x06):
            bits = 1 if self.mode == 0x06 else 2
            byte = self.uc.mem_read(0xB8000 + (y & 1) * 0x2000 + (y >> 1) * 80 + x * bits // 8, 1)[0]
            return byte >> (8 - bits - (x % (8 // bits)) * bits) & ((1 << bits) - 1)
        if self.mode == 0x13:
            return self.uc.mem_read(0xA0000 + y * 320 + x, 1)[0]
        offset = y * (self.width // 8) + x // 8
        return sum(1 << p for p in range(4) if self.planes[p][offset] & (0x80 >> (x % 8)))

    def _roll(self, ah, lines, fill, top, left, bottom, right):
        h = self._height()
        x0, x1 = left * 8, min((right + 1) * 8, self.width)
        y0, y1 = top * h, min((bottom + 1) * h, self.height)
        shift = lines * h or y1 - y0
        rows = range(y0, y1) if ah == 0x06 else range(y1 - 1, y0 - 1, -1)
        for y in rows:
            source = y + shift if ah == 0x06 else y - shift
            for x in range(x0, x1):
                colour = self._read(x, source) if y0 <= source < y1 else fill
                self._dot(x, y, colour, True, 0)

    def _glyph(self, char, colour, page, count):
        row, column = self.cursor[page]
        height = {0x0F: 14, 0x10: 14, 0x11: 16, 0x12: 16}.get(self.mode, 8)
        shape = font(height)[char * height:(char + 1) * height]
        for n in range(count):
            x0 = (column + n) * 8
            if x0 + 8 > self.width:
                break
            for dy, bits in enumerate(shape):
                y = row * height + dy
                for dx in range(8):
                    self._dot(x0 + dx, y, colour, bool(bits & (0x80 >> dx)), page)

    def _dot(self, x, y, colour, on, page):
        if y >= self.height:
            return
        if self.mode in (0x04, 0x05, 0x06):
            bits = 1 if self.mode == 0x06 else 2
            address = 0xB8000 + (y & 1) * 0x2000 + (y >> 1) * 80 + x * bits // 8
            shift = 8 - bits - (x % (8 // bits)) * bits
            mask = (1 << bits) - 1
            old = self.uc.mem_read(address, 1)[0]
            value = colour & mask if on else 0
            if colour & 0x80:
                value ^= old >> shift & mask
            self.uc.mem_write(address, bytes([old & ~(mask << shift) & 0xFF | value << shift]))
        elif self.mode == 0x13:
            self.uc.mem_write(0xA0000 + y * 320 + x, bytes([colour if on else 0]))
        else:
            offset = page * {0x0D: 0x2000, 0x0E: 0x4000}.get(self.mode, 0x8000) + y * (self.width // 8) + x // 8
            bit = 0x80 >> (x % 8)
            for p in range(4):
                old = bool(self.planes[p][offset] & bit)
                new = on and bool(colour >> p & 1)
                if colour & 0x80:
                    new = old ^ new
                self.planes[p][offset] = self.planes[p][offset] | bit if new else self.planes[p][offset] & ~bit & 0xFF


# modes the base emulator has no geometry for
e.MODE_GEOM[0x11] = (640, 480)
e.PLANAR16_MODES = tuple(set(e.PLANAR16_MODES) | {0x11})
