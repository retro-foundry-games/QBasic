#!/usr/bin/env python3
"""Type BASIC lines into the original's editor and record what its parser produces.

    uv run tools/capture_pcode.py GAMEDIR OUT.json [lines|stress|more]

Also writes build/parser_tables.json.
"""
import json, struct, sys
from unicorn import UC_HOOK_CODE
from unicorn.x86_const import UC_X86_REG_AX, UC_X86_REG_DS, UC_X86_REG_SP, UC_X86_REG_SS
from qbasic_machine import QBasic, type_text

LINES = [
    "x = 1", "x = 2", "x = 1 + 2", "x = 1 + 2 * 3", "x = (1 + 2) * 3", "x = a - b - c", "x = a ^ b ^ c",
    "x = -a", "x = y", "y = x", 'x$ = "hi"', "x = 100000", "x = 1.5", "x% = 7",
    "swap a, b", "goto 10", "beep", "print x", "print x; y", "poke 1, 2",
    "x = 10", "x = 11", "x = 1000", "x = &hff", "x = 2.5#", "x = a < b", "x = not a and b",
    'x$ = "abc"', "    x = 1", "' note", "for i = 1 to 10", "next i", "if x then beep", "x = abs(y)",
]

# a second session that crowds the symbol tables: collisions, every suffix, case changes, repeats
NAMES = ["aa", "ab", "ba", "abc", "acb", "a1", "q", "qq", "longervariablename", "total", "Total", "TOTAL",
         "x", "x%", "x&", "x!", "x#", "x$", "X%", "n01", "n02", "n03", "n04", "n05", "n06", "n07", "n08", "n09",
         "n10", "n11", "n12", "n13", "n14", "n15", "n16", "n17", "p", "r", "s", "t", "u", "v", "w", "z"]
STRESS = [f'{n} = "s"' if n.endswith("$") else f"{n} = 1" for n in NAMES] + [
    "aa = ab + ba * abc", "x# = x% + x& + total", "z = n01 + n17 + longervariablename", "TOTAL = Total + total",
]

# variations on the statements, none used while writing the transcription
MORE = [
    "goto 100", "goto 10", "goto 1000", "swap x, y", "swap a$, b$", "swap n%, m%", "print", "print a, b", "print a;",
    "print a,", "print a b", "print x + 1; \"s\"", "print ,", "print ; x", "print #1, x", "print tab(3); x",
    "print spc(2); x;", 'print using "##"; x', "for k = 1 to 10 step 2", "for j% = a to b * 2", "next", "next k",
    "next j, k", "if a < b then x = 1", "if x = 1 then goto 10", "if a and b then print a; b", "' $ not first",
    "x = 1 ' trailing", "poke a + 1, 255", "x = abs(-a) + abs(b - 1)", "x = a <= b", "x = a >= b", "x = a <> b",
    'x$ = "a" + b$', "x = -(a + b) * -c", "x = a mod b \\ c", "x = a or b xor c eqv d imp e",
    "x = 1 : y = 2", "beep:beep", "a = 1 :     b = 2", "beep    : beep", "print x: print", "print x;:beep",
    "if x then beep: poke 1, 2", "beep : ' end", "swap a, b : goto 10 : print",
]

SEG = 0x0203
session = (sys.argv[3:] or ["lines"])[0]
LINES = {"lines": LINES, "stress": STRESS, "more": MORE}[session]
steps = ["\x1b"] + LINES
results, snapshots, state = [], [], {"ds": None}
state["line"] = None

def idle(m):
    if state["line"] is not None:
        # the Enter also parses the new empty line; keep the last non-empty one
        full = [x for x in snapshots if x["pcode"] != ["0000"]]
        got = full[-1] if full else None
        results.append({"typed": state["line"], "seen": got and got["seen"],
                        "pcode": got and got["pcode"] + ["0008"]})
        print(f"{state['line']!r:22} {got and ' '.join(results[-1]['pcode'])}", flush=True)
    if not steps and state["ds"] is not None:
        ds = state["ds"] * 16
        es = m.word(ds + 0x70D8) * 16
        base, used = m.word(ds + 0x70CA), m.word(ds + 0x70C8)
        state["symbols"] = {"names": bytes(m.uc.mem_read(es, m.word(es + 0x52))).hex(),
                            "variables": bytes(m.uc.mem_read(ds + base, used)).hex()}
    if not steps:
        m.finished = "captured"
        return
    step = steps.pop(0)
    snapshots.clear()
    if step == "\x1b":
        type_text(m, step)
        state["line"] = None
    else:
        type_text(m, step + "\r")
        state["line"] = step

def on_emit(uc, address, size, m):
    state["ds"] = uc.reg_read(UC_X86_REG_DS)
    if uc.reg_read(UC_X86_REG_AX) != 0x0008:
        return
    # only the end-of-line emit returns to 0203:1F2D; any other 8 is data
    sp = uc.reg_read(UC_X86_REG_SS) * 16 + uc.reg_read(UC_X86_REG_SP)
    if bytes(uc.mem_read(sp, 2)) != b"\x2d\x1f":
        return
    base = state["ds"] * 16
    start, ptr = m.word(base + 0x7236), m.word(base + 0x723A)
    code = bytes(uc.mem_read(base + start, max(0, ptr - start)))
    text = bytes(uc.mem_read(base + m.word(base + 0x7210), 80)).split(b"\0")[0]
    snapshots.append({"seen": text.decode("latin1"), "pcode": [f"{w:04x}" for (w,) in struct.iter_unpack("<H", code)]})

game, out = sys.argv[1], sys.argv[2]
m = QBasic(game, idle, max_insns=2_000_000_000)
m.word = lambda a: struct.unpack("<H", m.uc.mem_read(a, 2))[0]
load = m.psp_seg + 0x10
emit = (load + SEG) * 16 + 0x3AE9
m.uc.hook_add(UC_HOOK_CODE, on_emit, m, emit, emit)
m.run()
ds = state["ds"]
print("finished:", m.finished, "lines", len(results), "parser DS", ds and f"{ds:04x} (image segment {ds - load:04x})")
# tables the program builds in its data segment
tables = {name: bytes(m.uc.mem_read(ds * 16 + off, size)).hex() for name, off, size in (
    ("operator_precedence", 0x14E0, 24), ("operator_words", 0x14B0, 48), ("lexer_jumps", 0x1569, 16), ("constant_words", 0x153A, 16), ("constant_sizes", 0x154A, 8))}
json.dump(tables, open("build/parser_tables.json", "w"), indent=1)
json.dump({"parser_ds_image_segment": ds - load, "lines": results, **state.get("symbols", {})}, open(out, "w"), indent=1)
