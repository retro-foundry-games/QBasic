# The interpreter

`src/core/exec/`, entered through `runProgram` in `src/core/run.ts`.

**Not transcribed.** The original compiles p-code to threaded code in segment `14fb` and runs that, with number
conversion in `2258`. None of it was read. The interpreter executes the parser's p-code directly, and its
behaviour comes from captured output, documented QBasic behaviour and, for `RND`, knowledge of the generator.
Matching output is evidence for the cases captured and nothing more.

## Parts
| file | what |
|---|---|
| `decode.ts` | p-code words to operations |
| `link.ts` | procedures, labels, `DATA`, `TYPE`s, variable types and scopes, block ends |
| `machine.ts` | statements and functions; a postfix stack machine, procedures, `ON ERROR`, events |
| `values.ts` | types, conversion, number formatting, errors, `MKx$`/`CVx`, MBF |
| `stream.ts` | `PRINT`'s zones, `TAB`, `SPC`, wrapping |
| `using.ts` | `PRINT USING` |
| `files.ts` | files, directories and devices in memory |
| `graphics.ts`, `draw.ts` | the picture |
| `host.ts` | clock, keys, typed lines, printer |

## How a run ends
`runProgram` returns `ending`: `end`, `error` (code, message, line), `step limit` or `waiting for input`. Anything
not implemented throws `NotTranscribed`. An error found before the run has code 0.

## Observed behaviour relied on
| | |
|---|---|
| a `SINGLE` expression | keeps extended precision until stored or printed |
| `LONG` with `SINGLE`; `/` and `^` with `LONG` | `DOUBLE` |
| scientific notation | when the exponent reaches 7 (16) or more than 7 (16) places would follow the point |
| an exact half in the last printed digit | up for `SINGLE`, down for `DOUBLE` |
| `RND` | `x = (x * FD43FDh + C39EC3h) mod 2^24`, from `50000h` |

## Coverage
    node tools/index_coverage.ts -v

lists each entry of the help index as verified, runs, parses or none, from the programs in `test/programs/` and
`test/examples/`.

## Differences from the captures
These come from the machine the captures ran on:
- `PRINT` does not move its cursor, so `POS`, `CSRLIN` and `SCREEN()` do not see it. We move it.
- `INKEY$` returns a character (10) with nothing typed. We return `""`.
- Seeking past the end of a file does not extend it, so `LOF` and later `GET`s of random files differ.
- `NAME`, `MKDIR`, `ENVIRON` and setting `DATE$` or `TIME$` fail there.
- The clock, which also changes `RANDOMIZE TIMER`.

With no printer in the host, `LPRINT` raises "Device fault".

## Graphics
`graphics.ts` and `draw.ts` draw one attribute per pixel for `SCREEN` 1, 2, 7, 8, 9, 11, 12 and 13;
`runProgram` returns it as `picture`. `SCREEN` 3-6 and 10 raise "Illegal function call" as on a colour VGA.

| transcribed (segment `14fb`) | |
|---|---|
| `3d57`, `6914`, `3db4` | line clipping |
| `3e67`, `44c4`, `3cc7` | Bresenham with the style word (error starts at `4*minor - major`); the order of a box's sides |
| `1b46`, `1adb`, `1c69`, `1cea`-`1e1a` | `CIRCLE`: aspect, arcs, radius lines; `cos`/`sin` are JavaScript's, not the original's x87 |
| `2094`, `20c8`, `21f6`, `2224`, `2252`, `2156`, `2169` | `DRAW`: directions, `S`, `A`/`TA`, sub-pixel position, `B`, `N` |

| not transcribed; from captures and documentation | |
|---|---|
| `PAINT` | a 4-connected fill. The original's span routine was not read; the background argument is ignored |
| `GET`, `PUT` | image layout checked by printing the array |
| `PSET`, `POINT`, `VIEW`, `WINDOW`, `PMAP`, `BF`, `CLS`, `COLOR`, `PALETTE`, `PCOPY`, text and scrolling | |
| reading of `DRAW`'s numbers | |

`test/screens/` holds captures of the original's video memory, made with `tools/capture_screen.py`;
`test/screens.test.ts` compares every pixel, with nothing masked.

**What the captures rest on.** `tools/capture_screen.py` uses `tools/qbasic_vga.py`, which adds to `dos_emulator`:
the console flags on handles 0-2 (so the original draws text itself), `INT 10h AH=1Bh` (so `SCREEN` 11-13 are
legal), and character drawing and scrolling in graphics modes. So:
- all text and scrolling comparisons rest on that code, not on a real BIOS;
- `SCREEN` 11, 12 and 13 captures exist only because of it;
- glyphs are made up. Text positions and colours are checked; shapes are not.

**Font.** Glyphs belong to the video ROM and come from `Host.font`. Without it, text is not drawn into the
picture and `picture.textMissing` is true.

- The palette and non-visible pages are not compared.
- `CIRCLE` and `PAINT` beyond the captured cases rest on the transcription, or for `PAINT` on nothing.
- `VARPTR$` returns an opaque value that only `DRAW` can follow; its bytes are refused.

## The graphics help examples
    uv run tools/capture_examples.py        # into test/examples/screens/, out of git
    node tools/graphics_examples.ts         # one row per example

`test/graphics_examples.test.ts` (part of `npm test`) compares each one and skips, with the reason, what cannot be
compared. Capture points: program end; typed lines for `INPUT`; a key on the 40th (`082`) or 25th (`086`) `INKEY$`.
In graphics modes the screen is taken just before QBasic blanks the bottom row for its message.

## The host's side
`Host.ports` (`INP`, `OUT`, `WAIT`), `Host.memory` (`PEEK`, `POKE`, `BSAVE`, `BLOAD` outside text video memory),
`Host.shell`, `Host.open` (`COM` and other devices, `IOCTL`), `Host.print`. Without them these statements throw.
Memory in BASIC's own data segment (no `DEF SEG`) and graphics video memory are not modelled.

## Emulator corrections
`tools/qbasic_fixed.py` runs `run_original.py` with seeks past the end of a file honoured. Of the captures that
open files, only the `038` and `048` examples change: `Data:  0` becomes `Data:  2`, which is what we print.

## Not implemented
These throw `NotTranscribed`: 
`FRE`, `VARPTR`, `VARSEG`, the bytes of `VARPTR$`, `SADD`,
`SETMEM`, `CALL ABSOLUTE`; `FILES`; arrays in `COMMON`; `SEG`/`BYVAL` parameters; `UEVENT`, `SIGNAL`; procedure
recursion deeper than 200.

## Accepted but not like the original
- `ON COM`, `ON PEN`, `ON PLAY`, `ON STRIG` never fire: there are no such devices. `ON KEY` fires only through
  `Host.trappedKey`.
- `BEEP`, `SOUND`, `PLAY`, `SLEEP`, `TRON`, `TROFF`, `KEY ON/OFF`, `LOCK`, `UNLOCK` do nothing. `PLAY` strings are
  not checked.
- `PEN`, `STICK`, `STRIG`, `PLAY()`, `ERDEV` return 0.
- `ACCESS` and `LOCK` clauses of `OPEN` are ignored.
- Keyboard `INPUT`'s echo and "Redo from start" are not captured from the original.
- Compile errors the original reports before running are mostly not detected.

A run stops after 2,000,000 operations per program.
