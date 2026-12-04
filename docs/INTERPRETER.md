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
| `graphics.ts` | the picture |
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
`graphics.ts` draws one attribute per pixel for `SCREEN` 1, 2, 7, 8 and 9; `runProgram` returns it as `picture`.

Transcribed from segment `14fb`: line clipping (`3d57`, `6914`, `3db4`), the order of a box's sides (`3cc7`), and
Bresenham with the style word (`3e67`, `44c4`; the error term starts at `4*minor - major`). Written from
captures and documentation: `PSET`, `PRESET`, `POINT`, `VIEW`, `WINDOW`, `PMAP`, `CLS`, `PALETTE`, `PCOPY`, `COLOR`,
`BF`.

    uv run tools/capture_screen.py FILE.bas OUT.json

records the original's video memory; `test/screens.test.ts` compares. Captured: modes 1, 7 and 9. Modes 12 and 13
raise "Illegal function call" under the emulator, and 2 and 8 have no capture.

- `PRINT` does not draw characters into the picture, so `POINT` cannot see text.
- `PMAP` 2 and 3 can differ from the original in the seventh digit.
- Pages other than the visible one, and the palette, are not compared.

## The host's side
`Host.ports` (`INP`, `OUT`, `WAIT`), `Host.memory` (`PEEK`, `POKE`, `BSAVE`, `BLOAD` outside text video memory),
`Host.shell`, `Host.open` (`COM` and other devices, `IOCTL`), `Host.print`. Without them these statements throw.
Memory in BASIC's own data segment (no `DEF SEG`) and graphics video memory are not modelled.

## Emulator corrections
`tools/qbasic_fixed.py` runs `run_original.py` with seeks past the end of a file honoured. Of the captures that
open files, only the `038` and `048` examples change: `Data:  0` becomes `Data:  2`, which is what we print.

## Not implemented
These throw `NotTranscribed`: `CIRCLE`, `PAINT`, `DRAW`, graphics `GET` and `PUT`, 
`SCREEN` modes other than 0, 1, 2, 7, 8, 9; `COLOR` in `SCREEN` 1; `FRE`, `VARPTR`, `VARSEG`, `VARPTR$`, `SADD`,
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
