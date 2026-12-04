# The QBasic parser

Segment `0203` of the unpacked EXE. Offsets below are in that segment.

It is a hand-written, table-driven top-down parser: an interpreter for compiled grammar bytecode, with a separate
operator-precedence parser for expressions.

The grammar is Microsoft's bytecode. We keep it unchanged and interpret it; no BASIC grammar is written by hand.

    uv run tools/grammar.py                                          # needs build/QBASIC.img
    uv run tools/capture_pcode.py build/game test/fixtures/pcode.json  # build/game holds the EXE and HLP

| output | what |
|---|---|
| `build/grammar.bin` | the bytecode, `2dae`-`392b`, byte for byte |
| `build/grammar.txt` | every node, with entry points |
| `build/keywords.tsv` | every keyword with its rules, handlers and raw data |

`build/` is not in git: these are copies of Microsoft's data and are regenerated from your EXE.

## Parts
| address | what |
|---|---|
| `1a7c` | tokenizer; fills a ring of 16-byte token records at `DS:72c2` |
| `19e2` | keyword lookup |
| `1d2d` | advance to the next token |
| `392c` onwards | statement dispatch |
| `20db` | grammar interpreter |
| `0b01` | expression parser (operator precedence, postfix output) |
| `3ae9` | append a p-code word |
| `3db4` | raise a syntax error |

## Token record
| offset | field |
|---|---|
| 0 | kind: 0 keyword or punctuation, 2 identifier, 3 string literal, 4 other character |
| 2 | position in the line |
| 4 | keyword or punctuation id |
| 6 | keyword flags |
| 8 | operator id, or `FFFF` |
| A | pointer to the keyword's rule data |

## Token ids
- 0-24: characters, `cs:24ea[id]`: `% & ! # $ " \ LF TAB ^ _ ' ( ) * + , - / : ; < = > ?`.
- 25-245: keywords, alphabetical.

## Keyword table
`cs:2c7e` holds one pointer per initial letter (none for Z). A block is a `u16` first id, then entries, then `00`:

    u8 (name length << 4 | data length)     or FF, u8 data length, u8 name length
    name without its first letter
    data

Ids count up through the block. Data:

| order | present when | field |
|---|---|---|
| 1 | any data | flags |
| 2 | flag 80 | operator id |
| 3 | flag 40 | function: rule; with flag 10 also handler, argument |
| 4 | flags & 3 = 1 | statement: rule; with flag 08 also handler, argument |
| 4 | flags & 3 = 2 or 3 | selector routine, then one such statement record per variant |

Rules are `u16` offsets from `2dae`; handlers are offsets in the segment. Flag 04 is the `$` form (`19e2`).
Flag 20 skips parsing the arguments when `DS:2da9` is set (`39ed`); what that byte means is not established.

## Grammar bytecode
A rule is a run of nodes, tried in order.

| first byte | node | length |
|---|---|---|
| `00` | accept | 1 |
| `01` | reject; a syntax error if a token was consumed since the rule began | 1 |
| `02 n` | mark: push the current output offset and `n` | 2 |
| `03 lo hi` | emit a p-code word | 3 |
| `04` and up | test, with a success target | 2-4 |

Test type: one byte below `E0`, otherwise two, `((b0 << 8) | b1) - DF20h`.

| type | test |
|---|---|
| `04` | none: jump |
| `05`-`21` | rule `type - 5`, pointers at `cs:2cb0` (29) |
| `22`-`52` | native routine `type - 22h`, pointers at `cs:2cea` (49) |
| `53` and up | token id `type - 53h` |

Success target, following the type:

| byte `t` | target |
|---|---|
| `00`-`70` | `t` bytes forward from the next node |
| `71`-`DF` | `E0h - t` bytes back from the next node |
| `E0`-`FE`, then `b` | `2dae + (((t << 8) | b) - E000h)` |
| `FF` | accept the rule |

If the test fails, the next node is tried. A rule or native routine can also return an error, which ends the rule.

### Example
`SWAP a, b`:

    340d  36 01     native20 -> 3410      a variable
    340f  01        reject
    3410  63 01     ',' -> 3413
    3412  01        reject
    3413  36 01     native20 -> 3416      another
    3415  01        reject
    3416  03 ed 00  emit 00ed
    3419  04 e9 8f  jump -> 373d

## Entry points
Keyword function and statement rules, the 29 shared rules, and three offsets passed directly to `20db`
(`374d`, `377d`, `3784`).

## Tokenizer tables
| where | what |
|---|---|
| `cs:1962` | character class: 0, 1 letter; 2 digit; 3 `.`; 4 end; 5 blank; 6 other; 7 `?`; 8 and up = token id + 8 |
| `cs:2503` | byte per punctuation id, read into the record's operator id |
| `DS:1569` | handler per class below 8 |

The parser's `DS` is `DGROUP` (image segment `3d16`). `DS:1569`, the precedence table `DS:14e0` and the operator
word table `DS:14b0` lie past its initialised part; `capture_pcode.py` reads them from the running program into
`build/parser_tables.json`.

## P-code
Captured from the original in `test/fixtures/pcode.json`, one line at a time. Each line is 16-bit words: a header,
the statement, then `0008`. The low 10 bits of an opcode word select the operation; the high 6 carry a small
operand. Expressions are postfix, and the store follows the value: `x = 1 + 2` is

    0000            header
    0564 0964       1, 2
    0100            +
    000c 002a       store to name 002a
    0008            end of line

| word | observed meaning |
|---|---|
| header | opcode 0; high bits = indent (`1000` = 4 columns) |
| `0164` + n<<10 | integer constant n, 0 to 10 |
| `0165 v` | integer constant |
| `0166 lo hi` | long constant |
| `0167 v` | `&H` constant |
| `016b`, `016c` | single (4 bytes), double (8 bytes), IEEE |
| `016d len bytes` | string constant, padded to an even length |
| `000b id`, `000c id` | load, store a name; high bits are the suffix (`04` = `%`, `14` = `$`) |
| `016e` | parentheses, kept in the output |
| `0100`, `0170`, `0177`, `0176`, `0178` | `+`, `*`, `-`, `^`, unary `-` |
| `0163`, `0101`, `0174` | `<`, `AND`, `NOT` |
| `0105` | `ABS` |
| `0095`, `0096` | `PRINT` item followed by `;` or another item, last item |
| `0097 len col text` | `'` comment |
| `0006`; `0007 col` | `:`; with the next statement more than two columns on |
| `008f`, `0090` | `SPC(`, `TAB(` |
| `0091`, `0092`, `0094`, `0093` | `PRINT`: leading `,`, leading `;`, item followed by `,`, end after a separator |
| `008a 007d` | `PRINT #n,` |
| `00ff` | `PRINT USING` format |
| `0057`, `0065` | `FOR ... STEP`, `NEXT` without a name |
| `005b label` | `GOTO` |
| `005d 0000` | `IF ... THEN` |
| `00d7`, `00ed ffff`, `009a` | `POKE`, `SWAP`, `BEEP` |
| `0056 ffff ffff` | `FOR` without `STEP` |
| `0066 ffff ffff` | `NEXT i` |

`ffff` words look like slots filled in later, which is not confirmed. The number after `000b`/`000c` is an offset
into the variable table (see below).

## Evidence
- Format of the tables and bytecode: from reading `19e2`, `20db`, `0b01` and the dispatcher.
- From the extraction: 221 keywords with contiguous ids and no unparsed data bytes. From 223 entry points,
  1,580 nodes cover all 2,941 bytes of `2dae`-`392b` with no overlap and no gap, and end where code begins.
- From running the original: 34 lines parsed, identical across two runs. Postfix order, and the words `GOTO`,
  `FOR`, `SWAP`, `POKE` and `BEEP` rules emit, appear as the grammar says. The interpreter's path through the
  rules has not been traced.
- 48 of the 49 native routines and 25 of the 29 shared rules are referenced by a node.

## Loading a file
A loaded file is parsed with `DS:157C` bit 0 clear (`1ed2`: `DS:2DA9` set or `DS:2D60` = 2). `0dd0` then writes the
name-table offset where a typed line has a variable-table offset, and no variable is created. That is why
`test/examples/*.json` and `test/fixtures/*.json` number variables differently. Labels, line numbers, TYPE and
field names are name-table offsets in both.

## Line and statement format
| word | meaning |
|---|---|
| `0004 0000 id` | label or line number at the start; `0005 0000 id gap` when the statement is further than one column on |
| `000e n id`, `000f`, `0010` | load, store, address of an array element; `8000` for a whole array |
| `0011`, `0012`, `0013 id` | load, store, address of a field |
| `0017` | the line took a `.` into a name; before `0008` |
| `0018` | a bound given without `TO` |
| `00a6 len+2 column text` | `DATA`; the text includes its terminator, stored as 0 |
| `00e3 len text`, `0097 len+2 column text` | `REM`, `'`; four or more of a byte are `0D count byte` (`3b56`) |

## Refused lines while loading
- A refused line stays in the code buffer as `indent, 000A, length + 2, column, text, 0008`; the final emit returns to
  `0203:868B`. Later odd-length text takes its pad byte from there, so every emit also writes the buffer.
- It leaves no procedure entry behind, and takes back any record-variable mark (name flag 8) it set.
- After parsing, the loader scans the line for a list of tokens (`2258:04D4`) and runs a handler for each. A line
  can be refused here, after its normal end-of-line emit (`0203:1F2D`). Transcribed: `END SUB`/`END FUNCTION`
  outside a procedure (`89CE`). Not transcribed: the other handlers.

Odd-length comment and DATA text is padded with whatever an earlier line left in the code buffer or the line
buffer. Both are modelled.

## TypeScript transcription
`src/core/parser/` follows the same algorithms over the same tables.

| transcribed | scope |
|---|---|
| `19e2`, `1a7c`, `1ba6` | keyword lookup, tokenizer, names and the `.` rules; not `GO TO` |
| `15da`, `170e`, `1596`, `1503`, `059d`, `0703` | `SUB`, `FUNCTION`, `DECLARE`, `DEF FN`, `CALL` |
| `2378`-`2385`, `07bf` | `LINE`'s `B`, `BF` |
| `1d2d`, `1d6b`, `1d86`, `1dbc` | token ring and rescanning |
| `20db` | all node types |
| `0b01`, `0ab2`, `0ae4`, `0c35`, `0cad` | expressions, function calls, constants |
| `392c`, `232c`-`2354` | dispatch and the four selectors |
| `1ed2`, `1e73`, `1dd2`, `1e36` | line start, labels, line end |
| `3a3f`, `3a44` | statement list |
| `23a7`, `3b27`, `3b56` | `'`, `REM`, `DATA`; not `$INCLUDE` |
| `121e`, `1024`, `1093`, `0dd0`, `0ec0`, `0f9a`, `1408` | variables, arrays, `AS`, fields, arguments, assignment |
| `0994`, `09fc`, `0976`, `095c`, `08e8` | `IF`, jump targets |
| `186a`, `2264`, `2201`, `2223`, `21e9`, `1825`, `0a84`, `0d4e`, `156a`, `1565` | other natives |
| `0510`, `0536`, `0737`, `075d`, `07b6`, `0808`, `084a`, `0892`-`0895`, `08a4`, `08db` | statement handlers |
| `5537`, `5515`, `578e` | name table |
| `4f61`, `4219`, `5789` | variable table, typed mode, module-level scalars only |

| not transcribed | |
|---|---|
| number scanning (`2258:0100`) | `number.ts`, written from captured p-code |
| the procedure table (`6181`, `6348`) | ids `00f8h` + `2ch` n in order of first mention, as captured |
| where the code buffer lies | observed values; throws past 29 procedures or a 266-word line |
| `46ee` default type in typed mode | always `SINGLE` |

| `105c`, `2022`, `2039`: declaration bookkeeping | omitted; they write nothing into a line's p-code as far as read |

Simplified rather than transcribed: buffer insertions and deletions (`14fb:021f`, `0271`, `02ad`) are array
splices.

Verified against the original: the typed sessions in `test/fixtures/`, the help examples (`node tools/coverage.ts`)
and `test/programs/`. All lines agree, except the mid-line snapshots described below.

Captures made before `tools/run_original.py` was fixed hold extra mid-line snapshots; the tests skip them.

## P-code evidence
- Format of the tables and bytecode: from reading `19e2`, `20db`, `0b01` and the dispatcher.
- From the extraction: 221 keywords with contiguous ids and no unparsed data bytes. From 223 entry points,
  1,580 nodes cover all 2,941 bytes of `2dae`-`392b` with no overlap and no gap.

## Errors
Messages are compressed in segment `0000` (`1a79`, `1aa7`: a Huffman tree at `0000`, characters at `009f`, one
pointer per code at `00ef`). `3d70`-`3dac` join "Expected: " items with " or ". For a syntax error `3db4` walks
the grammar from where it stood (`DS:1586`, `1588`) and `3dd3` lists what could have come; native routines have
their item codes at `cs:2d4c`. `src/core/parser/messages.ts` and `parser.ts` transcribe these.

## Loading
`load.ts` reads lines as `7b2d` does, with no length limit. A `_` the tokenizer meets while loading is replaced,
with all that follows it, by the next line (`1b56`, `7bcd`), and the scan goes on. `parseLine` takes the next
line through a callback. The first error of a line reads on to the end of the statement (`3d43`), so a `_` there still
takes the next line. `test/load/` holds captures of these cases. A number too big for a line number, or with a fraction, is a name label
(`092a`). `INPUT` of four or more variables leaves addresses in the code buffer in its extra words (`075d`,
`04e8`). Where the buffer lies is not transcribed: `edd8h` as observed, `e8d0h` once the procedure table exists.

## Symbol tables
Two tables. The name table has one entry per spelled name; the variable table has one per name and type, and its
offset is the number in p-code.

**Names** (`5537`, and `5515` for line numbers), own segment:

| offset | content |
|---|---|
| `00`-`3f` | 32 chain heads. Hash: first character, xor the second if the length is over 2, xor the last, `& 1Fh` |
| `40`-`4f` | 8 chain heads for line numbers, keyed on the two bytes of the value; entries have flag `02` |
| `52` | free pointer; `56h` before the first line |
| entry | `u16 next, u8 flags, u8 length, name`; compared ignoring case; `5789` sets flag `80` when bound |

**Variables** (`4f61` find, `4219` create), `DS:70ca`, length at `DS:70c8`:

| offset | content |
|---|---|
| `00`-`1f` | 16 chain heads, chosen by `name & 1Eh` |
| `20`-`23` | zero |
| entry | `u16 name, u16 link, u16 flags, value`; the id is the offset of the value |

Flags are `1000h | type`, plus `0200h` when the type came from a suffix. Types: 1 `INTEGER`, 2 `LONG`, 3 `SINGLE`,
4 `DOUBLE`, 5 `STRING`; values take 2, 4, 4, 8 and 4 bytes. New entries go at the tail of their chain.

The TypeScript tables equal the original's byte for byte at the end of each captured session.

## Not established
- How `ffff` slots are filled.
- Where the initial name-table free pointer (`56h`) comes from.
- How the editor turns p-code back into text (not read). `2731`, once guessed to be this, is the compiler:
  see `docs/COMPILER.md`.
- Compile-time checks made after parsing (for example, a string expression in `CONST`).
