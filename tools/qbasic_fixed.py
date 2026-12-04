#!/usr/bin/env python3
"""run_original.py on a machine with known dos_emulator shortcomings corrected.

    uv run tools/qbasic_fixed.py FILE.bas OUT.json

Corrected: a seek past the end of a file keeps its position (INT 21h AH=42h), so a later write extends the file.
Run from the directory holding QBASIC.EXE and QBASIC.HLP. The baseline captures are not made with this.
"""
import os, runpy, sys
here = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, here)
import qbasic_machine
from dos_emulator import emulator as e


class Fixed(qbasic_machine.QBasic):
    def _dos(self):
        ax = self._reg(e.UC_X86_REG_AX)
        handle = self.handles.get(self._reg(e.UC_X86_REG_BX))
        if ax >> 8 != 0x42 or handle is None:
            return super()._dos()
        offset = (self._reg(e.UC_X86_REG_CX) << 16) | self._reg(e.UC_X86_REG_DX)
        if offset >= 1 << 31:
            offset -= 1 << 32
        base = {0: 0, 1: handle.pos, 2: len(handle.data)}.get(ax & 0xFF, 0)
        handle.pos = max(0, base + offset)
        self._set(e.UC_X86_REG_AX, handle.pos & 0xFFFF)
        self._set(e.UC_X86_REG_DX, (handle.pos >> 16) & 0xFFFF)
        self._cf(False)


qbasic_machine.QBasic = Fixed
runpy.run_path(os.path.join(here, "run_original.py"), run_name="__main__")
