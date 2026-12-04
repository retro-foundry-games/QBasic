#!/usr/bin/env python3
"""Recursive-descent function inventory of an unpacked MZ image. No decompilation."""
import struct, sys, re, collections, bisect
from capstone import Cs, CS_ARCH_X86, CS_MODE_16
sys.path.insert(0, __file__.rsplit("/", 1)[0])
from tables import TABLES, TWO_LEVEL

d = open(sys.argv[1], "rb").read()
nrel, hp = struct.unpack_from("<HH", d, 6)
ip0, cs0 = struct.unpack_from("<HH", d, 0x14)
img = d[hp * 16:]
rel = [o + s * 16 for o, s in (struct.unpack_from("<HH", d, 0x1C + 4 * i) for i in range(nrel))]
word = lambda a: struct.unpack_from("<H", img, a)[0]
md = Cs(CS_ARCH_X86, CS_MODE_16)

far_sites = [(r - 3, word(r), word(r - 2)) for r in rel if r >= 3 and img[r - 3] in (0x9A, 0xEA)]
code_segs = {s for _, s, _ in far_sites} | {cs0}
DGROUP = word(cs0 * 16 + ip0 + (0x391A - 0x3910) + 1) if img[cs0*16+ip0+10] == 0xBF else None
code_segs = sorted(code_segs - {DGROUP})
bounds = sorted(set(word(r) for r in rel) | {cs0})
def seg_end(s):
    i = bisect.bisect_right(bounds, s)
    return min(len(img), bounds[i] * 16 if i < len(bounds) else len(img))

def decode(a):
    """-> (length, mnemonic, operands); folds the x87 emulator interrupts."""
    b = img[a:a + 8]
    if len(b) > 1 and b[0] == 0xCD and 0x34 <= b[1] <= 0x3D:
        if b[1] == 0x3D:
            return 2, "fwait", ""
        if b[1] == 0x3C:
            x = bytes([0xD8 | (b[2] & 7)]) + b[3:]
            i = next(md.disasm(x, 0), None)
            return (i.size + 2, "fpu", "") if i else None
        i = next(md.disasm(bytes([0xD8 + b[1] - 0x34]) + b[2:], 0), None)
        return (i.size + 1, "fpu", "") if i else None
    i = next(md.disasm(b + img[a + 8:a + 15], a), None)
    return (i.size, i.mnemonic, i.op_str) if i else None

class Fn:
    def __init__(self, seg, off, how):
        self.seg, self.off, self.how = seg, off, how
        self.insns, self.calls, self.ints, self.ports = {}, set(), set(), 0
        self.ret, self.flags = set(), set()

funcs, todo = {}, collections.deque()
table_rows = []
def entries(seg, off, tseg, count, stride):
    q, out, i = seg * 16 + off, [], 0
    while count is None or i < count:
        v = word(q)
        ok = 0 < v < seg_end(tseg) - tseg * 16
        if count is None:
            if stride == 4:
                if word(q - 2) == 0: ok and out.append(v); break
            elif not ok or abs(v - off) > 0x1000: break
        if ok: out.append(v)
        q += stride; i += 1
    return out
switches = collections.defaultdict(list)
for seg, off, tseg, count, stride, kind, why in TABLES:
    if kind == "switch": switches[seg, off] = entries(seg, off, tseg, count, stride)
def add(seg, off, how):
    a = seg * 16 + off
    if seg in code_segs and a < seg_end(seg) and a not in funcs:
        funcs[a] = Fn(seg, off, how)
        todo.append(a)
    return a

def walk(a):
    f = funcs[a]
    base, end = f.seg * 16, seg_end(f.seg)
    work = [a]
    while work:
        p = work.pop()
        ah = None
        while base <= p < end and p not in f.insns:
            r = decode(p)
            if not r:
                f.flags.add("bad-decode"); break
            n, m, o = r
            f.insns[p] = n
            nxt = p + n
            imm = re.fullmatch(r"(0x[0-9a-f]+|\d+)", o)
            if m == "mov" and o.startswith("ah, "):
                ah = o[4:]
            elif m == "mov" and o.startswith("ax, 0x"):
                ah = hex(int(o[4:], 16) >> 8)
            if m in ("ret", "retf", "iret"):
                f.ret.add(m); break
            if img[p] in (0x9A, 0xEA):
                t = add(word(p + 3), word(p + 1), "far") if (p + 3) in relset else None
                if img[p] == 0x9A:
                    if t is not None: f.calls.add(t)
                else:
                    f.flags.add("far-jmp");
                    if t is not None: f.calls.add(t)
                    break
            elif m == "call":
                if imm:
                    t = (int(o, 0) - base) & 0xFFFF
                    # `push cs; call near` is a far call inside one segment
                    f.calls.add(add(f.seg, t, "near"))
                else:
                    f.flags.add("indirect-call")
            elif m == "jmp":
                if imm:
                    p = base + ((int(o, 0) - base) & 0xFFFF); continue
                t = re.fullmatch(r"word ptr cs:\[(?:bx|si|di)(?: ([+-]) (0x[0-9a-f]+|\d+))?\]", o)
                off = t and t.group(2) and (int(t.group(2), 0) * (-1 if t.group(1) == "-" else 1)) & 0xFFFF
                if t and (f.seg, off) in switches:
                    work.extend(base + v for v in switches[f.seg, off])
                    f.flags.add("switch")
                else:
                    f.flags.add("indirect-jmp")
                break
            elif m.startswith(("j", "loop")) and imm:
                work.append(base + ((int(o, 0) - base) & 0xFFFF))
            elif m == "int":
                v = int(o, 0)
                f.ints.add((v, ah if v in (0x10, 0x16, 0x21, 0x2F, 0x33) else None))
                if v == 0x20 or (v == 0x21 and ah == "0x4c"): break
            elif m in ("in", "out", "insb", "outsb"):
                f.ports += 1
            p = nxt

def drain():
    while todo:
        walk(todo.popleft())

relset = set(rel)
add(cs0, ip0, "entry")
for site, s, o in far_sites:
    add(s, o, "far")
drain()
n_call = len(funcs)
# relocated far pointers stored as data: vectors, callbacks, tables
for r in rel:
    if r >= 2 and word(r) in code_segs and img[r - 3] not in (0x9A, 0xEA):
        a = word(r) * 16 + word(r - 2)
        if a < len(img) and img[a:a + 3] == b"\x55\x8b\xec":
            add(word(r), word(r - 2), "pointer")
drain()
n_ptr = len(funcs) - n_call
# declared dispatch tables
for seg, off, tseg, count, stride, kind, why in TABLES:
    v = entries(seg, off, tseg, count, stride)
    if kind == "handlers":
        for x in v: add(tseg, x, "table")
    table_rows.append([f"{seg:04x}:{off:04x}", tseg, kind, v, why])
for seg, off, limit in TWO_LEVEL:
    v = []
    for i in range(limit):
        p = word(seg * 16 + off + 2 * i)
        if not 4 <= p < off: break
        v += [word(seg * 16 + p - 4), word(seg * 16 + p - 2)]
    v = [x for x in v if 0 < x < seg_end(seg) - seg * 16]
    for x in v: add(seg, x, "table")
    table_rows.append([f"{seg:04x}:{off:04x}", seg, "handlers", v, "two-level; run"])
drain()
# near vectors: `call/jmp word ptr [X]` fed by `mov word ptr [X], imm`
while True:
    used, stored = collections.defaultdict(set), collections.defaultdict(set)
    for f in list(funcs.values()):
        for p in f.insns:
            r = decode(p)
            m = r[1] in ("call", "jmp") and re.fullmatch(r"word ptr (?:[cs]s:)?\[(0x[0-9a-f]+)\]", r[2])
            if m: used[int(m[1], 16)].add(f.seg)
            m = r[1] == "mov" and re.fullmatch(r"word ptr (?:[cs]s:)?\[(0x[0-9a-f]+)\], (0x[0-9a-f]+)", r[2])
            if m: stored[int(m[1], 16)].add((f.seg, int(m[2], 16)))
    before = len(funcs)
    vectors = collections.defaultdict(set)
    for x, segs in used.items():
        for sseg, v in stored.get(x, ()):
            # only when the store and the use share a code segment
            if sseg in segs and v > 0x20:
                add(sseg, v, "vector"); vectors[sseg, x].add(v)
    drain()
    if len(funcs) == before: break
for (s_, x), v in sorted(vectors.items()):
    table_rows.append([f"DS:{x:04x}", s_, "vector", sorted(v), "immediate stores"])
n_tab = len(funcs) - n_call - n_ptr
# heuristic: unreached `push bp; mov bp,sp`
covered = set()
for f in funcs.values():
    for p, n in f.insns.items(): covered.update(range(p, p + n))
for s in code_segs:
    for m in re.finditer(rb"\x55\x8b\xec", img[s * 16:seg_end(s)]):
        a = s * 16 + m.start()
        if a not in covered:
            add(s, m.start(), "prologue?"); drain()
            for f in [funcs[a]] if a in funcs else []:
                for p, n in f.insns.items(): covered.update(range(p, p + n))
covered = set()
for f in funcs.values():
    for p, n in f.insns.items(): covered.update(range(p, p + n))

# sanity: instructions that two walks decode at conflicting boundaries
starts = {}
for f in funcs.values(): starts.update(f.insns)
bad = {a for a, f in funcs.items() if any(q in starts for p, n in f.insns.items() for q in range(p + 1, p + n))}
by = collections.Counter(funcs[a].how for a in bad)
print("functions with overlapping decodes:", len(bad), dict(by), "of", dict(collections.Counter(f.how for f in funcs.values())))
for a in bad: funcs[a].flags.add("overlap")

sites = {}
for f in funcs.values():
    base = f.seg * 16
    for p in f.insns:
        r = decode(p)
        if img[p] == 0x9A and p + 3 in relset:
            sites[p] = word(p + 3) * 16 + word(p + 1)
        elif r[1] == "call" and r[2].startswith(("0x", "1", "2", "3", "4", "5", "6", "7", "8", "9")) and ":" not in r[2]:
            sites[p] = base + ((int(r[2], 0) - base) & 0xFFFF)
callers = collections.Counter(sites.values())
def name(a):
    f = funcs[a]; return f"{f.seg:04x}:{f.off:04x}"
INT = lambda i: f"{i[0]:02x}h" + (f"/{i[1]}" if i[1] else "")

with open(sys.argv[2], "w") as o:
    o.write("addr\timage\tfound_by\tinsns\tbytes\treturns\tcallers\tcallees\tprologue\tints\tport_io\tflags\n")
    for a in sorted(funcs):
        f = funcs[a]
        o.write("\t".join(map(str, (name(a), f"{a:05x}", f.how, len(f.insns), sum(f.insns.values()),
            ",".join(sorted(f.ret)) or "-", callers[a], len(f.calls),
            "bp" if img[a:a+3] == b"\x55\x8b\xec" else "-",
            ",".join(sorted(map(INT, f.ints))) or "-", f.ports, ",".join(sorted(f.flags)) or "-"))) + "\n")

print(f"image {len(img)} bytes, DGROUP {DGROUP and hex(DGROUP)}, {len(code_segs)} code segments")
print(f"functions {len(funcs)}: call graph {n_call}, +data pointers {n_ptr}, +tables/vectors {n_tab}, +prologue sweep {len(funcs)-n_call-n_ptr-n_tab}")
print("seg  image_range    size  funcs  cover  bp%  retf% fpu  ints / ports / flags")
for s in code_segs:
    lo, hi = s * 16, seg_end(s)
    fs = [f for a, f in funcs.items() if f.seg == s]
    c = sum(1 for p in range(lo, hi) if p in covered)
    ints = sorted({INT(i) for f in fs for i in f.ints})
    fl = collections.Counter(x for f in fs for x in f.flags)
    fpu = len(re.findall(rb"\xcd[\x34-\x3d]", img[lo:hi]))
    print(f"{s:04x} {lo:05x}-{hi:05x} {hi-lo:6d} {len(fs):5d} {100*c/max(1,hi-lo):5.1f}% "
          f"{100*sum(img[f.seg*16+f.off:f.seg*16+f.off+3]==b'\x55\x8b\xec' for f in fs)/max(1,len(fs)):3.0f} "
          f"{100*sum('retf' in f.ret for f in fs)/max(1,len(fs)):4.0f} {fpu:4d}  "
          f"{' '.join(ints)} | io={sum(f.ports for f in fs)} | {dict(fl)}")
    ss = [m.group().decode() for m in re.finditer(rb"[A-Za-z][ -~]{7,}", img[lo:hi])
          if " " in m.group().decode()][:4]
    if ss: print("      strings:", ss)
print("most called:", [(name(a), n) for a, n in callers.most_common(12) if a in funcs])
gaps, start = [], None
for s in code_segs:
    p = s * 16
    while p < seg_end(s):
        if p not in covered:
            q = p
            while q < seg_end(s) and q not in covered: q += 1
            gaps.append((q - p, s, p - s * 16)); p = q
        else: p += 1
print("largest unreached:", [(f"{s:04x}:{o:04x}", n) for n, s, o in sorted(gaps, reverse=True)[:15]])
print("all segment values:", [hex(x) for x in bounds])


starts = set()
for f in funcs.values(): starts.update(f.insns)
inside = {q for f in funcs.values() for p, n in f.insns.items() for q in range(p + 1, p + n)}
with open(sys.argv[2].replace("functions", "tables"), "w") as o:
    o.write("table\ttarget_seg\tkind\tentries\tdistinct\tconflicting\tbound\ttargets\n")
    for t, ts, kind, v, why in table_rows:
        u = sorted(set(v))
        bad_n = sum(ts * 16 + x in inside for x in u)
        o.write(f"{t}\t{ts:04x}\t{kind}\t{len(v)}\t{len(u)}\t{bad_n}\t{why}\t{' '.join(f'{x:04x}' for x in v)}\n")
total = sum(seg_end(s) - s * 16 for s in code_segs)
got = {q for f in funcs.values() for p, n in f.insns.items() for q in range(p, p + n)}
print(f"total coverage {len(got)}/{total} = {100*len(got)/total:.1f}%")
print("found_by:", dict(collections.Counter(f.how for f in funcs.values())))
