# QBASIC.HLP and the help engine

Addresses are in segment `3ae3` of the unpacked EXE.

## File
| offset | size | field |
|---|---|---|
| 00 | 2 | `LN` |
| 02 | 2 | version (2) |
| 04 | 2 | flags; bit 0 = case-sensitive context names |
| 06 | 1 | control character (`:`) |
| 08 | 2 | topics (366) |
| 0A | 2 | context strings (517) |
| 0C | 2 | width (78) |
| 10 | 14 | file name |
| 22 | 9x4 | section offsets: topic index, context strings, context map, keywords, Huffman tree, topic data, two unused, file size |

- Topic index: `topics + 1` dwords.
- Context map: one word per context string, giving its topic.
- Keywords: 1,024 length-prefixed strings.
- Huffman tree: words. Bit 15 set = leaf (low byte). Otherwise a set input bit goes to the next word and a clear
  one to the byte offset in the word. Bits are taken MSB first.

## Compressed topic
`u16` output length, then Huffman symbols (`13f6`):

| symbol | meaning |
|---|---|
| 10-17, n | keyword `((s & 3) << 8) \| n`; 14-17 append a space |
| 18, n | n spaces |
| 19, c, n | n copies of c |
| 1A, c | literal c |
| other | itself |

## Decompressed topic
Lines of `u8 len, text[len-1], u16 attrLen, attributes[attrLen-2]`. Lines starting with `:` are commands; only
`:n` (title) occurs. Attributes are `(style, length)` pairs, then optionally `FF` and links of
`start, end, string z`. An empty string is followed by a `u16` target: bit 15 set means a topic number,
otherwise a context number.

## Routines
| address | what |
|---|---|
| 00f6 | open and check header |
| 0389 | context name to number |
| 0a66, 0bb4 | load and release a section |
| 0bde | topic position |
| 0d0b | context number to topic |
| 13f6, 149c | decompress, Huffman symbol |
| 15fd | build keyword index |
| 0fde | copy a line's text |
| 1620 | find line n |
| 10aa | style runs |
| 121d | find link |

Editor side: `0c14:7468` maps style to a logical colour (bit 0: `20h`, bit 2: `22h`, bit 1: `21h`, else `1Ch`).

## Status
- Verified with `tools/verify_help.py`, which runs the original routines under `dos_emulator`: `15fd`, `13f6`/`149c`,
  `1620` with `0fde`, `10aa` and `121d` agree with the TypeScript on 366 topics, 5,781 lines and 1,246 links.
  The editor's handle lock and unlock are stubbed.
- The original returns an empty line as a single space.
- From reading only: header check, context name lookup and context-to-topic mapping.
- The TypeScript reproduces behaviour, not the routine structure; the file is read whole.
- Not reversed: the editor's help window (`0c14`), its layout, keys and history.
- The browser adapter type-checks but has not been run in a browser.

## On screen
Read from the original with `tools/capture_help.py`, Survival Guide:

| what | attribute |
|---|---|
| help text | `07` |
| style 1 (bold) | `0F` |
| style 2 (italic, link arrows) | `0A` |
| window title, scroll bar, menu bar | `70` |
| status line | `3F`, `30` |
| editor window behind it | `17` |

The window is rows 1-20; topic text is 19 rows from row 2, column 1. `test/colours.test.ts` compares that area
with the viewer.

Booting the original needs three things `dos_emulator` does not do, patched in `tools/capture_help.py`: the program
block owning memory with an MCB, and previous handlers behind INT 09h, 10h and 16h for it to chain to.
