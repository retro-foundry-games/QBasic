# The compile step

Between p-code and execution. First look: from one small program run under `dos_emulator` and a little disassembly.
Offsets are `segment:offset` in the unpacked EXE.

## What happens on F5
1. **Binding.** The stored program stays p-code. Variable operands change from name-table offsets to
   variable-table offsets (`0056` to `002a` for the first variable of a loaded file).
2. **Compile.** Segment `2731` turns p-code into **threaded code** in a separate segment.
3. **Execute.** Each word of the threaded code is the offset of a handler in segment `2258`; operands follow it.
   A handler ends by fetching the next word, `lodsw es:` / `jmp ax` (`2258:2899`, shared exit `2258:286a`).
   Values are passed on the machine stack.

## The compiler loop (`2731:3837`)
    lodsw es:[si]            ; next p-code word
    and   ax, 3FFh           ; token
    al    = cs:[token + 4]   ; per-token flags
    dx    = cs:[1A72h + 2*token]
    jmp   cs:[1D78h + 2*token]

387 tokens, 110 distinct routines. `1A72h` holds a handler address for simple tokens (`29E0h` for a line header).
For operators and variables it holds something else, from which the routine picks a handler by type.

## Example
`x = 1 + 2 * 3 : y = x - 4 : PRINT y` (three lines), threaded code:

| words | handler does |
|---|---|
| `29e0` | start of a line |
| `233d`, `2347`, `234d` | push integer 1, 2, 3 |
| `23e4` | integer multiply, with overflow check |
| `23cc` | integer add |
| `1375` | convert integer to single |
| `1bed 002a` | store single into the variable at `002a` |
| `29e0` `1a79 002a` | line; load single `x` |
| `2301` | push the single constant 4 |
| `2634` | subtract (x87 emulator interrupt) |
| `1bed 0034`, `29e0`, `1a79 0034` | store `y`; line; load `y` |
| `2c30 1035 1032` | print item ending the line; end |

So types are settled at compile time: integer arithmetic stays integer until a conversion the compiler inserts.
Small constants have a handler each. No constant folding happened here.

The handler descriptions other than `23e4`, `23cc`, `233d`-`234d` and `1bed` are inferred from their position.

## Not established
- Where the compiled segment is chosen and how it is laid out; jump targets and the p-code `ffff` slots.
- What the words after the last statement (`1035 1032`) are.
- How handlers in segment `14FB` are reached (a far jump through `DS:1848` is one way).
- The roles of the per-token flags and of `DS:17EC`, which routines use as a continuation vector.

## Plan
1. Transcribe the compiler (`2731`) and compare its output word for word with the original's, for the captured
   programs. This needs no program output.
2. Then transcribe the `2258` and `14FB` handlers, replacing `src/core/exec` piece by piece.
