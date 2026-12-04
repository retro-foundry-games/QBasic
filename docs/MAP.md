# QBASIC.EXE map

No decompilation or reconstruction. Segment roles are inferred from interrupts and strings, not from reading routines.

## Files
| file | what |
|---|---|
| `QBASIC.EXE` | original, 194,309 bytes, sha256 `dbfd7e7d27fea72877c5332551889b3d3c46fc5b72d15e35e232ea611570a2cd` |
| `build/QBASIC.img` | unpacked load image, 253,008 bytes (`0x3dc50`), relocations relative to segment 0 |
| `build/QBASIC.unp.exe` | the same with a rebuilt MZ header |
| `docs/functions.tsv` | function inventory |
| `docs/tables.tsv` | dispatch tables and their targets |
| `tools/tables.py` | declared tables and the evidence for each bound |
| `build/codemap.txt` | mapper output: per-segment ints, call hubs, unreached blocks |

    uv run tools/unpack.py QBASIC.EXE build/QBASIC.unp.exe build/QBASIC.img
    uv run tools/codemap.py build/QBASIC.unp.exe docs/functions.tsv

## Unpacking
PKLITE (banner "Copr. 1990-92"). The stub was run under `dos_emulator`; 1,740 relocations were
recovered by diffing runs at two load segments. Entry `2258:3910`, stack `444d:0b00`, minalloc `0x738`.
DOS-loading the rebuilt EXE at a third segment matches the stub's output on all 253,008 bytes and on
CS:IP/SS:SP. The rebuilt EXE has not been run beyond loading. Header layout and minalloc are ours,
not the original linker's.

## Toolchain
Microsoft C style startup at the entry, DGROUP `3d16`, copyright 1987-1992. Far and near calls mixed
across several code segments. `bp` prologues are common in some segments and nearly absent in others,
which suggests compiled C alongside hand-written assembly. Compiler version not identified.

## Segments
cover = share of bytes reached by the walk. bp = share of functions starting `push bp; mov bp,sp`.

| seg | size | funcs | cover | bp | evidence | tentative role |
|---|--:|--:|--:|--:|---|---|
| 0000 | 7968 | 14 | 9% | 36% | DOS open/exec/exit; large data block at start | tables plus DOS support |
| 0203 | 41232 | 481 | 78% | 33% | keyword-like strings | BASIC parser / tokenizer |
| 0c14 | 35696 | 412 | 95% | 60% | file, drive, directory, mouse calls | editor / environment |
| 14cb | 768 | 2 | 95% | 50% | console output | unknown |
| 14fb | 54736 | 827 | 62% | 25% | video, keyboard, files, time; x87; 189 functions with indirect jumps | BASIC runtime / execution |
| 2258 | 19856 | 92 | 29% | 30% | entry point, memory and vector calls, heavy x87 | C startup and math |
| 2731 | 15664 | 208 | 65% | 4% | no interrupts | p-code to threaded-code compiler (`docs/COMPILER.md`) |
| 2b04 | 7008 | 36 | 21% | 6% | "INCLUDE: '" | unknown, likely assembly (source handling) |
| 2cba | 9072 | 47 | 60% | 4% | indirect jumps and switches | unknown, likely assembly |
| 2ef1 | 40336 | 350 | 96% | 76% | DOS files and directories, mouse, port I/O | editor UI |
| 38ca | 8592 | 69 | 65% | 46% | INT 10h, port I/O | screen / video |
| 3ae3 | 5808 | 38 | 100% | 84% | no interrupts | unknown, likely C |

Data: `01f20-02030` (segment value `1f2`), `3c4e0-3d160` (dialog and welcome text), DGROUP from
`3d160` (menu strings).

## Dispatch tables
Declared with their bounds in `tools/tables.py`, listed with targets in `docs/tables.tsv`
(`conflicting` = targets that fall inside another decoded instruction).

| table | into | entries | what indexes it | conflicting |
|---|---|--:|---|--:|
| `2731:1d78` | 2731 | 387 | token number; `2731:1a72` holds per-token data of the same length | 0 |
| `2258:35a8` | 14fb | 256 | a byte read from a stream, then a far jump | 31 |
| `0c14:0e43` | 0c14 | 88 | switch, `ax` <= 57h | 0 |
| `0203:2cea` | 0203 | 49 | `ax` - 1Dh | 6 |
| `2cba:0688`-`0768` | 2cba | 4-32 each | bit fields | 0 |
| `2ef1:6a23`, `2ef1:6a4f` | 2ef1 | 11, 9 | (key, handler) pairs | 0 |

The target segment of `2258:35a8` is inferred: its offsets reach 54664 and only `14fb` is that large.
That these tables serve a token compiler and a byte-code executor is a guess from their shape.

Some `2731:1d78` handlers have further jump vectors in the words just before them. Only those reached
through the first 64 table slots are seeded.

Near vectors in DGROUP (`DS:17ec`, `1975`, `1ec2`, `2458`) are followed where an immediate is stored
from the same code segment.

## Functions
2,576 candidates. `found_by` in the TSV gives the confidence:

| found_by | count | meaning |
|---|--:|---|
| entry, far, near | 1,985 | reached by a direct call |
| table | 443 | dispatch table target |
| vector | 12 | stored into a DGROUP vector |
| pointer | 16 | relocated far pointer in data pointing at a prologue |
| prologue? | 120 | byte-pattern guess, unreached otherwise (was 279) |

A row's `found_by` is the first way it was reached, which may be from inside a table target.
`callers` counts distinct direct call sites.

Total coverage is 174,215 of 246,736 code-segment bytes (70.6%).

## Corrections to the first pass
- Switch tables were read until a value looked invalid, running far past small tables. `2b04` showed
  92 functions and 69% cover from that; it is 36 and 21%.
- Five routines showed about 180 callers each. That counted every function sharing a code tail.

## Caveats
- 267 functions are flagged `overlap`, most in `14fb`. Not triaged.
- `bytes` counts reached instructions, so shared code is counted more than once.
- Many entries are probably labels inside one assembly routine. Table handlers especially.
- Tables with bound "run" in `docs/tables.tsv` have unproven lengths; `2cba:0768` is assumed.

## Still unresolved
- Far vectors filled at run time, mainly `2ef1` (`DS:2104`-`2220`) and the `lcall [bx+N]` records in `2ef1`/`38ca`.
- DGROUP near vectors with no immediate store, e.g. `14fb`'s `DS:230c`.
- `0203:1ab2` (`jmp [bx+1569h]`, segment of the table not established), `2cba:0010`, `2cba:0d2c`.
- Register-indirect calls and jumps (`call si`, `jmp cx`, `lodsw` then `call ax`).
- Large unreached blocks: `0000:0000`, `14fb:866d`, `0203:24e9`, `14fb:418c`, `2b04:0a73`, `2258:187d`.
  Some are probably data. Observing a run under the emulator would settle which.

## Open before any reconstruction
1. Record executed addresses and indirect targets from runs under `dos_emulator`.
2. Triage the `overlap` entries and the unreached blocks.
3. Identify the C runtime version by library signatures.
