"""The one place the tools reach dos_emulator: the original QBasic as a machine."""
import struct
import dos_emulator.emulator as e
from dos_emulator.emulator import DosMachine

class QBasic(e.VgaDos):
    """Boots QBASIC.EXE from `game` and feeds it keys whenever it sits idle.

    `idle` is called each time the program has polled an empty keyboard `IDLE` times.
    It queues more keys, or sets `finished` to end the run.
    """
    IDLE = 3000

    def __init__(self, game, idle, **kw):
        e.GAME_DIR = game
        kw.setdefault("max_insns", 400_000_000)
        super().__init__(game + "/QBASIC.EXE", psp_seg=0x1000, **kw)
        # the program owns all memory and has an MCB in front of its PSP
        self.arena = [[self.psp_seg, 0x9FFF - self.psp_seg, True]]
        self.uc.mem_write((self.psp_seg - 1) * 16, struct.pack("<BHH", 0x5A, self.psp_seg, 0x9FFF - self.psp_seg))
        # handlers the program chains to
        for n in (0x10, 0x16):
            off = 0x100 + n * 4
            self.uc.mem_write(0xF1000 + off, bytes((0xCD, n, 0xCA, 2, 0)))
            self.uc.mem_write(n * 4, struct.pack("<HH", off, 0xF100))
        self.uc.mem_write(9 * 4, struct.pack("<HH", 0x40, 0xF100))
        self.idle, self.empty_polls = idle, 0

    def _on_intr(self, uc, intno, user):
        if uc.reg_read(e.UC_X86_REG_CS) != 0xF100:
            return super()._on_intr(uc, intno, user)
        own, self._dispatch_to_guest = self._dispatch_to_guest, lambda n: False
        try:
            return super()._on_intr(uc, intno, user)
        finally:
            self._dispatch_to_guest = own

    def _bios_kbd(self):
        if self._reg(e.UC_X86_REG_AX) >> 8 in (0x01, 0x11):
            self.empty_polls = 0 if self.key_buf else self.empty_polls + 1
            if self.empty_polls == self.IDLE:
                self.empty_polls = 0
                self.idle(self)
                if self.finished:
                    self.uc.emu_stop()
        return super()._bios_kbd()

_ROWS = (("1234567890-=", "!@#$%^&*()_+", 0x02), ("qwertyuiop[]", "QWERTYUIOP{}", 0x10),
         ("asdfghjkl;'`", 'ASDFGHJKL:"~', 0x1E), ("\\zxcvbnm,./", "|ZXCVBNM<>?", 0x2B))
SCANCODES = {c: first + i for plain, shifted, first in _ROWS for s in (plain, shifted) for i, c in enumerate(s)}
SCANCODES.update({" ": 0x39, "\r": 0x1C, "\x1b": 0x01})

def type_text(machine, text):
    for c in text:
        machine.key_buf.append((SCANCODES[c], ord(c)))
