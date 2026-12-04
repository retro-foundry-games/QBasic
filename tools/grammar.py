#!/usr/bin/env python3
"""Extract the parser's keyword table and grammar bytecode from build/QBASIC.img.

Writes build/grammar.bin (raw bytes), build/grammar.txt (listing) and build/keywords.tsv. See docs/PARSER.md.
"""
import struct, sys, collections

img = open("build/QBASIC.img", "rb").read()
SEG = img[0x0203 * 16:0x0C14 * 16]
BASE, SUBRULES, NATIVES, LETTERS = 0x2DAE, 0x2CB0, 0x2CEA, 0x2C7E
N_SUB, N_NATIVE = 29, 49
DIRECT = {0x374D: "direct_374d", 0x377D: "direct_377d", 0x3784: "direct_3784"}
w = lambda o: struct.unpack_from("<H", SEG, o)[0]

# 0203:19e2
keywords = []
for letter in range(26):
    p = w(LETTERS + 2 * letter)
    ident, p = w(p), p + 2
    if keywords and ident != keywords[-1]["id"] + 1:
        print(f"letter {chr(65 + letter)}: no block (base id {ident})")
        continue
    while SEG[p]:
        b = SEG[p]; p += 1
        if b == 0xFF:
            extra, rest = SEG[p], SEG[p + 1]; p += 2
        else:
            extra, rest = b & 15, b >> 4
        name = chr(65 + letter) + SEG[p:p + rest].decode("latin1")
        p += rest
        data = SEG[p:p + extra]
        p += extra
        flags, q = (data[0], 1) if data else (0, 0)
        # entry layout: 0203:19e2, 0c35 (function), 3956-39eb (statement)
        k = dict(id=ident, name=name, flags=flags, op=None, function=None, selector=None, statements=[], raw=data)
        word = lambda: (struct.unpack_from("<H", data, q)[0], q + 2)
        def action(has_handler):
            global q
            rule, q = word()
            handler = arg = None
            if has_handler:
                handler, q = word()
                arg, q = word()
            return BASE + rule, handler, arg
        if flags & 0x80:
            k["op"] = data[q]; q += 1
        if flags & 0x40:
            k["function"] = action(flags & 0x10)
        if flags & 3:
            if flags & 3 != 1:
                k["selector"], q = word()
                while q < len(data):
                    k["statements"].append(action(flags & 8))
            else:
                k["statements"].append(action(flags & 8))
        k["unused"] = data[q:]
        keywords.append(k)
        ident += 1
# token ids below the keywords are characters, listed at 0203:24ea (read at 0203:3c6e)
by_id = {i: repr(chr(SEG[0x24EA + i]))[1:-1] for i in range(keywords[0]["id"])}
by_id.update({k["id"]: k["name"] for k in keywords})

subrules = [BASE + w(SUBRULES + 2 * i) for i in range(N_SUB)]
natives = [w(NATIVES + 2 * i) for i in range(N_NATIVE)]

# 0203:20db
def decode(p):
    """-> (length, kind, operand, success target or None)"""
    start, op = p, SEG[p]
    p += 1
    if op < 2:
        return 1, ("accept", "reject")[op], None, None
    if op == 2:
        return 2, "mark", SEG[p], None
    if op == 3:
        return 3, "emit", w(p), None
    if op >= 0xE0:
        op = ((op << 8 | SEG[p]) - 0xDF20) & 0xFFFF
        p += 1
    t = SEG[p]; p += 1
    if t < 0xE0:
        target = p + t - (0xE0 if t > 0x70 else 0)
    elif t == 0xFF:
        target = None                       # success accepts the rule
    else:
        target = ((t << 8 | SEG[p]) + 0x4DAE) & 0xFFFF
        p += 1
    if op == 4:
        return p - start, "jump", None, target
    if op < 5 + N_SUB:
        return p - start, "rule", op - 5, target
    if op < 5 + N_SUB + N_NATIVE:
        return p - start, "native", op - 5 - N_SUB, target
    return p - start, "token", op - 5 - N_SUB - N_NATIVE, target

roots = collections.defaultdict(list)
for i, a in enumerate(subrules):
    roots[a].append(f"rule{i:02d}")
for k in keywords:
    if k["function"]:
        roots[k["function"][0]].append(f"{k['name']} (function)")
    for i, (rule, _, _) in enumerate(k["statements"]):
        roots[rule].append(k["name"] + (f" (variant {i})" if k["selector"] else ""))
for a, n in DIRECT.items():
    roots[a].append(n)

nodes, todo = {}, list(roots)
while todo:
    p = todo.pop()
    while p not in nodes:
        n = decode(p)
        nodes[p] = n
        size, kind, _, target = n
        if target is not None:
            todo.append(target)
        if kind in ("accept", "reject", "jump"):
            break
        p += size

covered = collections.Counter()
for p, n in nodes.items():
    covered.update(range(p, p + n[0]))
overlap = sorted(o for o, c in covered.items() if c > 1)
lo, hi = min(covered), max(covered) + 1
gaps, p = [], lo
while p < hi:
    if p not in covered:
        q = p
        while q not in covered:
            q += 1
        gaps.append((p, q - p)); p = q
    else:
        p += 1
bad_tokens = sorted({n[2] for n in nodes.values() if n[1] == "token" and n[2] not in by_id})

def text(p):
    size, kind, v, target = nodes[p]
    to = "accept" if target is None else f"{target:04x}"
    if kind in ("accept", "reject"):
        return kind
    if kind == "mark":
        return f"mark {v}"
    if kind == "emit":
        return f"emit {v:04x}"
    if kind == "jump":
        return f"jump -> {to}"
    what = {"rule": lambda: f"rule{v:02d}", "native": lambda: f"native{v:02d} (0203:{natives[v]:04x})",
            "token": lambda: f"'{by_id.get(v, '?')}' (#{v})"}[kind]()
    return f"{what} -> {to}"

with open("build/grammar.bin", "wb") as f:
    f.write(SEG[lo:hi])
with open("build/grammar.txt", "w") as f:
    f.write(f"; grammar bytecode 0203:{lo:04x}-{hi:04x}, from QBASIC.EXE\n")
    for p in sorted(nodes):
        if p in roots:
            f.write(f"\n; {', '.join(roots[p])}\n")
        f.write(f"{p:04x}  {SEG[p:p + nodes[p][0]].hex(' '):<14} {text(p)}\n")
def act(a):
    if not a:
        return "-"
    rule, handler, arg = a
    return f"{rule:04x}" + ("" if handler is None else f"({handler:04x},{arg:04x})")
with open("build/keywords.tsv", "w") as f:
    f.write("id\tname\tflags\top\tfunction\tselector\tstatements\tdata\n")
    for k in sorted(keywords, key=lambda k: k["id"]):
        f.write("\t".join((str(k["id"]), k["name"], f"{k['flags']:02x}", "-" if k["op"] is None else str(k["op"]),
                           act(k["function"]), "-" if k["selector"] is None else f"{k['selector']:04x}",
                           " ".join(map(act, k["statements"])) or "-", k["raw"].hex())) + "\n")

ids = sorted(k["id"] for k in keywords)
print(f"keywords {len(keywords)}, ids {ids[0]}..{ids[-1]}, contiguous {ids == list(range(ids[0], ids[-1] + 1))}")
print("function rules", sum(bool(k["function"]) for k in keywords),
      "statement keywords", sum(bool(k["statements"]) for k in keywords),
      "with selector", sum(k["selector"] is not None for k in keywords),
      "operators", sum(k["op"] is not None for k in keywords),
      "entries with unparsed bytes", [k["name"] for k in keywords if k["unused"]])
print("flags", sorted(collections.Counter(k["flags"] for k in keywords).items()))
print(f"grammar 0203:{lo:04x}-{hi:04x} ({hi - lo} bytes), roots {len(roots)}, nodes {len(nodes)}")
print("kinds", dict(collections.Counter(n[1] for n in nodes.values())))
print("overlapping bytes", len(overlap), [hex(x) for x in overlap[:10]])
print("gaps", len(gaps), "bytes", sum(n for _, n in gaps), [(hex(a), n) for a, n in gaps[:12]])
print("unknown token ids", bad_tokens)
print("natives used", len({n[2] for n in nodes.values() if n[1] == "native"}), "rules used",
      len({n[2] for n in nodes.values() if n[1] == "rule"}))
