#!/usr/bin/env python3
"""Unpack a PKLITE executable by running its own stub under dos_emulator."""
import struct, sys
from unicorn import UC_HOOK_CODE
from unicorn.x86_const import *
from dos_emulator.emulator import DosMachine

def run_stub(path, psp):
    m = DosMachine(path, verbose=False, psp_seg=psp)
    uc, lo = m.uc, (psp + 0x10) * 16
    data = open(path, "rb").read()
    hdr = struct.unpack_from("<H", data, 8)[0] * 16
    packed_end = lo + len(data) - hdr
    st = {"high": 0}
    def code(uc, addr, size, _):
        cs = uc.reg_read(UC_X86_REG_CS)
        # the stub moves itself above the packed image; the OEP is the first
        # instruction back below that copy, past the PSP-relative start stub
        if addr >= packed_end:
            st["high"] = min(st["high"] or addr, addr)
        elif st["high"] and addr >= lo and cs != psp:
            st["hit"] = True
            uc.emu_stop()
    uc.hook_add(UC_HOOK_CODE, code)
    uc.emu_start(m.start, 0, count=50_000_000)
    assert st.get("hit"), "stub never reached an entry point"
    r = {n: uc.reg_read(c) for n, c in (("cs", UC_X86_REG_CS), ("ip", UC_X86_REG_IP),
         ("ss", UC_X86_REG_SS), ("sp", UC_X86_REG_SP), ("ds", UC_X86_REG_DS),
         ("es", UC_X86_REG_ES))}
    r["load"], r["high"], r["lo"] = psp + 0x10, st["high"], lo
    return m, r

def main(src, out_exe, out_img):
    A, B = 0x1000, 0x2345
    ma, ra = run_stub(src, A)
    mb, rb = run_stub(src, B)
    for k in ("cs", "ss"):
        assert ra[k] - ra["load"] == rb[k] - rb["load"], k
    assert (ra["ip"], ra["sp"]) == (rb["ip"], rb["sp"])
    span = ra["high"] - ra["lo"]
    a = bytes(ma.uc.mem_read(ra["lo"], span))
    b = bytes(mb.uc.mem_read(rb["lo"], span))
    delta = rb["load"] - ra["load"]
    relocs, i = [], 0
    img = bytearray(a)
    diff = {i for i in range(span) if a[i] != b[i]}
    covered = set()
    for i in sorted(diff):
        if i in covered:
            continue
        for s in (i, i - 1):
            wa = struct.unpack_from("<H", a, s)[0]
            wb = struct.unpack_from("<H", b, s)[0]
            if (wb - wa) & 0xFFFF == delta and s not in covered:
                break
        else:
            raise SystemExit(f"difference at {i:#x} is not a relocation")
        relocs.append(s)
        covered |= {s, s + 1}
        struct.pack_into("<H", img, s, (wa - ra["load"]) & 0xFFFF)
    end = len(img.rstrip(b"\0"))
    if relocs:
        end = max(end, max(relocs) + 2)
    end = (end + 15) & ~15
    img = img[:end]

    packed = open(src, "rb").read()
    cblp, cp, _, hp, minalloc = struct.unpack_from("<5H", packed, 2)
    psize = (cp - 1) * 512 + cblp - hp * 16 if cblp else cp * 512 - hp * 16
    total_paras = (psize + 15) // 16 + minalloc
    new_min = max(0, total_paras - end // 16)
    table = b"".join(struct.pack("<HH", o & 15, o >> 4) for o in relocs)
    hdr_len = (0x1C + len(table) + 511) & ~511
    fsize = hdr_len + len(img)
    h = struct.pack("<2s13H", b"MZ", fsize % 512, (fsize + 511) // 512, len(relocs),
                    hdr_len // 16, new_min, 0xFFFF, (ra["ss"] - ra["load"]) & 0xFFFF,
                    ra["sp"], 0, ra["ip"], (ra["cs"] - ra["load"]) & 0xFFFF, 0x1C, 0)
    open(out_exe, "wb").write((h + table).ljust(hdr_len, b"\0") + img)
    open(out_img, "wb").write(img)

    # round trip: DOS-loading the emitted EXE must equal the stub's output
    C = 0x1800
    mc, rc = run_stub(src, C)
    n = DosMachine(out_exe, verbose=False, psp_seg=C)
    got = bytes(n.uc.mem_read(rc["lo"], end))
    want = bytes(mc.uc.mem_read(rc["lo"], end))
    bad = [i for i in range(end) if got[i] != want[i]]
    assert not bad, f"round trip differs at {len(bad)} bytes, first {bad[0]:#x}"
    for reg, k in ((UC_X86_REG_CS, "cs"), (UC_X86_REG_IP, "ip"),
                   (UC_X86_REG_SS, "ss"), (UC_X86_REG_SP, "sp")):
        assert n.uc.reg_read(reg) == rc[k], k
    print(f"image {end:#x} bytes, {len(relocs)} relocations, "
          f"entry {ra['cs']-ra['load']:04x}:{ra['ip']:04x}, "
          f"stack {(ra['ss']-ra['load'])&0xFFFF:04x}:{ra['sp']:04x}, minalloc {new_min:#x}")
    print(f"round trip at third load segment: {end} bytes identical")

if __name__ == "__main__":
    main(*sys.argv[1:4])
