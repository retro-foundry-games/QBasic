"""Dispatch tables read by the code: (code seg, table offset, target seg, count, stride, kind, bound).

kind: switch = targets belong to the dispatching function; handlers = each target is its own routine.
count None = read until an entry leaves the segment; those bounds are weaker.
"""
S, H = "switch", "handlers"
TABLES = [
    (0x0203, 0x05FA, 0x0203, 6,    2, S, "entries end where values stop being offsets"),
    (0x0203, 0x8A98, 0x0203, None, 2, S, "run"),
    (0x0203, 0x8C0F, 0x0203, None, 2, S, "run"),
    (0x0203, 0x984F, 0x0203, 8,    2, S, "run"),
    (0x0203, 0x98EA, 0x0203, 5,    2, S, "cmp dl,4"),
    (0x0203, 0x2CEA, 0x0203, 0x31, 2, H, "cmp ax,31h"),
    (0x0C14, 0x0E43, 0x0C14, 0x58, 2, S, "cmp ax,57h"),
    (0x0C14, 0x5FA1, 0x0C14, 0x11, 2, S, "cmp ax,10h"),
    (0x0C14, 0x74E6, 0x0C14, 0x0B, 2, H, "cmp bx,0Bh"),
    (0x0C14, 0x05A8, 0x0C14, 6,    2, H, "bit loop; code follows entry 6"),
    (0x14CB, 0x0011, 0x14CB, None, 2, S, "run"),
    (0x14FB, 0xA309, 0x14FB, 2,    2, S, "cmp bx,2"),
    (0x14FB, 0xC920, 0x14FB, 11,   2, S, "al<=0Ah; zero entry skipped"),
    (0x14FB, 0x707F, 0x14FB, 6,    2, H, "cmp al,6"),
    (0x14FB, 0x3108, 0x14FB, 4,    2, H, "cmp si,4"),
    (0x14FB, 0x318B, 0x14FB, 11,   3, H, "3-byte records up to 31ABh"),
    (0x2258, 0x35A8, 0x14FB, 256,  2, H, "byte index; far ptr, segment from range 187..54664"),
    (0x2258, 0x3DB4, 0x2258, 2,    2, H, "two plausible entries"),
    (0x2731, 0x1D78, 0x2731, 387,  2, H, "token index; same length as the per-token data at 1A72h"),
    (0x2B04, 0x0A74, 0x2B04, 4,    2, S, "and ah,3"),
    (0x2CBA, 0x0A3D, 0x2CBA, 4,    2, S, "and bx,3"),
    (0x2CBA, 0x0688, 0x2CBA, 32,   2, S, "and bx,1Fh"),
    *[(0x2CBA, t, 0x2CBA, 8, 2, H, "and bx,0Eh") for t in (0x06C8, 0x06D8, 0x06E8)],
    *[(0x2CBA, t, 0x2CBA, 4, 2, S, "and bx,6") for t in (0x06F8, 0x0700, 0x0708, 0x0710)],
    *[(0x2CBA, t, 0x2CBA, 8, 2, S, "and bx,0Eh") for t in (0x0718, 0x0728, 0x0738)],
    (0x2CBA, 0x0748, 0x2CBA, 16,   2, S, "ends at next table"),
    (0x2CBA, 0x0768, 0x2CBA, 4,    2, S, "assumed"),
    (0x2EF1, 0x3B91, 0x2EF1, 14,   2, S, "cmp ax,0Dh"),
    (0x2EF1, 0x6A23, 0x2EF1, None, 4, H, "(key,handler) pairs from 6A21h, zero key ends"),
    (0x2EF1, 0x6A4F, 0x2EF1, None, 4, H, "(key,handler) pairs from 6A4Dh, zero key ends"),
    (0x3AE3, 0x1428, 0x3AE3, 10,   2, S, "run"),
]
# (code seg, table of descriptor pointers, limit): handlers are the words at d-4 and d-2
TWO_LEVEL = [(0x2731, 0x1D78, 64)]
