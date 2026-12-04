// Statement dispatch, grammar interpreter, expression parser, native routines and statement handlers.
// Addresses are offsets in segment 0203.
//
// Two modes, as in the original (DS:157C bit 0). A loaded file's p-code names variables by name-table offset;
// a typed line binds them to variable-table offsets, which is transcribed for scalars only.
//
// Not transcribed: the procedure table (procedure ids), ALIAS, $INCLUDE, FN names, editor error recovery and the original's error codes. They throw NotTranscribed, or
// SyntaxFault with the original's message. Numbers are scanned by number.ts, which is not transcribed either.
import { u16, type Tables } from "./data.ts";
import { message, tokenText } from "./messages.ts";
import { Kind, Lexer, Mode, NotTranscribed, type Stubs, type Token } from "./lexer.ts";
import { scanNumber } from "./number.ts";
import type { SymbolTables } from "./symbols.ts";
import { decode } from "../exec/decode.ts";

export { NotTranscribed, type Stubs };

const RULES = 0x2dae;
const SUBRULES = 0x2cb0;
const NATIVES = 0x2cea;
const RING = 9;

/** An error the original reports in a dialog, with its words. */
export class SyntaxFault extends Error {}

type Result = 1 | 0 | -1; // matched, not matched, error


class Parser {
  /** The code buffer at DS:7236, in words. */
  readonly out: number[] = [];
  private readonly ring: Token[] = [];
  private current = 0;
  private newest = 0;
  private consumed = 0; // DS:714E
  private expressions = 0; // DS:2D62
  /** DS:158A: nodes of type 02, newest last. */
  private marks: { n: number; at: number }[] = [];
  private constName = -1; // DS:1554
  private subscripted = false; // DS:1552
  private next = 0; // DS:1584: where the last node's success goes
  private expecting = 0; // DS:1586
  private followed = 0; // DS:1588
  /** DS:723C, the message being built. */
  private dialog = "";
  /** The procedure heading being parsed: DS:155D, 155E, 155C, 1556, 1558, 155A. */
  private proc = { kind: 0, declare: false, suffix: 0, name: 0, id: 0xffff, count: 0 };
  private readonly t: Tables;
  private readonly lexer: Lexer;

  constructor(t: Tables, lexer: Lexer) {
    this.t = t;
    this.lexer = lexer;
    this.ring[0] = lexer.next();
  }

  private get symbols(): SymbolTables {
    return this.lexer.symbols;
  }

  private get token(): Token {
    return this.ring[this.current]!;
  }

  // 0203:1D2D
  private advance(): void {
    this.consumed = (this.consumed + 1) & 0xff;
    this.expecting = this.next;
    const was = this.current;
    this.current = (was + 1) % RING;
    if (this.newest === was) {
      this.newest = this.current;
      this.ring[this.current] = this.lexer.next();
    }
  }

  // 0203:1D6B, 0203:1D71: the n-th token after the current one
  private peek(n = 1): Token {
    let at = this.current;
    for (let i = 0; i < n; i++) {
      const was = at;
      at = (at + 1) % RING;
      if (this.newest === was) {
        this.newest = at;
        this.ring[at] = this.lexer.next();
      }
    }
    return this.ring[at]!;
  }

  // 0203:1DBC: scan the current token again, under a different mode
  private rescan(mode: number): void {
    this.lexer.mode |= mode;
    this.lexer.at = this.token.position;
    this.consumed = (this.consumed + 1) & 0xff;
    this.newest = this.current;
    this.ring[this.current] = this.lexer.next();
    this.lexer.mode &= ~mode;
  }

  // 0203:1D86
  private is(id: number): boolean {
    return this.token.kind === Kind.Word && this.token.id === id;
  }

  // 0203:1D9E
  private peekIs(id: number, n = 1): boolean {
    const t = this.peek(n);
    return t.kind === Kind.Word && t.id === id;
  }

  // 0203:1D93
  private accept(id: number): boolean {
    if (!this.is(id)) return false;
    this.advance();
    return true;
  }

  // 0203:1DA4
  private expect(id: number): void {
    if (this.accept(id)) return;
    this.expectedToken(id);
    throw new SyntaxFault(this.dialog);
  }

  private store(at: number, word: number): void {
    this.symbols.code[2 * at] = word & 0xff;
    this.symbols.code[2 * at + 1] = word >> 8;
  }

  // 0203:3D43: the first error of a line reads on to the end of the statement, so that a '_' there still takes
  // the next line
  private skipStatement(): void {
    while (!this.atStatementEnd()) this.advance();
  }

  // 0203:3D30: an error by its number
  private error(code: number): never {
    if (!this.dialog) this.skipStatement();
    throw new SyntaxFault(message(this.t, code));
  }

  // 0203:3D70: another thing that could have come: "Expected: " in front of the first, " or " after
  private item(text: string): void {
    if (!this.dialog) this.skipStatement();
    this.dialog += message(this.t, this.dialog ? 0x8b : 0x8a) + text;
  }

  // 0203:3DAC
  private expected(code: number): never {
    this.item(message(this.t, code));
    throw new SyntaxFault(this.dialog);
  }

  // 0203:3D7F
  private expectedToken(id: number): void {
    this.item(id === 7 ? message(this.t, 0x94) : tokenText(this.t, id));
  }

  // 0203:3DD3: what the rule at `start` could take next
  private collect(start: number, depth = 0): void {
    const d = this.t.code;
    if (!start || depth > 20) return;
    let at = start;
    for (let steps = 0; steps < 200; steps++) {
      let type = d[at++]!;
      if (type <= 1) return;
      if (type === 2) continue;
      if (type === 3) {
        at += 2;
        continue;
      }
      if (type >= 0xe0) type = (((type << 8) | d[at++]!) - 0xdf20) & 0xffff;
      const branch = d[at++]!;
      let target = 0;
      if (branch >= 0xe0 && branch !== 0xff) target = (((branch << 8) | d[at++]!) + 0x4dae) & 0xffff;
      else if (branch !== 0xff) target = at + branch - (branch > 0x70 ? 0xe0 : 0);
      if (type === 4) at = target;
      else if (type < 0x22) this.collect(RULES + u16(d, SUBRULES + 2 * (type - 5)), depth + 1);
      else if (type < 0x53) {
        const code = u16(d, 0x2d4c + 2 * (type - 0x22));
        if (code) this.item(message(this.t, code));
      } else this.expectedToken(type - 0x53);
    }
  }

  // 0203:3DB4
  private syntax(): void {
    this.collect(this.expecting);
    if (!this.dialog) this.collect(this.followed);
  }

  private syntaxFault(): never {
    this.syntax();
    throw new SyntaxFault(this.dialog || message(this.t, 2));
  }

  // 0203:3AE9
  private emit(...words: number[]): void {
    for (const word of words) {
      this.store(this.out.length, word);
      this.out.push(word & 0xffff);
    }
  }

  private get isName(): boolean {
    return this.token.kind === Kind.Name;
  }

  // 0203:3AA4: end of line or '
  private atEnd(): boolean {
    return this.token.kind === Kind.Word && (this.token.id === 7 || this.token.id === 0x0b);
  }

  // 0203:3A90: also ':' and ELSE
  private atStatementEnd(): boolean {
    return this.atEnd() || this.is(0x13) || this.is(0x51);
  }

  // 0203:392C
  private statement(): Result {
    this.expressions = 0;
    const token = this.token;
    if (token.kind === Kind.Name) return this.done(this.assignment(false));
    this.marks = [];
    if (token.kind !== Kind.Word) return 0;
    const flags = token.flags;
    if (!(flags & 3)) {
      if (token.id === 0x44) return this.done(this.remark(0x00a6)); // DATA
      if (token.id === 0xb4) return this.done(this.remark(0x00e3)); // REM
      if (token.id === 0x0b) return this.done(this.remark(0x0097)); // '
      return 0;
    }
    if (token.id >= 0x48 && token.id <= 0x4c) this.lexer.mode |= Mode.def;
    if (this.lexer.mode & Mode.notFirst && (token.id === 0x51 || token.id === 0x52)) return 0;
    const d = this.t.code;
    let at = token.data;
    if (flags & 0x40) at += flags & 0x10 ? 6 : 2;
    if ((flags & 3) !== 1) {
      const selector = u16(d, at);
      at += 2 + this.select(selector);
    }
    const rule = RULES + u16(d, at);
    const handler = flags & 8 ? u16(d, at + 2) : 0;
    const argument = flags & 8 ? u16(d, at + 4) : 0;
    this.advance();
    this.expecting = rule;
    const result = this.rule(rule);
    if (result === 0) this.syntaxFault();
    if (result > 0) {
      if (handler) this.handler(handler, argument);
      this.lexer.mode |= Mode.notFirst;
    }
    this.lexer.mode &= ~Mode.def;
    return result;
  }

  // 0203:3A1B
  private done(result: Result): Result {
    if (result > 0) this.lexer.mode |= Mode.notFirst;
    this.lexer.mode &= ~Mode.def;
    return result;
  }

  // 0203:232C, 0203:2331, 0203:2341, 0203:2354: which variant of a statement, as an offset to add
  private select(selector: number): number {
    switch (selector) {
      case 0x232c: // DEF SEG
        return this.peekIs(0xc2) ? 6 : 0;
      case 0x2331: // GET, PUT: graphics
        return this.peekIs(0xd1) || this.peekIs(0x0c) ? 6 : 0;
      case 0x2341: // LINE INPUT
        return this.peekIs(0x71) ? 6 : 0;
      case 0x2354: // PLAY ON, OFF, STOP
        return this.peekIs(0x9c) || this.peekIs(0x9b) || this.peekIs(0xd3) ? 6 : 0;
      default:
        throw new NotTranscribed(`selector 0203:${selector.toString(16)}`);
    }
  }

  // 0203:20DB
  private rule(start: number): Result {
    const d = this.t.code;
    const entry = this.consumed;
    let at = start;
    let success = 0;
    for (;;) {
      let type = d[at++]!;
      if (type === 0) return 1;
      if (type === 1) {
        if (this.consumed !== entry) this.syntaxFault();
        return 0;
      }
      if (type === 2) {
        this.marks.push({ n: d[at++]!, at: this.out.length });
        continue;
      }
      if (type === 3) {
        this.emit(u16(d, at));
        at += 2;
        continue;
      }
      if (type >= 0xe0) type = (((type << 8) | d[at++]!) - 0xdf20) & 0xffff;
      const branch = d[at++]!;
      if (branch === 0xff) success = 0;
      else if (branch >= 0xe0) success = (((branch << 8) | d[at++]!) + 0x4dae) & 0xffff;
      else success = at + branch - (branch > 0x70 ? 0xe0 : 0);
      this.next = success;

      let result: Result;
      if (type === 4) {
        at = success;
        continue;
      } else if (type < 0x22) {
        result = this.rule(RULES + u16(d, SUBRULES + 2 * (type - 5)));
      } else if (type < 0x53) {
        result = this.native(u16(d, NATIVES + 2 * (type - 0x22)));
      } else {
        result = this.accept(type - 0x53) ? 1 : 0;
      }
      if (result < 0) return -1;
      if (result === 0) continue;
      if (success === 0) return 1;
      this.followed = success;
      at = success;
    }
  }

  private native(address: number): Result {
    switch (address) {
      case 0x107c: // COMMON, SHARED, STATIC: only set DS:715C, which binding reads
      case 0x1084:
      case 0x1089:
        return 1;
      case 0x21d7: // LET
        return this.isName ? this.assignment(true) : 0;
      case 0x0a84:
        return this.caseIs();
      case 0x21e9:
        return this.optionalArgument();
      case 0x186a:
        return this.constant_();
      case 0x2259:
        return this.deftype(1);
      case 0x225c:
        return this.deftype(2);
      case 0x2256:
        return this.deftype(3);
      case 0x225f:
        return this.deftype(4);
      case 0x2262:
        return this.deftype(5);
      case 0x2201:
        return this.printStart();
      case 0x2223:
        return this.printEnd();
      case 0x0a9f: // only as the first statement of a line
        if (this.lexer.mode & Mode.notFirst) this.error(0xac);
        return 1;
      case 0x0b01:
        return this.expression();
      case 0x11fb:
        return this.variableItem(0x0501);
      case 0x13e8:
        return this.variableItem(0x0525);
      case 0x13ee:
        return this.redimItem();
      case 0x1200:
        return this.variableItem(0x0215);
      case 0x1205:
        return this.variableItem(0x0285);
      case 0x120a:
        return this.variableItem(0x0045);
      case 0x120f:
        return this.variableItem(0x0503);
      case 0x1214:
        return this.variableItem(0x0040);
      case 0x1219:
        return this.variableItem(0x0080);
      case 0x0f9a:
        return this.argument();
      case 0x1596:
        return this.calledName();
      case 0x159c: // DECLARE FUNCTION
        return this.heading(2, true);
      case 0x15a8: // FUNCTION
        return this.heading(2, false);
      case 0x15b7: // DEF FN
        return this.heading(3, false);
      case 0x15c6: // SUB
        return this.heading(1, false);
      case 0x15d0: // DECLARE SUB
        return this.heading(1, true);
      case 0x170e:
        return this.parameter();
      case 0x156a:
        return this.typeName();
      case 0x1565:
        return this.plainName();
      case 0x0994:
        return this.then();
      case 0x0976:
        return this.goTarget();
      case 0x0d71:
        return this.token.flags === 5 ? this.literal() : 0;
      case 0x0d4e:
        return this.exactInteger(0);
      case 0x0d6c:
        return this.exactInteger(1);
      case 0x095c:
        return this.lineTarget();
      case 0x2378:
        return this.word("B");
      case 0x237d:
        return this.word("BF");
      case 0x2385:
        return this.word("F");
      case 0x181d:
        return this.argumentList(3);
      case 0x1820:
        return this.argumentList(4);
      case 0x1823:
        return this.argumentList(5);
      case 0x392c:
        return this.statement();
      case 0x3a3f:
        return this.statements();
      default:
        throw new NotTranscribed(`native routine 0203:${address.toString(16).padStart(4, "0")}`);
    }
  }

  private handler(address: number, argument: number): void {
    switch (address) {
      case 0x0510:
        return this.onHandler();
      case 0x059d:
        return this.procedureHandler(argument);
      case 0x0703:
        return this.callHandler(argument);
      case 0x0536:
        return this.returnHandler(argument);
      case 0x0737:
        return this.runHandler();
      case 0x075d:
        return this.inputHandler(argument);
      case 0x07b6: // 0203:07B6: the word and the number of expressions
        return this.emit(argument, this.expressions);
      case 0x07bf:
        return this.lineHandler(argument);
      case 0x0808:
        return this.openHandler(argument);
      case 0x084a:
        return this.lockHandler(argument);
      case 0x0892:
        return this.countHandler(argument - 3);
      case 0x0893:
        return this.countHandler(argument - 2);
      case 0x0894:
        return this.countHandler(argument - 1);
      case 0x0895:
        return this.countHandler(argument);
      case 0x08a4:
        return this.rotateHandler(argument);
      case 0x08db: // 0203:08DB: the next word if the rule left a mark
        return this.emit(this.marks.length ? argument + 1 : argument);
      default:
        throw new NotTranscribed(`statement handler 0203:${address.toString(16).padStart(4, "0")}`);
    }
  }

  // 0203:0510: ON ... GOTO/GOSUB gets its opcode and list length in front of the labels
  private onHandler(): void {
    const mark = this.marks.at(-1);
    if (!mark) return;
    const bytes = 2 * (this.out.length - mark.at);
    this.out.splice(mark.at, 0, mark.n === 1 ? 0x0069 : 0x0068, bytes);
  }

  // 0203:0536: RESTORE, RESUME, RETURN
  private returnHandler(argument: number): void {
    const n = this.marks.at(-1)?.n ?? 0;
    if (n === 1) this.emit(argument);
    else if (n === 2) this.out.splice(this.out.length - 1, 0, argument + 1);
    else if (n === 3) this.emit(0x006d, 0xffff);
    else this.emit(0x006e);
  }

  // 0203:0737
  private runHandler(): void {
    const mark = this.marks.at(-1);
    if (!mark) this.emit(0x0073);
    else if (mark.n === 1) this.out.splice(mark.at - 1, 0, 0x0072);
    else this.emit(0x0071);
  }

  // 0203:075D: INPUT (0089) and LINE INPUT (00C0)
  private inputHandler(argument: number): void {
    let flags = 0;
    // oldest first; the words go in at the newest mark, which is behind the prompt
    for (const { n } of this.marks) {
      if (n === 0x10) {
        if (argument === 0x00c0) continue;
        return;
      }
      flags |= n;
    }
    if (argument === 0x00c0) return this.emit(argument, flags);
    // one word per two further items, each inserted in front of the last: the first holds the number of such
    // words, and the others the register 04E8 leaves, which is the buffer's end before that insertion
    const extra = this.expressions >> 1;
    const words = [argument, this.expressions + 1, flags & 7];
    if (extra) {
      const base = this.codeBase();
      for (let k = extra; k >= 2; k--) words.push((base + 2 * (this.out.length + k - 1)) & 0xffff);
      words.push(extra);
    }
    this.out.splice(this.marks.at(-1)!.at, 0, ...words);
  }

  // 0203:07BF: LINE's opcode, length of what its marks stand for, and B or BF
  private lineHandler(argument: number): void {
    let length = argument;
    let box = 0;
    for (let i = this.marks.length - 1; i >= 0; i--) {
      const { n } = this.marks[i]!;
      if (n === 1) length++;
      else if (n === 2) box = 1;
      else if (n === 3) box = 2;
      else length += 2;
    }
    this.emit(length, box);
  }

  // Not transcribed: DS:7236, where the code buffer lies. Observed: it moves down 508h once the procedure
  // table exists, for at least 29 entries.
  private codeBase(): number {
    const procedures = this.symbols.procedures.size;
    if (procedures > 29 || this.out.length > 266) throw new NotTranscribed("where the code buffer lies");
    return procedures ? 0xe8d0 : 0xedd8;
  }

  // 0203:0808: OPEN's mode word
  private openHandler(argument: number): void {
    let word = argument;
    let mode = 0;
    for (let i = this.marks.length - 1; i >= 0; i--) {
      const { n } = this.marks[i]!;
      if (n === 0x0e) return this.emit(this.expressions + 0xc8);
      if (n === 0x0d) word++;
      else mode |= u16(this.t.code, 0x07ee + 2 * n);
    }
    if (!(mode & 0x2f)) mode |= 4;
    this.emit(word, mode);
  }

  // 0203:084A: LOCK, UNLOCK
  private lockHandler(argument: number): void {
    let flags = argument === 0x00f2 ? 1 : 0;
    for (let i = this.marks.length - 1; i >= 0; i--) {
      const { n, at } = this.marks[i]!;
      if (n === 1 && !(flags & 2)) flags |= 0x8000;
      if (n === 3) {
        this.out.splice(at, 0, 0x0564);
        flags |= 0x4000;
      }
      flags |= 2;
    }
    this.emit(argument, flags);
  }

  // 0203:0895: the opcode plus the number of expressions
  private countHandler(argument: number): void {
    const word = (argument + this.expressions) & 0xffff;
    if (argument === 0x00c2) return this.rotateHandler(word);
    this.emit(word);
  }

  // 0203:08A4: LSET, RSET: the target's code moves behind the value
  private rotateHandler(argument: number): void {
    const end = this.marks.at(-1)!.at;
    const start = this.marks.at(-2)!.at;
    const target = this.out.splice(start, end - start);
    this.emit(...target, argument);
  }

  // 0203:08E8: a line number here is interned and its offset returned
  private lineNumber(): { id: number; named: boolean } | undefined {
    const token = this.token;
    if (token.kind !== Kind.Constant) return undefined;
    const { type, words } = token.constant!;
    if (type === 0) {
      if (words[0]! & 0x8000) return undefined;
      return { id: this.symbols.internNumber(words[0]!), named: false };
    }
    if (type === 3 && words[1] === 0 && words[0]! <= 0xfff9)
      return { id: this.symbols.internNumber(words[0]!), named: false };
    if (type !== 3 && type !== 6 && type !== 7) return undefined;
    // 0203:092A: the number's text is the name of a label
    const text = this.lexer.line.slice(token.position, token.end);
    if (/[%&!#]$/.test(text)) throw new NotTranscribed("a label number with a type character");
    if (text.length > 40) return undefined;
    return { id: this.symbols.intern(text), named: true };
  }

  // 0203:095C
  private lineTarget(): Result {
    const label = this.lineNumber();
    if (!label) return 0;
    this.emit(label.id);
    this.advance();
    return 1;
  }

  // 0203:0976
  private goTarget(): Result {
    if (this.lineTarget()) return 1;
    if (!this.nameWithoutSuffix()) return 0;
    this.emit(this.token.id);
    this.advance();
    return 1;
  }

  // 0203:18D4
  private nameWithoutSuffix(): boolean {
    if (!this.isName) return false;
    if (this.token.dot) this.rescan(Mode.takeDot);
    return this.token.flags === 0;
  }

  // 0203:1913
  private requireName(): void {
    this.rescan(Mode.noDot);
    if (!this.isName) this.expected(0x8f);
  }

  // 0203:18F7
  private requirePlainName(): void {
    this.requireName();
    if (this.token.dot) this.error(0x86);
    if (this.token.flags) this.error(0x85);
  }

  // 0203:156A
  private typeName(): Result {
    if (!this.isName) return 0;
    this.requirePlainName();
    this.emit(this.token.id);
    this.advance();
    return 1;
  }

  // 0203:1565
  private plainName(): Result {
    if (!this.isName) this.expected(0x8f);
    if (!this.nameWithoutSuffix()) this.error(0x85);
    this.emit(this.token.id);
    this.advance();
    return 1;
  }

  // 0203:2246
  private deftypeLetter(): number {
    if (!this.isName) return this.expected(0x93);
    return this.letter(this.token.id);
  }

  private letter(name: number): number {
    return this.symbols.nameAt(name).toUpperCase().charCodeAt(0) - 0x41;
  }

  // 0203:2264: DEFINT and its relatives
  private deftype(type: number): Result {
    let mask = 0;
    for (;;) {
      let from = this.deftypeLetter();
      let to = from;
      this.advance();
      if (this.accept(0x11)) {
        to = this.deftypeLetter();
        this.advance();
      }
      if (from > to) [from, to] = [to, from];
      for (let i = from; i <= to; i++) mask = (mask | (0x80000000 >>> i)) >>> 0;
      if (!this.accept(0x10)) break;
    }
    this.emit(0x001b, 0, (mask & 0xffff) | type, mask >>> 16);
    this.symbols.setDefaultType(mask, type);
    return 1;
  }

  // 0203:2378, 0203:237D, 0203:2385: a name that is a word only here (DS:15A2, 15A4, 15A7)
  private word(text: string): Result {
    if (!this.isName) return 0;
    // the word is looked up with 0203:5537, which enters it in the name table even when it does not match
    if (this.symbols.intern(text) !== this.token.id) return 0;
    this.advance();
    return 1;
  }

  // 0203:2201
  private printStart(): Result {
    if (this.atStatementEnd() && this.symbols.printed) this.emit(0x0093);
    this.symbols.printed = true;
    return 0;
  }

  // 0203:2223
  private printEnd(): Result {
    if (this.atStatementEnd()) {
      this.emit(0x0096);
      this.symbols.printed = false;
    } else this.emit(0x0095);
    return 1;
  }

  // 0203:0A84
  private caseIs(): Result {
    const relation = this.relation();
    if (!relation) return 0;
    this.advance();
    const result = this.required();
    if (result !== 1) return result;
    this.emit(relation + 0x3c);
    return 1;
  }

  // 0203:21E9
  private optionalArgument(): Result {
    if (!this.accept(0x10)) return 0;
    if (this.atStatementEnd()) this.expected(0x8d);
    return 1;
  }

  // 0203:0F76
  private required(): Result {
    const result = this.expression();
    if (result === 0) this.expected(0x8d);
    return result;
  }

  // 0203:1825, entered with 3, 4 or 5 arguments at most
  private argumentList(count: number): Result {
    if (this.atStatementEnd()) return 1;
    for (;;) {
      this.expressions++;
      if (this.is(0x10)) this.emit(0x0172);
      else {
        this.emit(0x0173);
        const result = this.required();
        if (result < 0) return -1;
        if (this.atStatementEnd()) return 1;
      }
      if (--count === 0) this.expected(0x94);
      this.expect(0x10);
    }
  }

  // 0203:0F9A: an argument, with '#' or SEG in front, or a whole array
  private argument(): Result {
    if (this.expressions >= 60) {
      this.expectedToken(0x0d);
      throw new SyntaxFault(this.dialog);
    }
    const count = this.expressions;
    let prefix = 0;
    if (this.accept(0x03)) prefix = 0x0025;
    else if (this.accept(0xc2)) prefix = 0x0036;
    let result: Result;
    if (!prefix && this.isName && this.peekIs(0x0c) && this.peekIs(0x0d, 2)) {
      this.reference(this.token, 0, 0, 1);
      this.advance();
      this.advance();
      this.advance();
      result = 1;
    } else if (prefix) {
      result = this.required();
      if (result === 1) this.emit(prefix);
    } else result = this.expression();
    if (result > 0) this.expressions = count + 1;
    return result;
  }

  // 0203:1024: a parenthesised list; the number of items, or undefined without '('
  private subscripts(): { count: number; result: Result } {
    if (!this.accept(0x0c)) return { count: 0, result: 0 };
    let count = 0;
    for (;;) {
      const result = this.required();
      if (result < 0) return { count, result };
      if (++count >= 60 || !this.accept(0x10)) break;
    }
    this.expect(0x0d);
    return { count, result: 1 };
  }

  // 0203:1093: an AS clause. `flags` is AL; `token` is the caller's copy of the name
  private asClause(flags: number, token: Token): Result {
    if (!this.is(0x1f)) return 0;
    const column = this.token.position;
    this.advance();
    const types = flags & 0x20 ? 0x374d : flags & 2 ? 0x3784 : 0x377d;
    this.expecting = types;
    const result = this.rule(types);
    if (result < 0) return -1;
    if (result === 0) this.syntaxFault();
    if (token.flags) this.error(0x85);
    const n = this.out.length;
    const type = this.out[n - 1]!;
    if (this.out[n - 2] === 0x0015) {
      if (!(flags & 8)) {
        if (token.dotted) this.error(0x86);
        this.symbols.setNameFlag(token.id, 8);
      }
    } else if (type === 5 && !(flags & 0x10) && (flags & 1 || this.is(0x0e))) {
      // STRING * n
      this.expect(0x0e);
      if (this.isName) {
        this.out[n - 1] = 0x8006;
        this.out[n - 2] = 0x017c;
        this.emit(this.token.id);
        this.advance();
        token.dotted = true;
      } else {
        if (this.token.kind !== Kind.Constant || this.token.flags !== 1) this.error(6);
        const length = this.token.constant!.words[0]!;
        this.advance();
        if (!length) this.error(0x88);
        this.out[n - 1] = 6;
        this.out[n - 2] = 0x017c;
        this.emit(length);
      }
    }
    this.emit(column);
    return 1;
  }

  // 0203:121E. `what` is AX: what the caller allows
  private variableItem(what: number): Result {
    const low = what & 0xff;
    const high = what >> 8;
    const saved = this.expressions;
    if (!this.isName) return 0;
    const mode = low & 0x80 ? 0 : high & 1 ? 2 : 0;
    const token = { ...this.token };
    this.advance();
    let flags = high & 2 ? 8 : 0;
    let count = 0;
    const success = (): Result => {
      this.expressions = saved + 1;
      return 1;
    };
    if (low & 1 && this.is(0x0c)) {
      if (this.constName >= 0) this.error(0x89);
      flags |= 1;
      this.advance();
      if (low & 2) {
        // 0203:11E4: the bound may be left out
        this.constantInteger();
      } else if (low & 0x0c) {
        for (;;) {
          const start = this.out.length;
          let result: Result;
          if (low & 0x10) result = this.argument();
          else result = this.expression();
          if (result < 0) return -1;
          if (result === 0) break;
          count++;
          if (low & 0x20) {
            flags |= 4;
            if (this.accept(0xe0)) {
              if (this.required() < 0) return -1;
            } else this.out.splice(start, 0, 0x0018);
          }
          if (count >= 60 || !this.accept(0x10)) break;
        }
        if (!count && low & 4) this.expected(0x8d);
      }
      this.expect(0x0d);
      if (high & 4 && this.asClause(0, token) < 0) return -1;
      this.reference(token, mode, count, flags);
      this.subscripted = true;
      return success();
    }
    if (low & 1 && high & 8) {
      this.expectedToken(0x0c);
      throw new SyntaxFault(this.dialog);
    }
    if (low & 0x40) this.reference(token, mode, 0, flags | 3);
    else {
      if (high & 4 && this.asClause(0, token) < 0) return -1;
      if (token.id === this.constName) this.error(0x89);
      this.reference(token, mode, 0, flags);
    }
    this.subscripted = false;
    return success();
  }

  // 0203:13EE
  private redimItem(): Result {
    const result = this.variableItem(0x0c25);
    if (result > 0 && this.subscripted) this.emit(0x001c);
    return result;
  }

  // 0203:0DD0. `mode` 0 load, 1 store, 2 address; flags 1 subscripted, 2 and 4 how the count is written,
  // 8 a field may follow
  private reference(token: Token, mode: number, count: number, flags: number): void {
    // 0203:0D82: a field follows
    const field = this.token.kind === Kind.Other && this.token.id === 0x2e;
    if (flags & 8 && (token.flags || !field)) flags &= ~8;
    if (this.lexer.mode & Mode.bind) {
      // 0203:0D90 to 4710 and 4219
      if (flags || mode === 2) throw new NotTranscribed("binding arrays, fields and addresses");
      this.emit((0x0b + mode) | (token.flags << 10), this.symbols.variable(token.id, token.flags));
      return;
    }
    let word: number;
    if (flags & 8) word = flags & 1 ? 0x0e : 0x0b;
    else word = (mode + (flags & 1 ? 0x0e : 0x0b)) | (token.flags << 10);
    this.emit(word);
    if (flags & 1) this.emit(flags & 2 ? 0x8000 : flags & 4 ? 2 * count : count);
    this.emit(token.id);
    if (flags & 8) this.fields(mode);
  }

  // 0203:0EC0
  private fields(mode: number): void {
    for (;;) {
      this.lexer.mode |= Mode.noDot;
      this.advance();
      this.requireName();
      const { id, flags } = this.token;
      this.advance();
      if (!flags && this.token.kind === Kind.Other && this.token.id === 0x2e) {
        this.emit(0x0011, id);
        continue;
      }
      this.emit((mode + 0x11) | (flags << 10), id);
      return;
    }
  }

  // 0203:1408: a statement that starts with a name
  private assignment(isLet: boolean): Result {
    if (this.peekIs(0x1f)) {
      // a field of TYPE
      this.requirePlainName();
      const token = { ...this.token };
      this.advance();
      this.emit(0x0019, token.id);
      return this.asClause(0x0d, token);
    }
    const token = { ...this.token };
    this.advance();
    const start = this.out.length;
    const { count, result } = this.subscripts();
    if (result < 0) return -1;
    const field = this.token.kind === Kind.Other && this.token.id === 0x2e;
    if (!(field || count > 1 || this.is(0x16))) {
      if (isLet) this.expected(0x8c);
      return this.implicitCall(token, count);
    }
    this.reference(token, 1, count, result ? 9 : 8);
    const value = this.out.length;
    this.expect(0x16);
    if (this.required() < 0) return -1;
    // 0203:14BB: the value moves to where the statement began, ahead of the subscripts
    const words = this.out.splice(value);
    this.out.splice(start, 0, ...words);
    // the original copies and then truncates, so the old value stays in the buffer behind the line
    words.forEach((w, i) => this.store(this.out.length + i, w));
    return 1;
  }

  // 0203:1503: a SUB called without CALL; `count` is 1 if its first argument was taken as a subscript
  private implicitCall(token: Token, count: number): Result {
    if (token.flags) this.expected(0x8c);
    let more: boolean;
    if (count) {
      this.emit(0x016e);
      more = this.is(0x10);
    } else {
      const result = this.argument();
      if (result < 0) return -1;
      if (result > 0) count = 1;
      more = result > 0 && this.is(0x10);
    }
    while (more) {
      this.advance();
      const result = this.argument();
      if (result < 0) return -1;
      if (result === 0) this.expected(0x8d);
      count++;
      more = count < 60 && this.is(0x10);
    }
    this.emit(0x0038, count, this.symbols.procedure(token.id));
    return 1;
  }

  // 0203:1596: the name after CALL
  private calledName(): Result {
    if (!this.isName) return 0;
    if (this.token.fn) this.error(0xb3);
    if (this.token.flags) this.error(0x85);
    this.emit(this.token.id);
    this.advance();
    return 1;
  }

  // 0203:0703: CALL: the name left at the first mark becomes a procedure id behind the arguments
  private callHandler(argument: number): void {
    const [name] = this.out.splice(this.marks[0]!.at, 1);
    this.emit(argument, this.expressions, this.symbols.procedure(name!));
  }

  // 0203:15DA: the name of a SUB (kind 1), FUNCTION (2) or DEF FN (3)
  private heading(kind: number, declare: boolean): Result {
    if (!this.isName) return this.expected(0x8f);
    const { id, flags, fn } = this.token;
    if (!!fn !== (kind === 3)) {
      if (kind === 3) this.expected(0x98);
      this.error(0xb3);
    }
    if (kind === 1 && flags) this.error(0x85);
    this.proc = {
      kind,
      declare,
      suffix: kind !== 1 && flags ? flags | 0x80 : 0,
      name: id,
      // a DEF in a loaded file is known by its name
      id: kind === 3 ? 0xffff : this.symbols.procedure(id),
      count: 0,
    };
    this.advance();
    return 1;
  }

  // 0203:170E: a parameter: name, flags (0200 suffix, 0400 array, 0800 SEG, 1000 BYVAL, 2000 AS), type
  private parameter(): Result {
    if (this.proc.count >= 60) {
      this.expectedToken(0x0d);
      throw new SyntaxFault(this.dialog);
    }
    let flags = 0;
    if (this.proc.declare) {
      if (this.is(0x27)) flags = 0x1000;
      else if (this.is(0xc2)) flags = 0x0800;
      if (flags) this.advance();
    }
    if (!this.isName || this.token.fn) {
      if (flags) this.expected(0x8f);
      return 0;
    }
    const token = { ...this.token };
    let type = token.flags;
    if (type) flags |= 0x0200;
    else type = this.symbols.defaults[this.letter(token.id)]!;
    this.advance();
    let as = 0x30;
    if (this.proc.kind !== 3) {
      if (!(flags & 0x1800) && this.accept(0x0c)) {
        this.constantInteger();
        this.expect(0x0d);
        flags |= 0x0400;
      }
      as = 0x10;
    }
    const result = this.asClause(as | (this.proc.declare ? 2 : 0), token);
    if (result < 0) return -1;
    if (result > 0) {
      // the AS clause's three words give way to the type word
      type = this.out.at(-2)!;
      flags |= 0x2000;
      this.out.length -= 3;
    }
    this.emit(token.id, flags, type);
    this.proc.count++;
    return 1;
  }

  // 0203:059D: puts the opcode, length, id, flags and parameter count in front of the parameters
  private procedureHandler(opcode: number): void {
    const { kind, declare, suffix, name, id } = this.proc;
    let count = this.proc.count;
    let flags = (kind << 8) | suffix;
    let end = this.out.length;
    let start = 0;
    if (declare && count === 0) count = 0xffff;
    for (let i = this.marks.length - 1; i >= 0; i--) {
      const { n, at } = this.marks[i]!;
      if (n === 1) flags |= 0x8000;
      else if (n === 2) throw new NotTranscribed("ALIAS");
      else if (n === 3) start = at;
      else if (n === 5) {
        // the end of a one-line DEF
        end = at;
        this.emit(0x0026, 2, 0);
      } else if (n === 6 && count === 0xffff) count = 0;
    }
    const size = kind === 3 ? 6 : 5;
    const length = (2 * (end - start + size) - 4 + 1) & ~1;
    const header = [opcode, length, id === 0xffff ? name : id, flags, count];
    if (kind === 3) header.splice(2, 0, length);
    this.out.splice(start, 0, ...header);
  }

  // 0203:186A: CONST name = value
  private constant_(): Result {
    if (!this.isName) this.expected(0x8f);
    if (this.token.fn) this.error(0xb3);
    const { id, flags } = this.token;
    this.advance();
    this.expect(0x16);
    this.constName = id;
    const result = this.required();
    this.constName = -1;
    if (result < 0) return -1;
    this.emit((flags << 10) | 0x0c, id);
    return 1;
  }

  // 0203:0D29, 0203:11E4
  private constantInteger(): number | undefined {
    if (this.token.kind !== Kind.Constant) return undefined;
    if (this.token.flags !== 1) this.error(6);
    const value = this.token.constant!.words[0]!;
    this.advance();
    return value;
  }

  // 0203:0D4E, 0203:0D6C
  private exactInteger(value: number): Result {
    const t = this.token;
    if (t.kind !== Kind.Constant || t.flags !== 1 || t.constant!.words[0] !== value) return 0;
    this.advance();
    return 1;
  }

  // 0203:0994
  private then(): Result {
    if (this.is(0x6b)) {
      this.advance();
      const result = this.branch(-1);
      return result === 1 ? this.elsePart() : result;
    }
    this.expect(0xdd);
    if (this.atEnd()) {
      if (this.lexer.mode & Mode.notFirst) this.error(0xac);
      this.emit(0x0061, 0);
      return 1;
    }
    const result = this.branch(0x005d);
    return result === 1 ? this.elsePart() : result;
  }

  // 0203:09D2
  private elsePart(): Result {
    if (this.is(0x13) && this.peekIs(0x51)) this.advance();
    if (!this.accept(0x51)) return 1;
    return this.branch(0x0049);
  }

  // 0203:09FC: what follows THEN (005D), ELSE (0049) or GOTO (-1)
  private branch(word: number): Result {
    const label = this.lineNumber();
    // 0203:0A09: after THEN or ELSE a label that is a name is refused
    if (label?.named && word !== -1) this.expected(0x92);
    if (!label) {
      if (word !== -1) {
        // after a branch to a label, ELSE is one word
        if (word === 0x0049 && this.symbols.branched) this.emit(0x004c);
        else this.emit(word, 0);
        const result = this.statements();
        this.symbols.branched = false;
        return result < 0 ? -1 : 1;
      }
      if (!this.isName) this.expected(0x9a);
    }
    if (word === 0x0049) {
      if (this.symbols.branched) this.emit(0x004c);
      else this.emit(0x0049, 0);
    }
    this.symbols.branched = true;
    this.emit(word === -1 ? 0x0060 : word + 1);
    return this.goTarget();
  }

  // 0203:3A3F: statements joined by ':' and followed by ' comments
  private statements(): Result {
    this.lexer.mode |= Mode.notFirst;
    return this.statementList();
  }

  // 0203:3A44
  private statementList(): Result {
    let count = 0;
    for (;;) {
      const result = this.statement();
      if (result < 0) return -1;
      if (result === 1) count++;
      if (this.is(0x13)) {
        // ':' is 0006 when the next statement follows within two columns, else 0007 and its column
        const colon = this.token.position;
        count++;
        this.advance();
        const gap = ((colon - this.token.position) << 24) >> 24;
        if (gap >= -2) this.emit(0x0006);
        else this.emit(0x0007, this.token.position);
      } else if (!this.is(0x0b)) return count ? 1 : 0;
    }
  }

  // 0203:23A7: ' (0097), REM (00E3) and DATA (00A6)
  private remark(word: number): Result {
    const line = this.lexer.line;
    const column = this.token.position;
    let at = column + (word === 0x0097 ? 1 : word === 0x00e3 ? 3 : 4);
    const names = ["INCLUDE", "STATIC", "DYNAMIC"]; // DS:15C0
    const words = [0x0099, 0x0021, 0x0022]; // DS:15C6
    for (;;) {
      const start = at;
      let leading = word !== 0x00a6;
      let meta = false;
      let found = -1;
      let quoted = false;
      let end = at;
      for (;;) {
        const c = this.lexer.byte(end++);
        if (c === 0) break;
        if (word === 0x00a6) {
          if (c === 0x22) quoted = !quoted;
          else if (c === 0x3a && !quoted) break;
          continue;
        }
        if (c === 0x24 && (leading || meta)) {
          meta = true;
          for (let i = 2; i >= 0 && found < 0; i--)
            if (line.slice(end, end + names[i]!.length).toUpperCase() === names[i]) found = i;
          if (found >= 0) break;
        } else if (c !== 0x20) leading = false;
      }
      if (found === 0) throw new NotTranscribed("$INCLUDE");
      // DATA keeps its terminator
      if (word !== 0x00a6) end--;
      const length = end - start;
      this.emit(word);
      const lengthAt = this.out.length;
      if (word === 0x00a6) {
        this.emit(length + 2, column);
        const first = this.out.length;
        this.text(start, length);
        // the terminator is stored as 0
        const last = first + ((length - 1) >> 1);
        this.out[last]! &= (length - 1) & 1 ? 0x00ff : 0xff00;
        at = end - 1;
        break;
      }
      if (word === 0x0097) this.emit(length + 2, column);
      else this.emit(length);
      this.packedText(start, length, lengthAt);
      at = end;
      if (found < 0) break;
      word = words[found]!;
      at += names[found]!.length + 1;
    }
    this.lexer.at = at;
    // 0203:24DA
    this.advance();
    return 1;
  }

  // 0203:3B27: characters from the line buffer, rounded up to an even count; past the line's end it
  // holds what earlier lines left there
  private text(from: number, length: number): void {
    const source = this.symbols.source;
    for (let i = 0; i < length; i += 2) this.emit(source[from + i]! | (source[from + i + 1]! << 8));
  }

  // 0203:3B56, 0203:3C23: comment text; four or more of one character become 0D, count, character.
  // Writes the packed length into the word at `lengthAt`. The text is built in the code buffer itself, so an
  // odd pad byte is whatever an earlier line left there.
  private packedText(from: number, length: number, lengthAt: number): void {
    const base = this.out.length;
    const code = this.symbols.code;
    let di = 2 * base;
    let previous = 0;
    let run = 1;
    const flush = (): void => {
      if (run > 3) {
        di -= run;
        code[di] = 0x0d;
        code[di + 1] = run;
        di += 3; // the character is already there
        code[di] = 0;
      }
    };
    for (let i = 0; i < length; i++) {
      const c = this.lexer.byte(from + i);
      if (c === 0x0d) throw new NotTranscribed("carriage return in a comment");
      if (c !== previous || run === 0xff) {
        flush();
        run = 1;
      } else run++;
      code[di++] = c;
      previous = c;
    }
    flush();
    const packed = di - 2 * base;
    this.out[lengthAt] = this.out[lengthAt]! - (length - packed);
    for (let i = 0; i < packed; i += 2) this.emit(code[2 * base + i]! | (code[2 * base + i + 1]! << 8));
  }

  // 0203:0B01
  private expression(): Result {
    const { precedence, operatorWords } = this.t;
    // DS:1538: pairs of [precedence, word] above a 0 base; a 1 marks '('
    const stack: { level: number; word: number }[] = [{ level: 0, word: 0 }];
    const top = (): number => stack[stack.length - 1]!.level;
    // 0203:0AE4: emit down to the base or a '('
    const unwind = (): boolean => {
      while (top() > 1) this.emit(stack.pop()!.word);
      return top() === 1;
    };
    const push = (id: number): void => {
      const flags = precedence[id]!;
      const word = u16(operatorWords, 2 * id);
      if (!(flags & 1)) while (top() >= flags) this.emit(stack.pop()!.word);
      stack.push({ level: flags, word });
      this.advance();
    };
    let needOperand = false;

    for (;;) {
      // operand
      const token = this.token;
      if (token.kind === Kind.Name) {
        const result = this.variableItem(0x0215);
        if (result < 0) return -1;
        this.expressions--;
      } else if (token.kind === Kind.Constant) {
        this.literal();
      } else if (token.kind === Kind.Word && token.op === 0xffff) {
        const result = this.call();
        if (result < 0) return -1;
        if (result === 0) {
          if (needOperand) this.expected(0x8d);
          return 0;
        }
      } else if (token.kind === Kind.Word && token.op === 0x0e) {
        this.advance(); // unary +
        needOperand = true;
        continue;
      } else if (token.kind === Kind.Word) {
        const id = token.op === 0x0f ? 0x15 : token.op & 0xff; // unary -
        if (!(precedence[id]! & 1)) {
          if (needOperand) this.expected(0x8d);
          return 0;
        }
        if (id === 0x17) {
          stack.push({ level: 1, word: 0 });
          this.advance();
        } else push(id);
        needOperand = true;
        continue;
      } else {
        if (needOperand) this.expected(0x8d);
        return 0;
      }

      // operators after an operand
      let operator: number | undefined;
      while (operator === undefined) {
        const next = this.token;
        if (next.kind !== Kind.Word || next.op === 0xffff || precedence[next.op & 0xff]! & 1) break;
        let id = next.op & 0xff;
        if (id === 1) {
          if (!unwind()) break;
          stack.pop();
          this.emit(0x016e);
          this.advance();
          continue;
        }
        const relation = this.relation();
        if (relation) id = relation + 7;
        operator = id;
      }
      if (operator === undefined) break;
      push(operator);
      needOperand = true;
    }

    if (unwind()) this.expected(0x95);
    this.expressions++;
    return 1;
  }

  // 0203:0AB2: '<', '=', '>' as bits 1..3, joining a pair such as '<='
  private relation(): number {
    const bit = (token: Token): number => {
      const v = (token.op - 8) & 0xff;
      return token.kind === Kind.Word && token.op !== 0xffff && v <= 2 ? v + 1 : 0;
    };
    const first = bit(this.token);
    if (!first) return 0;
    const second = bit(this.peek());
    if (!second || second === first) return first;
    this.advance();
    return first + second + 1;
  }

  // 0203:0C35
  private call(): Result {
    const token = this.token;
    if (token.kind !== Kind.Word || !(token.flags & 0x40)) return 0;
    if (this.constName >= 0) this.error(0x89);
    const d = this.t.code;
    const rule = RULES + u16(d, token.data);
    const handler = token.flags & 0x10 ? u16(d, token.data + 2) : 0;
    const argument = token.flags & 0x10 ? u16(d, token.data + 4) : 0;
    const expressions = this.expressions;
    const marks = [...this.marks];
    this.expressions = 0;
    this.advance();
    this.expecting = rule;
    const result = this.rule(rule);
    if (result === 0) this.syntaxFault();
    if (result > 0 && handler) this.handler(handler, argument);
    this.expressions = expressions;
    this.marks = marks;
    return result;
  }

  // 0203:0CAD
  private literal(): Result {
    if (this.token.kind !== Kind.Constant) return 0;
    const { type, words } = this.token.constant!;
    if (type === 8) {
      const length = words[0]!;
      this.emit(0x016d, length);
      this.text(this.token.position + 1, length);
    } else if (type === 0 && words[0]! <= 10) {
      this.emit((words[0]! << 10) + 0x164);
    } else {
      this.emit(u16(this.t.constantWords, 2 * type));
      for (let i = 0; i < this.t.constantSizes[type]!; i++) this.emit(words[i]!);
    }
    this.advance();
    return 1;
  }

  // 0203:1E73, 0203:1DD2: line number or label, and the word for the line's indent
  private lineStart(): void {
    const label = this.lineNumber();
    if (label) this.label(label.id, false);
    else if (this.nameWithoutSuffix() && this.peekIs(0x13)) this.label(this.token.id, true);
    else if (this.isName) this.rescan(0);
    if (!this.out.length) {
      // 0203:1E36
      const column = this.token.position;
      if (column <= 0x18) this.emit(column << 10);
      else this.emit(1, column);
    }
  }

  // 0203:1DD2
  private label(id: number, named: boolean): void {
    const after = this.lexer.at;
    this.advance();
    if (named) this.advance();
    const gap = this.token.position - after;
    if (gap <= 1 && gap >= 0) this.emit(0x0004, 0, id);
    else this.emit(0x0005, 0, id, gap);
  }

  // 0203:1ED2
  line(): number[] {
    this.lineStart();
    const result = this.statementList();
    // 0203:1F36
    if (result < 0 || !(this.token.kind === Kind.Word && this.token.id === 7)) {
      if (this.lexer.mode & Mode.notFirst && (this.is(0x51) || this.is(0x52))) this.error(0xac);
      this.syntax();
      this.expected(0x94);
    }
    if (this.lexer.mode & Mode.lineHasDot) this.emit(0x0017);
    this.emit(0x0008);
    this.out.forEach((w, i) => this.store(i, w));
    return this.out;
  }

  // 0203:89CE: after parsing a loaded line, END SUB or END FUNCTION outside a procedure refuses it
  checkLoaded(): void {
    if (!this.out.some((w) => w === 0x0051 || w === 0x0058 || w === 0x0076)) return;
    for (const { code } of decode([this.out])) {
      if (code === 0x0058 || code === 0x0076) this.symbols.inProcedure = true;
      else if (code === 0x0051) {
        if (!this.symbols.inProcedure) throw new SyntaxFault(message(this.t, 0xa4));
        this.symbols.inProcedure = false;
      }
    }
  }

  // 0203:868B: a refused line while loading stays in the code buffer as 000A, the text's length + 2, the column
  // and the line's text
  keepRefused(): void {
    const length = this.lexer.line.length;
    this.out.length = 0;
    this.emit(0, 0x000a, length + 2, 0);
    this.text(0, length);
    this.emit(0x0008);
  }
}

/**
 * One line of source to p-code. `bind` is the editor's mode; a loaded file is parsed without it. `more` hands
 * over the file's next line when the tokenizer meets a '_', which only happens while loading.
 */
export function parseLine(
  t: Tables,
  symbols: SymbolTables,
  line: string,
  stubs: Stubs = { number: scanNumber },
  bind = true,
  more?: () => string | undefined,
): number[] {
  symbols.fill(line);
  const lexer = new Lexer(t, line, stubs, symbols, bind ? undefined : more);
  if (bind) lexer.mode = Mode.bind;
  const parser = new Parser(t, lexer);
  const known = symbols.procedures.size;
  const marked = symbols.recordMarks.length;
  try {
    const words = parser.line();
    if (!bind) parser.checkLoaded();
    return words;
  } catch (error) {
    if (!bind) {
      parser.keepRefused();
      // a refused line leaves no procedure entry and no record mark
      symbols.unmarkRecords(marked);
      for (const id of [...symbols.procedures.keys()].slice(known)) symbols.procedures.delete(id);
    }
    throw error;
  }
}
