// The p-code interpreter.
//
// Not transcribed. The original compiles p-code to threaded code in segment 14FB and runs that; none of it
// was read. Everything here is written from the p-code the parser produces, the documented behaviour of
// QBasic, and the output of the original for the help examples and test/programs/. Unknown operations throw
// NotTranscribed.
import type { SymbolTables } from "../parser/symbols.ts";
import { decode, text, type Op } from "./decode.ts";
import { Access, FileSystem, type Devices, type OpenFile } from "./files.ts";
import { draw, newPen } from "./draw.ts";
import { Graphics, type Action, type Arc } from "./graphics.ts";
import type { Host } from "./host.ts";
import { dataItems, isCaseLine, keyOf, link, type Proc, type Program, type TypeDef, type VarType } from "./link.ts";
import { TextStream } from "./stream.ts";
import { Using } from "./using.ts";
import {
  BasicError,
  compileFail,
  convert,
  fail,
  format,
  fromBytes,
  fromMbf,
  num,
  parseValue,
  roundEven,
  str,
  T,
  toBytes,
  toMbf,
  unsupported,
  type Value,
} from "./values.ts";

/** A variable: a scalar (fixed length for STRING * n) or a record. */
type Cell =
  | { kind: "scalar"; t: number; length: number; v: number | string }
  | { kind: "record"; def: TypeDef; fields: Map<number, Cell> };

interface ArrayVar {
  bounds: [number, number][];
  cells: Cell[];
  make: () => Cell;
}

type Item =
  | { value: Value }
  | { cell: Cell }
  | { array: { map: Map<string, ArrayVar>; key: string } }
  | { missing: true };

interface Trap {
  device: string;
  n: number;
  label?: number;
  state: "on" | "off" | "stop";
  pending: boolean;
  busy: boolean;
  since: number;
}

/** What one SUB or FUNCTION call, or the module, has of its own. */
interface Frame {
  proc: Proc | undefined;
  scalars: Map<string, Cell>;
  arrays: Map<string, ArrayVar>;
  stack: Item[];
  returns: { pc: number; event?: Trap }[];
  loops: Map<number, { limit: number; step: number; cell: Cell }>;
  selects: { value: Value; matched: boolean }[];
}

export interface Ending {
  reason: "end" | "error" | "step limit" | "waiting for input";
  error?: { code: number; message: string; line: number };
}

class Stop {
  readonly reason: Ending["reason"];

  // Not transcribed
  constructor(reason: Ending["reason"] = "end") {
    this.reason = reason;
  }
}
class Return {}
/** CHAIN or RUN of a file. */
export class Chain {
  readonly source: string;
  readonly common: Cell[];

  // Not transcribed
  constructor(source: string, common: Cell[]) {
    this.source = source;
    this.common = common;
  }
}
class Resume {
  readonly next: boolean;
  readonly label: number | undefined;

  // Not transcribed
  constructor(next: boolean, label?: number) {
    this.next = next;
    this.label = label;
  }
}

const NOT_IMPLEMENTED: Record<number, string> = {
  0x0025: "'#' argument", 0x0036: "SEG argument", 0x0039: "CALLS", 0x0077: "WAIT", 0x009d: "BSAVE",
  0x009b: "BLOAD", 0x009f: "CIRCLE", 0x00a8: "DEF SEG", 0x00a9: "DEF SEG", 0x00aa: "DRAW", 0x00ae: "FILES",
  0x00b7: "IOCTL", 0x00cf: "OUT", 0x00d0: "PAINT", 0x00d3: "PALETTE", 0x00d5: "PCOPY", 0x00d7: "POKE",
  0x00d8: "PRESET", 0x00da: "PSET", 0x00e7: "SCREEN (graphics)", 0x00ea: "SHELL", 0x00f3: "VIEW",
  0x00f7: "VIEW SCREEN", 0x00fb: "WINDOW", 0x00fc: "WINDOW", 0x00fd: "WINDOW", 0x0116: "ERDEV",
  0x011d: "FRE", 0x0121: "INP", 0x0127: "IOCTL$", 0x013b: "PEEK", 0x013e: "PMAP", 0x013f: "POINT",
  0x0146: "SADD", 0x0149: "SEEK", 0x014a: "SETMEM", 0x014c: "SHELL function", 0x015b: "VARPTR",
  0x015d: "VARSEG",
};

// two-operand operators
const OPERATORS = new Set([
  0x0100, 0x0101, 0x0102, 0x0103, 0x0104, 0x015e, 0x015f, 0x0160, 0x0161, 0x0162, 0x0163, 0x016f, 0x0170, 0x0171,
  0x0175, 0x0176, 0x0177, 0x0179,
]);

// Not transcribed
const int = (v: number): Value => ({ t: T.int, v });
// Not transcribed
const single = (v: number): Value => ({ t: T.single, v: Math.fround(v) });
// Not transcribed
const long = (v: number): Value => ({ t: T.long, v });
// Not transcribed
const string = (v: string): Value => ({ t: T.string, v });

export class Machine {
  output = "";
  private readonly ops: Op[];
  private readonly program: Program;
  private readonly starts: Set<number>;
  private readonly symbols: SymbolTables;
  private readonly host: Host;
  private pc = 0;
  private steps = 0;
  private limit = 0;
  private depth = 0;
  private faultAt = 0;
  private readonly module: Frame = this.newFrame(undefined);
  private frame: Frame = this.module;
  private readonly statics = new Map<string, Cell>();
  private readonly staticArrays = new Map<string, ArrayVar>();
  private handler: number | undefined;
  private active: { code: number; erl: number } | undefined;
  private lastError = { code: 0, erl: 0 };
  private readonly events: Trap[] = [];
  private lastTrap: Trap | undefined;

  private readonly screen: TextStream;
  private readonly printer: TextStream;
  files = new FileSystem();
  /** The cursor, 1-based. */
  private row = 1;
  private col = 1;

  private fileNumber: number | undefined;
  private printTo: TextStream | undefined;
  private using: Using | undefined;
  private printed = false;
  private inputFile: OpenFile | undefined;
  private dataNext = 0;
  private optionBase = 0;
  private readonly pointed: Cell[] = [];
  private segment: number | undefined;
  private graphics: Graphics | undefined;
  private readonly textPalette = Array.from({ length: 16 }, (_, i) => i);
  private readonly textPages = new Map<number, Uint8Array[]>();
  private textMissing = false;
  private pen = newPen();
  private arc: Arc = {};
  private screenNumber = 0;
  private date: { year: number; month: number; day: number } | undefined;
  private offset = 0;
  private readonly characters = new Uint8Array(80 * 25).fill(32);
  private readonly attributes = new Uint8Array(80 * 25).fill(7);
  private attribute = 7;
  private readonly common: Cell[] = [];
  /** COMMON values from the program that chained to this one. */
  carried: Cell[] = [];
  private view: [number, number] | undefined;
  private arrived = -1;
  private readonly constants = new Map<string, Value>();
  private defining = false;
  private readonly environment = new Map<string, string>();
  private seed = 0x50000;
  private readonly keys: string[] = new Array<string>(10).fill("");

  // Not transcribed
  constructor(lines: number[][], symbols: SymbolTables, host: Host) {
    this.symbols = symbols;
    this.host = host;
    this.ops = decode(lines);
    this.program = link(this.ops, symbols);
    this.starts = new Set(this.program.starts);
    this.screen = new TextStream((s) => {
      if (/[\u0100-\uffff]/.test(s)) unsupported("the bytes of VARPTR$");
      this.output += s;
      this.moveCursor(s);
    });
    this.printer = new TextStream((s) => {
      if (!host.print) fail("Device fault");
      else host.print(s);
    });
  }

  // Not transcribed: what survives CHAIN and RUN: files and the screen
  inherit(from: Machine): void {
    this.files = from.files;
    this.characters.set(from.characters);
    this.attributes.set(from.attributes);
    this.attribute = from.attribute;
    this.row = from.row;
    this.col = from.col;
    this.screen.width = from.screen.width;
    this.screen.column = from.screen.column;
  }

  // Not transcribed
  private moveCursor(s: string): void {
    for (const c of s) {
      if (c === "\r") this.col = 1;
      else if (c === "\n") this.lineFeed();
      else {
        this.putCharacter(c);
        if (++this.col > this.screen.width) {
          this.col = 1;
          this.lineFeed();
        }
      }
    }
  }

  // Not transcribed: scrolling output stops above the last row
  private lineFeed(): void {
    const rows = this.textRows();
    const [top, bottom] = this.view ?? [1, rows - 1];
    if (this.row === bottom) {
      this.graphics?.scroll(top - 1, bottom - 1);
      this.characters.copyWithin((top - 1) * 80, top * 80, bottom * 80);
      this.characters.fill(32, (bottom - 1) * 80, bottom * 80);
    } else if (this.row < rows) this.row++;
  }

  // Not transcribed
  private textRows(): number {
    return this.graphics?.mode.cell === 16 ? 30 : 25;
  }

  // Not transcribed
  run(limit: number): Ending {
    this.limit = limit;
    try {
      for (;;) {
        try {
          this.loop();
          break;
        } catch (signal) {
          // RESUME label from a handler entered inside a procedure
          if (!(signal instanceof Resume) || signal.label === undefined) throw signal;
          this.frame = this.module;
          this.frame.stack = [];
          if (signal.label < 0) this.pc = 0;
          else this.goto(signal.label);
        }
      }
      if (this.active) throw new BasicError(19);
      return { reason: "end" };
    } catch (error) {
      if (error instanceof Stop) return { reason: error.reason };
      if (error instanceof BasicError)
        return {
          reason: "error",
          error: { code: error.code, message: error.message, line: this.ops[this.faultAt]?.line ?? 0 },
        };
      throw error;
    }
  }

  // Not transcribed: run until the end of the program; END, RESUME and a procedure's return leave by throwing
  private loop(): void {
    while (this.pc < this.ops.length) {
      if (this.steps++ >= this.limit) throw new Stop("step limit");
      if (this.events.length && this.starts.has(this.pc)) this.poll();
      const at = this.pc++;
      try {
        this.step(this.ops[at]!, at);
      } catch (error) {
        if (!(error instanceof BasicError)) throw error;
        this.faultAt = at;
        this.handle(error, at);
      }
    }
  }

  // Not transcribed: ON ERROR. The handler is module-level code, run on top of whatever failed.
  private handle(error: BasicError, at: number): void {
    if (this.handler === undefined || this.active) throw error;
    const failed = this.frame;
    const program = this.program;
    let start = 0;
    let next = program.ops.length;
    for (const s of program.starts) {
      if (s <= at) start = s;
      else {
        next = s;
        break;
      }
    }
    this.active = { code: error.code, erl: program.erl[at]! };
    this.lastError = this.active;
    this.printEnd(false);
    this.fileNumber = undefined;
    this.inputFile = undefined;
    this.frame = this.module;
    const saved = this.module.stack;
    this.module.stack = [];
    this.goto(this.handler);
    try {
      this.loop();
      // the program ran out inside the handler
      throw new BasicError(19);
    } catch (signal) {
      if (!(signal instanceof Resume)) throw signal;
      if (signal.label !== undefined) throw signal;
      this.module.stack = saved;
      this.frame = failed;
      failed.stack = [];
      this.pc = signal.next ? next : start;
    }
  }

  // Not transcribed
  private resume(): void {
    if (!this.active) throw new BasicError(20);
    this.active = undefined;
  }

  // Not transcribed: a SUB, FUNCTION or DEF FN, with its arguments in source order
  private call(proc: Proc, args: Item[]): Value | undefined {
    if (args.length !== proc.params.length) compileFail("Argument-count mismatch", this.ops[this.pc - 1]!.line);
    if (this.depth >= 200) return unsupported("recursion deeper than 200 (the original's stack limit)");
    const frame = this.newFrame(proc);
    proc.params.forEach((param, i) => {
      const item = args[i]!;
      const key = keyOf(param.id, param.type);
      if (param.array) {
        if (!("array" in item)) return compileFail("Parameter type mismatch", this.ops[this.pc - 1]!.line);
        const array = item.array.map.get(item.array.key) ?? unsupported("passing an array before DIM");
        frame.arrays.set(key, array);
      } else if ("cell" in item && proc.kind !== 3) {
        const cell = item.cell;
        const same =
          cell.kind === "record"
            ? param.type.t === 6 && cell.def === this.program.types.get(param.type.record!)
            : cell.t === param.type.t;
        if (!same) compileFail("Parameter type mismatch", this.ops[this.pc - 1]!.line);
        frame.scalars.set(key, cell);
      } else {
        const cell = this.make(param.type);
        this.assign(cell, this.valueOf(item));
        frame.scalars.set(key, cell);
      }
    });
    const caller = this.frame;
    const pc = this.pc;
    this.frame = frame;
    this.depth++;
    this.pc = proc.header + 1;
    try {
      this.loop();
      return unsupported("a procedure without an end");
    } catch (signal) {
      if (!(signal instanceof Return)) throw signal;
      this.frame = caller;
      this.pc = pc;
    } finally {
      this.depth--;
    }
    if (proc.kind === 1) return undefined;
    // a one-line DEF leaves its value on the stack
    if (proc.oneLine) return convert(this.valueOf(frame.stack.pop()!), proc.result.t);
    const key = keyOf(proc.name, proc.result);
    const cell = frame.scalars.get(key) ?? this.make(proc.result);
    return this.valueOf({ cell });
  }

  // Not transcribed
  private newFrame(proc: Proc | undefined): Frame {
    return { proc, scalars: new Map(), arrays: new Map(), stack: [], returns: [], loops: new Map(), selects: [] };
  }

  // ---- events

  // Not transcribed: ON ... GOSUB for the timer and the function keys; other devices never raise events
  private poll(): void {
    if (this.depth || this.active) return;
    const now = this.now().seconds;
    const key = this.host.trappedKey?.();
    for (const e of this.events) {
      if (e.device === "timer" && e.state !== "off") {
        if (now - e.since >= e.n || now < e.since) {
          e.since = now;
          e.pending = true;
        }
      } else if (e.device === "key" && key === e.n && e.state !== "off") e.pending = true;
      if (e.pending && e.state === "on" && !e.busy && e.label !== undefined) {
        e.pending = false;
        e.busy = true;
        this.frame.returns.push({ pc: this.pc, event: e });
        this.goto(e.label);
        return;
      }
    }
  }

  // Not transcribed
  private event(device: string, n: number): Trap {
    let e = this.events.find((x) => x.device === device && x.n === (device === "timer" ? x.n : n));
    if (!e) this.events.push((e = { device, n, state: "off", pending: false, busy: false, since: 0 }));
    if (device === "timer" && n) e.n = n;
    return e;
  }

  // ---- stack

  // Not transcribed
  private pop(): Item {
    return this.frame.stack.pop() ?? unsupported("p-code stack underflow");
  }

  // Not transcribed
  private valueOf(item: Item): Value {
    if ("value" in item) return item.value;
    if ("cell" in item && item.cell.kind === "scalar") return { t: item.cell.t, v: item.cell.v };
    if ("missing" in item) return unsupported("a missing argument here");
    return fail("Type mismatch");
  }

  // Not transcribed
  private value(): Value {
    return this.valueOf(this.pop());
  }

  // Not transcribed
  private number(): number {
    return num(this.value());
  }

  // Not transcribed
  private integer(): number {
    return convert(this.value(), T.long).v as number;
  }

  // Not transcribed
  private text(): string {
    return str(this.value());
  }

  // Not transcribed
  private cell(): Cell {
    const item = this.pop();
    return "cell" in item ? item.cell : unsupported("a variable was expected");
  }

  // Not transcribed
  private push(value: Value): void {
    this.frame.stack.push({ value });
  }

  // Not transcribed
  private assign(cell: Cell, value: Value): void {
    if (cell.kind !== "scalar") return fail("Type mismatch");
    const v = convert(value, cell.t).v;
    cell.v = cell.length ? (v as string).slice(0, cell.length).padEnd(cell.length) : v;
  }

  // ---- variables

  // Not transcribed
  private make(t: VarType): Cell {
    if (t.record !== undefined) {
      const def = this.program.types.get(t.record) ?? unsupported("Type not defined");
      const fields = new Map<number, Cell>();
      for (const f of def.fields) fields.set(f.id, this.make(f.type));
      return { kind: "record", def, fields };
    }
    const length = t.length ?? 0;
    return { kind: "scalar", t: t.t, length, v: t.t === T.string ? "\0".repeat(length) : 0 };
  }

  // Not transcribed: where a variable lives: the frame, the module, or a STATIC store
  private place(op: number, id: number, kind: "s" | "a"): { frame: "own" | "module" | "static"; key: string } {
    const key = keyOf(id, this.program.opType.get(op)!);
    const full = `${kind}:${key}`;
    const proc = this.frame.proc;
    if (!proc) return { frame: "own", key };
    if (proc.kind === 3) {
      const param = proc.params.some((p) => keyOf(p.id, p.type) === key);
      // its own name holds the result
      return { frame: param || id === proc.name ? "own" : "module", key };
    }
    const param = proc.params.some((p) => keyOf(p.id, p.type) === key);
    if (!param && (proc.shared.has(full) || this.program.shared.has(full))) return { frame: "module", key };
    if (!param && (proc.statics.has(full) || proc.static)) return { frame: "static", key };
    return { frame: "own", key };
  }

  // Not transcribed
  private scalar(op: number, id: number): Cell {
    const place = this.place(op, id, "s");
    const map =
      place.frame === "static" ? this.statics : place.frame === "module" ? this.module.scalars : this.frame.scalars;
    const key = place.frame === "static" ? `${this.frame.proc!.name}:${place.key}` : place.key;
    let cell = map.get(key);
    if (!cell) map.set(key, (cell = this.make(this.program.opType.get(op)!)));
    return cell;
  }

  // Not transcribed
  private arraySlot(op: number, id: number): { map: Map<string, ArrayVar>; key: string } {
    const place = this.place(op, id, "a");
    if (place.frame === "static") return { map: this.staticArrays, key: `${this.frame.proc!.name}:${place.key}` };
    return { map: place.frame === "module" ? this.module.arrays : this.frame.arrays, key: place.key };
  }

  // Not transcribed
  private dimension(op: number, id: number, bounds: [number, number][]): ArrayVar {
    const type = this.program.opType.get(op)!;
    let size = 1;
    for (const [low, high] of bounds) {
      if (high < low) fail("Subscript out of range");
      size *= high - low + 1;
    }
    if (size > 100000) fail("Out of memory");
    const make = (): Cell => this.make(type);
    const slot = this.arraySlot(op, id);
    const array = slot.map.get(slot.key) ?? { bounds, cells: [], make };
    // an array passed to a procedure is redimensioned in place
    array.bounds = bounds;
    array.make = make;
    array.cells = Array.from({ length: size }, make);
    slot.map.set(slot.key, array);
    return array;
  }

  // Not transcribed
  private element(op: number, id: number, indexes: number[]): Cell {
    const slot = this.arraySlot(op, id);
    // an array used without DIM has bounds up to 10
    const array =
      slot.map.get(slot.key) ??
      this.dimension(
        op,
        id,
        indexes.map(() => [this.optionBase, 10]),
      );
    if (array.bounds.length !== indexes.length) fail("Subscript out of range");
    let at = 0;
    for (let i = indexes.length - 1; i >= 0; i--) {
      const [low, high] = array.bounds[i]!;
      const index = indexes[i]!;
      if (index < low || index > high) fail("Subscript out of range");
      at = at * (high - low + 1) + index - low;
    }
    return array.cells[at]!;
  }

  // Not transcribed: the last `count` stack items
  private popItems(count: number): Item[] {
    if (this.frame.stack.length < count) return unsupported("p-code stack underflow");
    return this.frame.stack.splice(this.frame.stack.length - count, count);
  }

  // Not transcribed
  private popIndexes(count: number): number[] {
    const indexes = new Array<number>(count);
    for (let i = count - 1; i >= 0; i--) indexes[i] = this.integer();
    return indexes;
  }

  // Not transcribed
  private recordName(def: TypeDef): number {
    return [...this.program.types].find(([, d]) => d === def)![0];
  }

  // Not transcribed
  private record(): Extract<Cell, { kind: "record" }> {
    const cell = this.cell();
    return cell.kind === "record" ? cell : unsupported("'.' on something else");
  }

  // ---- control

  // Not transcribed
  private goto(label: number): void {
    this.pc = this.program.labels.get(label) ?? fail("Label not defined");
  }

  // ---- one operation

  // Not transcribed
  private step(op: Op, at: number): void {
    const { code, args, hi } = op;
    // reaching an ELSEIF or CASE line from above leaves the block
    if (this.program.jump.get(at) === -1 && this.arrived !== at) {
      this.pc = this.program.exit.get(at)!;
      return;
    }
    this.arrived = -1;
    switch (code) {
      case 0x0000:
      case 0x0004:
      case 0x0005:
      case 0x0034:
      case 0x0035:
      case 0x0097:
      case 0x00e3:
      case 0x00a6:
      case 0x001a:
      case 0x001c:
      case 0x001e:
      case 0x017d:
      case 0x0046:
      case 0x0050:
      case 0x001b:
      case 0x001f:
      case 0x00a5:
      case 0x0044:
        return;
      case 0x0006:
      case 0x0007:
        this.defining = false;
        return;
      // procedures are skipped when reached from above
      case 0x0045:
      case 0x0058:
      case 0x0076:
        this.pc = this.program.headers.get(at)!.end + 1;
        return;
      case 0x0051:
      case 0x004f:
      case 0x0026:
        throw new Return();
      case 0x0055:
        this.pc = this.program.exit.get(at)!;
        return;
      case 0x0037:
      case 0x0038: {
        const [count, id] = args as [number, number];
        const items = this.popItems(count);
        const name = this.symbols.procedures.get(id)!;
        const proc = this.program.procs.get(name);
        if (!proc) {
          if (this.symbols.nameAt(name).toUpperCase() === "ABSOLUTE") return unsupported("CALL ABSOLUTE");
          return compileFail("Subprogram not defined", this.ops[at]!.line);
        }
        if (proc.kind !== 1) return compileFail("Subprogram not defined", this.ops[at]!.line);
        this.call(proc, items);
        return;
      }
      case 0x0092:
        this.printed = true;
        return;
      case 0x0020: {
        // skip the TYPE block
        while (this.ops[this.pc - 1]!.code !== 0x001d) this.pc++;
        return;
      }
      // constants
      case 0x0164:
        return this.push(int(hi));
      case 0x0165:
      case 0x0167:
      case 0x0169:
        return this.push(int((args[0]! << 16) >> 16));
      case 0x0166:
      case 0x0168:
      case 0x016a:
        return this.push(long(args[0]! | (args[1]! << 16)));
      case 0x016b:
        return this.push(fromBytes(wordsToBytes(args), T.single));
      case 0x016c:
        return this.push(fromBytes(wordsToBytes(args), T.double));
      case 0x016d:
        return this.push(string(text(args.slice(1), args[0]!)));
      case 0x016e: {
        // parentheses pass a variable by value
        const top = this.frame.stack.at(-1);
        if (top && "cell" in top && top.cell.kind === "scalar") this.push(this.valueOf(this.frame.stack.pop()!));
        return;
      }
      case 0x0172:
      case 0x0173:
        if (code === 0x0172) this.frame.stack.push({ missing: true });
        return;

      case 0x0023:
        this.defining = true;
        return;

      // variables
      case 0x000b: {
        const name = args[0]!;
        const proc = this.program.procs.get(name);
        if (proc && proc.kind !== 1) {
          if (this.frame.proc === proc) {
            if (proc.params.length) return unsupported("a function's own name read inside it");
          } else return this.push(this.call(proc, [])!);
        }
        const constant = this.constant(name);
        if (constant) return this.push(constant);
        const cell = this.scalar(at, name);
        this.frame.stack.push({ cell });
        return;
      }
      case 0x000c: {
        if (!this.defining) return this.store(this.scalar(at, args[0]!));
        // CONST takes the type of its value unless the name has a suffix
        const value = this.value();
        this.constants.set(this.constantKey(this.frame.proc, args[0]!), hi ? convert(value, hi) : value);
        return;
      }
      case 0x000d: {
        // DIM, SHARED, STATIC or COMMON of a scalar
        const cell = this.scalar(at, args[0]!);
        if (this.inCommon(at)) this.shareCommon(cell);
        return;
      }
      case 0x000e: {
        const [count, id] = args as [number, number];
        // REDIM
        if (this.ops[at + 1]?.code === 0x001c) {
          this.dimension(at, id, this.popBounds(count));
          return;
        }
        const proc = this.program.procs.get(id);
        if (proc && proc.kind !== 1) return this.push(this.call(proc, this.popItems(count === 0x8000 ? 0 : count))!);
        if (/^FN/i.test(this.symbols.nameAt(id))) return compileFail("Function not defined", this.ops[at]!.line);
        // a whole array, as ERASE, LBOUND and a procedure take it
        if (count === 0x8000 || count === 0) {
          this.frame.stack.push({ array: this.arraySlot(at, id) });
          return;
        }
        this.frame.stack.push({ cell: this.element(at, id, this.popIndexes(count)) });
        return;
      }
      case 0x000f: {
        const indexes = this.popIndexes(args[0]!);
        return this.store(this.element(at, args[1]!, indexes));
      }
      case 0x0010: {
        const [count, id] = args as [number, number];
        // SHARED a() and STATIC a() only name the array
        if (!count) {
          if (this.inCommon(at)) unsupported("arrays in COMMON");
          return;
        }
        const slot = this.arraySlot(at, id);
        const bounds = this.popBounds(count);
        if (slot.map.has(slot.key)) fail("Duplicate definition");
        this.dimension(at, id, bounds);
        return;
      }
      case 0x001c:
      case 0x00bf: // LET
        return;
      case 0x0018:
        return this.push(int(this.optionBase));
      case 0x0015:
      case 0x0016:
      case 0x017c:
        return;
      case 0x0011:
      case 0x0013: {
        const field = this.record().fields.get(args[0]!) ?? unsupported("Element not defined");
        this.frame.stack.push({ cell: field });
        return;
      }
      case 0x0012: {
        const field = this.record().fields.get(args[0]!) ?? unsupported("Element not defined");
        return this.store(field);
      }
      case 0x00ed: {
        const b = this.cell();
        const a = this.cell();
        if (a.kind === "record" || b.kind === "record") {
          if (a.kind !== "record" || b.kind !== "record" || a.def !== b.def) return compileFail("Type mismatch", op.line);
          const first = this.make({ t: 6, record: this.recordName(a.def) });
          this.copy(first, a);
          this.copy(a, b);
          this.copy(b, first);
          return;
        }
        if (a.t !== b.t) fail("Type mismatch");
        const first = { t: a.t, v: a.v };
        this.assign(a, { t: b.t, v: b.v });
        this.assign(b, first);
        return;
      }
      case 0x00ac:
        for (let i = 0; i < args[0]!; i++) {
          const item = this.pop();
          if (!("array" in item)) return unsupported("ERASE");
          const array = item.array.map.get(item.array.key) ?? fail("Illegal function call");
          array.cells = array.cells.map(array.make);
        }
        return;

      // branches
      case 0x005b:
      case 0x0060:
        return this.goto(args[0]!);
      case 0x004a:
        return this.goto(args[0]!);
      case 0x0059:
        this.frame.returns.push({ pc: this.pc });
        return this.goto(args[0]!);
      case 0x006f:
        this.pc = this.popReturn().pc;
        return;
      case 0x0070:
        this.popReturn();
        return this.goto(args[0]!);
      case 0x0072: // RUN line: start again with everything cleared
        this.clear();
        throw new Resume(false, args[0]!);
      case 0x0073:
        this.clear();
        throw new Resume(false, -1);
      // errors
      case 0x0067:
        if (args[0] !== 0xffff) this.handler = args[0]!;
        else {
          this.handler = undefined;
          // inside a handler, ON ERROR GOTO 0 reports the error being handled
          if (this.active) throw new BasicError(this.active.code);
        }
        return;
      case 0x006c:
        this.resume();
        throw new Resume(false);
      case 0x006e:
        this.resume();
        throw new Resume(true);
      case 0x006d:
        this.resume();
        if (args[0] === 0xffff) throw new Resume(false);
        throw new Resume(false, args[0]!);
      case 0x00ad: {
        const n = this.integer();
        if (n < 1 || n > 255) fail("Illegal function call");
        throw new BasicError(n);
      }
      case 0x0119:
        return this.push(int(this.lastError.code));
      case 0x0118:
        return this.push(long(this.lastError.erl));
      case 0x0068:
      case 0x0069: {
        const n = this.integer();
        if (n < 0 || n > 255) fail("Illegal function call");
        const label = args[n];
        if (n === 0 || label === undefined) return;
        if (code === 0x0068) this.frame.returns.push({ pc: this.pc });
        return this.goto(label);
      }
      case 0x005d:
        if (!this.number()) this.pc = this.program.otherwise.get(at)!;
        return;
      case 0x005e:
        if (this.number()) return this.goto(args[0]!);
        this.pc = this.program.otherwise.get(at)!;
        return;
      case 0x0049:
      case 0x004c:
        this.pc = code === 0x0049 && args[0] !== 0 ? this.program.exit.get(at)! : this.program.jump.get(at)!;
        return;
      case 0x0061:
      case 0x004d:
        if (!this.number()) this.skip(at);
        return;
      case 0x0047:
        if (this.number()) this.pc = this.program.jump.get(at)!;
        return;
      case 0x0048:
      case 0x007a:
        if (!this.number()) this.pc = this.program.jump.get(at)!;
        return;
      case 0x0062:
      case 0x0079:
        this.pc = this.program.jump.get(at)!;
        return;
      case 0x0063:
        if (!this.number()) this.pc = this.program.jump.get(at)!;
        return;
      case 0x0064:
        if (this.number()) this.pc = this.program.jump.get(at)!;
        return;
      case 0x0053:
      case 0x0054:
        this.pc = this.program.exit.get(at)!;
        return;
      case 0x0056:
      case 0x0057: {
        let step = code === 0x0057 ? this.value() : int(1);
        let limit = this.value();
        const start = this.value();
        const cell = this.cell();
        if (cell.kind !== "scalar" || cell.t === T.string) return fail("Type mismatch");
        limit = convert(limit, cell.t);
        step = convert(step, cell.t);
        this.assign(cell, start);
        const loop = { limit: num(limit), step: num(step), cell };
        this.frame.loops.set(at, loop);
        if (!inRange(loop)) this.pc = this.program.jump.get(at)!;
        return;
      }
      case 0x0065:
      case 0x0066: {
        if (code === 0x0066) this.pop();
        const loop = this.frame.loops.get(this.program.jump.get(at)! - 1) ?? fail("NEXT without FOR");
        if (loop.cell.kind !== "scalar") return;
        this.assign(loop.cell, { t: T.double, v: (loop.cell.v as number) + loop.step });
        if (inRange(loop)) this.pc = this.program.jump.get(at)!;
        return;
      }
      case 0x0074:
        this.frame.selects.push({ value: this.value(), matched: false });
        return;
      case 0x003a:
      case 0x003b:
      case 0x003c:
      case 0x003d:
      case 0x003e:
      case 0x003f:
      case 0x0040:
      case 0x0041:
      case 0x0042: {
        const select = this.frame.selects.at(-1) ?? fail("CASE without SELECT CASE");
        if (code === 0x003a) select.matched = true;
        else if (code === 0x003c) {
          const high = this.value();
          const low = this.value();
          if (compare(select.value, low) >= 0 && compare(select.value, high) <= 0) select.matched = true;
        } else {
          const c = compare(select.value, this.value());
          if (relation(code === 0x003b ? 1 : code - 0x003c, c)) select.matched = true;
        }
        if (this.program.otherwise.has(at) && !select.matched) this.skip(at);
        return;
      }
      case 0x0052:
        this.frame.selects.pop();
        return;
      case 0x004e:
      case 0x0075:
      case 0x0098:
      case 0x00ee:
        throw new Stop();

      // DATA
      case 0x00e2: {
        const cell = this.cell();
        const item = this.program.data[this.dataNext++] ?? fail("Out of DATA");
        if (cell.kind !== "scalar") return unsupported("READ of a record");
        this.assign(cell, cell.t === T.string ? string(item) : parseValue(item));
        return;
      }
      case 0x006a:
        this.dataNext = 0;
        return;
      case 0x006b:
        this.dataNext = this.program.dataAt.get(args[0]!) ?? fail("Label not defined");
        return;

      // output
      case 0x008a:
        // CLOSE takes its numbers from the stack
        for (let i = at + 1; this.ops[i]?.line === op.line && this.ops[i]!.code !== 0x0006; i++)
          if (this.ops[i]!.code === 0x00a2) return;
        this.fileNumber = this.integer();
        return;
      case 0x007d:
        this.printTo = this.takeFile().stream;
        return;
      case 0x00c3:
        this.printTo = this.printer;
        return;
      case 0x00ff:
        this.using = new Using(this.text());
        this.printed = true;
        return;
      case 0x0091:
        (this.printTo ?? this.screen).zone();
        this.printed = true;
        return;
      case 0x008f:
        (this.printTo ?? this.screen).spc(this.integer());
        this.printed = true;
        return;
      case 0x0090:
        (this.printTo ?? this.screen).tab(this.integer());
        this.printed = true;
        return;
      case 0x0094:
      case 0x0095:
      case 0x0096:
        return this.printItem(code);
      case 0x0093:
        return this.printEnd(!this.printed);
      case 0x00fe:
        return this.write();

      // input
      case 0x0087:
        this.inputFile = this.takeFile();
        return;
      case 0x0089:
        return this.input(args[1]!);
      case 0x00b6: {
        const file = this.inputFile ?? unsupported("INPUT without a source");
        const cell = this.cell();
        if (cell.kind !== "scalar") return unsupported("INPUT of a record");
        const numeric = cell.t !== T.string;
        const item = file.readItem(numeric);
        this.assign(cell, numeric ? parseValue(item) : string(item));
        return;
      }
      case 0x0088:
        this.inputFile = undefined;
        return;
      case 0x00c0: {
        const cell = this.cell();
        if (this.inputFile) this.assign(cell, string(this.inputFile.readLine()));
        else {
          const flags = args[0]!;
          const prompt = flags & 4 ? this.text() : "";
          this.screen.write(prompt);
          this.assign(cell, string(this.typedLine(flags)));
        }
        this.inputFile = undefined;
        return;
      }

      default:
        return this.other(op, at);
    }
  }

  // Not transcribed: CLEAR and RUN
  private clear(): void {
    this.module.scalars.clear();
    this.module.arrays.clear();
    this.module.returns.length = 0;
    this.module.loops.clear();
    this.module.selects.length = 0;
    this.statics.clear();
    this.staticArrays.clear();
    this.constants.clear();
    this.files.open.clear();
    this.handler = undefined;
    this.active = undefined;
    this.lastError = { code: 0, erl: 0 };
    this.events.length = 0;
    this.dataNext = 0;
  }

  // Not transcribed: a line from the keyboard, echoed. Flag 2 (a leading ';') keeps the cursor on the line.
  private typedLine(flags: number): string {
    const line = this.host.line();
    if (line === undefined) throw new Stop("waiting for input");
    if (flags & 2) this.screen.write(line);
    else this.screen.write(`${line}\r\n`);
    return line;
  }

  // Not transcribed: INPUT from the keyboard. Flags: 4 a prompt, 2 a leading ';', 1 ',' after the prompt.
  private input(flags: number): void {
    const prompt = flags & 4 ? this.text() : "";
    const cells: Cell[] = [];
    for (;;) {
      const op = this.ops[this.pc] ?? unsupported("INPUT without an end");
      this.pc++;
      if (op.code === 0x0088) break;
      if (op.code === 0x00b6) cells.push(this.cell());
      else this.step(op, this.pc - 1);
    }
    for (;;) {
      this.screen.write(prompt + (flags & 1 ? "" : "? "));
      const items = dataItems(this.typedLine(flags));
      const values = items.length === cells.length ? this.typedValues(cells, items) : undefined;
      if (values) {
        cells.forEach((cell, i) => this.assign(cell, values[i]!));
        return;
      }
      this.screen.write("\r\nRedo from start\r\n");
    }
  }

  // Not transcribed
  private typedValues(cells: Cell[], items: string[]): Value[] | undefined {
    const values: Value[] = [];
    for (const [i, cell] of cells.entries()) {
      if (cell.kind !== "scalar") return unsupported("INPUT of a record");
      const item = items[i]!;
      if (cell.t === T.string) values.push(string(item));
      else if (/^ *([+-]?(\d+(\.\d*)?|\.\d+)([ed][+-]?\d+)?|&[ho]?[0-9a-f]+)? *$/i.test(item))
        values.push(parseValue(item));
      else return undefined;
    }
    return values;
  }

  // Not transcribed: store the value on top of the stack, or the record there
  private store(target: Cell): void {
    if (target.kind === "scalar") return this.assign(target, this.value());
    const source = this.cell();
    if (source.kind !== "record" || source.def !== target.def) return compileFail("Type mismatch", 0);
    this.copy(target, source);
  }

  // Not transcribed
  private copy(target: Cell, source: Cell): void {
    if (target.kind === "scalar" && source.kind === "scalar") target.v = source.v;
    else if (target.kind === "record" && source.kind === "record")
      for (const [id, field] of target.fields) this.copy(field, source.fields.get(id)!);
  }

  // Not transcribed: DATE$ and TIME$ set this program's clock
  private setClock(date: boolean, value: string): void {
    const now = this.now();
    if (date) {
      const m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{2}|\d{4})$/.exec(value) ?? fail("Illegal function call");
      const year = Number(m[3]!.length === 2 ? `19${m[3]}` : m[3]);
      const [month, day] = [Number(m[1]), Number(m[2])];
      if (month < 1 || month > 12 || day < 1 || day > 31 || year < 1980 || year > 2099) fail("Illegal function call");
      this.date = { year, month, day };
    } else {
      const m = /^(\d{1,2})(?::(\d{1,2})(?::(\d{1,2}))?)?$/.exec(value) ?? fail("Illegal function call");
      const [h, min, sec] = [Number(m[1]), Number(m[2] ?? 0), Number(m[3] ?? 0)];
      if (h > 23 || min > 59 || sec > 59) fail("Illegal function call");
      this.offset += h * 3600 + min * 60 + sec - now.seconds;
    }
  }

  // Not transcribed
  private now(): { year: number; month: number; day: number; seconds: number } {
    const now = this.host.now();
    return { ...now, ...this.date, seconds: (now.seconds + this.offset + 86400) % 86400 };
  }

  // Not transcribed
  private putCharacter(c: string): void {
    const g = this.graphics;
    if (g) {
      const code = c.charCodeAt(0) & 0xff;
      const h = g.mode.cell;
      const font = this.host.font?.(h);
      if (!font) this.textMissing = true;
      else g.character(this.row - 1, this.col - 1, font.subarray(code * h, (code + 1) * h), g.foreground);
    }
    if (this.row > 25) return;
    const at = (this.row - 1) * 80 + this.col - 1;
    this.characters[at] = c.charCodeAt(0) & 0xff;
    this.attributes[at] = this.attribute;
  }

  // Not transcribed
  private clearScreen(): void {
    this.characters.fill(32);
    this.attributes.fill(this.attribute);
    this.row = this.view?.[0] ?? 1;
    this.col = 1;
  }

  // Not transcribed
  private inCommon(at: number): boolean {
    for (let i = at - 1; this.ops[i]?.line === this.ops[at]!.line && this.ops[i]!.code !== 0x0006; i--)
      if (this.ops[i]!.code === 0x00a5) return true;
    return false;
  }

  // Not transcribed: COMMON variables pass to a chained program by their order
  private shareCommon(cell: Cell): void {
    const passed = this.carried[this.common.length];
    if (passed) {
      if (passed.kind === "scalar" && cell.kind === "scalar" && passed.t === cell.t) cell.v = passed.v;
      else fail("Type mismatch");
    }
    this.common.push(cell);
  }

  // Not transcribed
  private devices(): Devices {
    return {
      screen: (s) => this.screen.write(s),
      printer: (s) => this.printer.write(s),
      host: (name) => this.host.open?.(name),
    };
  }

  // Not transcribed
  private port(): number {
    const port = this.integer();
    if (port < -32768 || port > 65535) fail("Overflow");
    return port & 0xffff;
  }

  // Not transcribed: the linear address of an offset in DEF SEG's segment. The default segment is the
  // original's data segment, whose layout is not modelled.
  private address(offset: number): number {
    if (offset < -32768 || offset > 65535) fail("Overflow");
    if (this.segment === undefined) return unsupported("memory in BASIC's own data segment (no DEF SEG)");
    return this.segment * 16 + (offset & 0xffff);
  }

  // Not transcribed: text video memory is the interpreter's screen; the rest is the host's
  private peek(address: number): number {
    const cell = address - 0xb8000;
    if (cell >= 0 && cell < 4000) return cell & 1 ? this.attributes[cell >> 1]! : this.characters[cell >> 1]!;
    return (this.host.memory ?? unsupported("PEEK outside video memory (Host.memory)")).peek(address) & 0xff;
  }

  // Not transcribed
  private poke(address: number, value: number): void {
    const cell = address - 0xb8000;
    if (cell >= 0 && cell < 4000) (cell & 1 ? this.attributes : this.characters)[cell >> 1] = value;
    else (this.host.memory ?? unsupported("POKE outside video memory (Host.memory)")).poke(address, value);
  }

  // Not transcribed: the bytes of a numeric array from one of its elements on, as GET and PUT use them
  private imageStore(item: Item): { read(i: number): number; write(bytes: number[]): void; number(i: number): number } {
    let cells: Cell[];
    let first = 0;
    if ("array" in item) cells = item.array.map.get(item.array.key)?.cells ?? fail("Illegal function call");
    else if ("cell" in item) {
      const arrays = [this.frame.arrays, this.module.arrays, this.staticArrays].flatMap((m) => [...m.values()]);
      cells = arrays.find((a) => a.cells.includes(item.cell))?.cells ?? unsupported("GET into something not an array");
      first = cells.indexOf(item.cell);
    } else return unsupported("GET and PUT without an array");
    const scalar = (i: number): Extract<Cell, { kind: "scalar" }> => {
      const cell = cells[first + i] ?? fail("Illegal function call");
      return cell.kind === "scalar" && cell.t !== T.string ? cell : fail("Type mismatch");
    };
    const size = [0, 2, 4, 4, 8][scalar(0).t]!;
    const image = (i: number): string => toBytes({ t: scalar(i).t, v: scalar(i).v });
    return {
      read: (i) => image(Math.floor(i / size)).charCodeAt(i % size),
      write: (bytes) => {
        if (bytes.length > (cells.length - first) * size) fail("Illegal function call");
        for (let i = 0; i < bytes.length; i += size) {
          const cell = scalar(i / size);
          let part = image(i / size);
          const taken = bytes.slice(i, i + size);
          part = String.fromCharCode(...taken) + part.slice(taken.length);
          cell.v = fromBytes(part, cell.t).v;
        }
      },
      number: (i) => scalar(i).v as number,
    };
  }

  // Not transcribed
  private pointee(pointer: string): number | string {
    const cell = this.pointed[pointer.charCodeAt(1) - 0xe100];
    return cell && cell.kind === "scalar" ? cell.v : fail("Illegal function call");
  }

  // Not transcribed
  private screenMode(): Graphics {
    return this.graphics ?? fail("Illegal function call");
  }

  // Not transcribed: SCREEN mode, colour switch, active page, visible page
  private setScreen(items: Item[]): void {
    const [mode, , active, visible] = items.map((i) =>
      "missing" in i ? undefined : (convert(this.valueOf(i), T.int).v as number),
    );
    if (mode !== undefined && mode !== this.screenNumber) {
      this.graphics = mode === 0 ? undefined : new Graphics(mode);
      this.screenNumber = mode;
      this.screen.width = mode === 1 || mode === 7 || mode === 13 ? 40 : 80;
      this.pen = newPen();
      this.screen.column = 0;
      this.clearScreen();
    }
    for (const [page, set] of [[active, "active"], [visible, "visible"]] as const) {
      if (page === undefined) continue;
      const g = this.screenMode();
      if (page < 0 || page >= g.pages.length) fail("Illegal function call");
      g[set] = page;
    }
  }

  // Not transcribed: COLOR in a graphics mode
  private graphicsColour(items: Item[]): void {
    const g = this.screenMode();
    const [first, second] = items.map((i) =>
      "missing" in i ? undefined : (convert(this.valueOf(i), T.int).v as number),
    );
    if (this.screenNumber === 2 || this.screenNumber === 11) fail("Illegal function call");
    if (this.screenNumber === 1) {
      // background colour and CGA palette change what is shown, not the attributes drawn
      if (first !== undefined) g.palette[0] = first & 31;
      if (second !== undefined) [1, 2, 3].forEach((i) => (g.palette[i] = 2 * i + (second & 1)));
      return;
    }
    if (this.screenNumber === 13 && second !== undefined) fail("Illegal function call");
    if (first !== undefined) g.foreground = g.attribute(first);
    if (second !== undefined) g.palette[0] = second;
  }

  /** The text screen: character and attribute bytes, 80 columns by 25 rows. */
  textScreen(): { characters: Uint8Array; attributes: Uint8Array } {
    return { characters: this.characters, attributes: this.attributes };
  }

  /** The graphics screen, if the program left one. */
  picture(): { mode: number; width: number; height: number; pixels: Uint8Array; textMissing: boolean } | undefined {
    const g = this.graphics;
    if (!g) return undefined;
    return { mode: this.screenNumber, width: g.mode.width, height: g.mode.height, pixels: g.pages[g.visible]!, textMissing: this.textMissing };
  }

  // Not transcribed
  private popReturn(): { pc: number } {
    const top = this.frame.returns.pop() ?? fail("RETURN without GOSUB");
    if (top.event) top.event.busy = false;
    return top;
  }

  // Not transcribed
  private popBounds(count: number): [number, number][] {
    const bounds: [number, number][] = [];
    for (let i = 0; i < count / 2; i++) {
      const high = this.integer();
      const low = this.integer();
      bounds.unshift([low, high]);
    }
    return bounds;
  }

  // Not transcribed
  private constantKey(proc: Proc | undefined, name: number): string {
    return `${proc ? proc.name : ""}:${name}`;
  }

  // Not transcribed: a module-level CONST is visible everywhere
  private constant(name: number): Value | undefined {
    return this.constants.get(this.constantKey(this.frame.proc, name)) ?? this.constants.get(this.constantKey(undefined, name));
  }

  /** A test failed: go on to the next ELSEIF, ELSE or CASE. */
  // Not transcribed
  private skip(at: number): void {
    this.pc = this.arrived = this.program.otherwise.get(at)!;
  }

  // Not transcribed
  private takeFile(): OpenFile {
    const n = this.fileNumber ?? unsupported("missing file number");
    this.fileNumber = undefined;
    return this.files.get(n);
  }

  // Not transcribed
  private printItem(code: number): void {
    const out = this.printTo ?? this.screen;
    const value = this.value();
    if (this.using) {
      out.write(this.using.item(value));
    } else if (value.t === T.string) out.item(value.v as string);
    else {
      const body = format(value);
      out.item(`${body.startsWith("-") ? "" : " "}${body} `);
    }
    this.printed = true;
    if (code === 0x0096) this.printEnd(true);
    else if (code === 0x0094 && !this.using) out.zone();
  }

  // Not transcribed
  private printEnd(newline: boolean): void {
    const out = this.printTo ?? this.screen;
    if (this.using) out.write(this.using.tail());
    if (newline) out.newline();
    this.using = undefined;
    this.printTo = undefined;
    this.printed = false;
  }

  // WRITE: items separated by commas, strings quoted
  // Not transcribed
  private write(): void {
    let out = this.screen;
    let line = "";
    for (;;) {
      const op = this.ops[this.pc++]!;
      if (op.code === 0x007d) out = this.takeFile().stream;
      else if (op.code === 0x0093) break;
      else if (op.code === 0x0094 || op.code === 0x0096) {
        const value = this.value();
        line += value.t === T.string ? `"${value.v as string}"` : format(value);
        if (op.code === 0x0096) break;
        line += ",";
      } else this.step(op, this.pc - 1);
    }
    out.write(`${line}\r\n`);
  }

  // ---- everything else: functions, operators, files, devices

  // Not transcribed
  private other(op: Op, at: number): void {
    const { code, args, hi } = op;
    if (OPERATORS.has(code)) return this.binary(code);
    switch (code) {
      case 0x0174: {
        const v = this.value();
        const t = v.t === T.int ? T.int : T.long;
        return this.push({ t, v: ~(convert(v, t).v as number) });
      }
      case 0x0178: {
        const v = this.value();
        return this.push(result(-num(v), v.t));
      }
      case 0x0105: {
        const v = this.value();
        return this.push(result(Math.abs(num(v)), v.t));
      }
      case 0x015c: {
        // VARPTR$: the original's bytes are an address, which is not modelled. These three characters are above
        // 0xFF, so DRAW can follow them and anything that needs real bytes refuses them.
        const cell = this.cell();
        if (cell.kind !== "scalar") return fail("Type mismatch");
        let index = this.pointed.indexOf(cell);
        if (index < 0) index = this.pointed.push(cell) - 1;
        return this.push(string(String.fromCharCode(0xe000 + cell.t, 0xe100 + index, 0xe200)));
      }
      case 0x0106: {
        const s = this.text();
        if (s.charCodeAt(0) > 0xff) return unsupported("the bytes of VARPTR$");
        if (!s) fail("Illegal function call");
        return this.push(int(s.charCodeAt(0)));
      }
      case 0x0107:
        return this.math(Math.atan);
      case 0x010b:
        return this.math(Math.cos);
      case 0x014d:
        return this.math(Math.sin);
      case 0x0154:
        return this.math(Math.tan);
      case 0x011a:
        return this.math(Math.exp);
      case 0x0130:
        return this.math((x) => (x <= 0 ? fail("Illegal function call") : Math.log(x)));
      case 0x014f:
        return this.math((x) => (x < 0 ? fail("Illegal function call") : Math.sqrt(x)));
      case 0x0108:
        // CINT, CLNG, CSNG, CDBL carry the type in the high bits
        return this.push(convert(this.value(), hi));
      case 0x0109: {
        const n = this.integer();
        if (n < 0 || n > 255) fail("Illegal function call");
        return this.push(string(String.fromCharCode(n)));
      }
      case 0x011c:
      case 0x0126: {
        const v = this.value();
        const x = code === 0x011c ? Math.trunc(num(v)) : Math.floor(num(v));
        return this.push({ t: v.t, v: x });
      }
      case 0x014b:
        return this.push(int(Math.sign(this.number())));
      case 0x010c:
        return this.push(int(this.row));
      case 0x0141:
        this.pop();
        return this.push(int(this.col));
      case 0x0131:
        this.pop();
        return this.push(int(this.printer.column + 1));
      case 0x010d:
        return this.push(fromBytes(this.text(), T.double));
      case 0x010f:
        return this.push(fromBytes(this.text(), T.int));
      case 0x0110:
        return this.push(fromBytes(this.text(), T.long));
      case 0x0111:
        return this.push(fromBytes(this.text(), T.single));
      case 0x0112:
        return this.push(single(fromMbf(this.text(), 4)));
      case 0x010e:
        return this.push({ t: T.double, v: fromMbf(this.text(), 8) });
      case 0x0134:
        return this.push(string(toBytes(convert(this.value(), T.double))));
      case 0x0136:
        return this.push(string(toBytes(convert(this.value(), T.int))));
      case 0x0137:
        return this.push(string(toBytes(convert(this.value(), T.long))));
      case 0x0138:
        return this.push(string(toBytes(convert(this.value(), T.single))));
      case 0x0135:
        return this.push(string(toMbf(num(convert(this.value(), T.double)), 8)));
      case 0x0139:
        return this.push(string(toMbf(num(convert(this.value(), T.single)), 4)));
      case 0x0113: {
        const d = this.now();
        return this.push(string(`${two(d.month)}-${two(d.day)}-${d.year}`));
      }
      case 0x0155: {
        const s = Math.floor(this.now().seconds);
        return this.push(string(`${two(Math.floor(s / 3600))}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`));
      }
      case 0x0156:
        return this.push(single(this.now().seconds));
      case 0x0120:
        return this.push(string(this.host.inkey()));
      case 0x011f:
      case 0x013a: {
        const v = this.value();
        let n = convert(v, num(v) >= -32768 && num(v) <= 32767 ? T.int : T.long).v as number;
        if (n < 0) n += v.t === T.long || n < -32768 ? 4294967296 : 65536;
        return this.push(string(n.toString(code === 0x011f ? 16 : 8).toUpperCase()));
      }
      case 0x012a:
        return this.push(string(this.text().replace(/[A-Z]/g, (c) => c.toLowerCase())));
      case 0x0159:
        return this.push(string(this.text().replace(/[a-z]/g, (c) => c.toUpperCase())));
      case 0x012b:
        return this.push(string(this.text().replace(/^ +/, "")));
      case 0x0145:
        return this.push(string(this.text().replace(/ +$/, "")));
      case 0x012c:
      case 0x0142: {
        const n = this.length();
        const s = this.text();
        return this.push(string(code === 0x012c ? s.slice(0, n) : s.slice(Math.max(0, s.length - n))));
      }
      case 0x0132:
      case 0x0133: {
        const n = code === 0x0133 ? this.length() : undefined;
        const start = this.integer();
        if (start < 1) fail("Illegal function call");
        const s = this.text();
        return this.push(string(s.slice(start - 1, n === undefined ? undefined : start - 1 + n)));
      }
      case 0x0124:
      case 0x0125: {
        const find = this.text();
        const s = this.text();
        const start = code === 0x0125 ? this.integer() : 1;
        if (start < 1) fail("Illegal function call");
        const found = start > s.length ? 0 : s.indexOf(find, start - 1) + 1;
        return this.push(int(found));
      }
      case 0x012d: {
        const item = this.pop();
        if ("cell" in item && item.cell.kind === "record") return this.push(long(this.size(item.cell)));
        const v = this.valueOf(item);
        if (v.t === T.string) return this.push(long((v.v as string).length));
        return this.push(long("cell" in item ? this.size(item.cell) : unsupported("LEN of a number")));
      }
      case 0x014e:
        return this.push(string(" ".repeat(this.length())));
      case 0x0153: {
        const c = this.value();
        const n = this.length();
        if (c.t === T.string && !(c.v as string)) fail("Illegal function call");
        const ch = c.t === T.string ? (c.v as string)[0]! : String.fromCharCode(this.byte(num(c)));
        return this.push(string(ch.repeat(n)));
      }
      case 0x0151: {
        const v = this.value();
        const body = format(convert(v, v.t));
        return this.push(string(num(v) < 0 ? body : ` ${body}`));
      }
      case 0x015a:
        return this.push(parseValue(this.text()));
      case 0x0128:
      case 0x0129:
      case 0x0157:
      case 0x0158: {
        const dimension = code === 0x0129 || code === 0x0158 ? this.integer() : 1;
        const item = this.pop();
        if (!("array" in item)) return unsupported("LBOUND/UBOUND");
        const bounds = item.array.map.get(item.array.key)?.bounds[dimension - 1] ?? fail("Subscript out of range");
        return this.push(int(bounds[code <= 0x0129 ? 0 : 1]));
      }
      case 0x0143:
        return this.push(single(this.random()));
      case 0x0144:
        return this.push(single(this.random(this.value())));
      case 0x00e1:
        return this.randomize(this.value());

      // strings in place
      case 0x00c4:
      case 0x00e6: {
        const cell = this.cell();
        const s = this.text();
        if (cell.kind !== "scalar" || cell.t !== T.string) return unsupported("LSET of a record");
        const width = (cell.v as string).length;
        const cut = s.slice(0, width);
        cell.v = code === 0x00c4 ? cut.padEnd(width) : cut.padStart(width);
        return;
      }
      case 0x00c5:
      case 0x00c6: {
        const cell = this.cell();
        const source = this.text();
        const n = code === 0x00c6 ? this.length() : undefined;
        const start = this.integer();
        if (cell.kind !== "scalar" || cell.t !== T.string) return fail("Type mismatch");
        const s = cell.v as string;
        if (start < 1 || start > s.length) fail("Illegal function call");
        const count = Math.min(n ?? source.length, source.length, s.length - start + 1);
        cell.v = s.slice(0, start - 1) + source.slice(0, count) + s.slice(start - 1 + count);
        return;
      }

      // screen
      case 0x00cd: // OPTION BASE
      case 0x00ce:
        this.optionBase = code - 0x00cd;
        return;
      case 0x00a1: // CLEAR: the stack size has no meaning here
        this.frame.stack.length = 0;
        this.clear();
        return;
      case 0x00eb: // SLEEP waits; nothing it does can be seen
        return;
      case 0x017b:
        this.pop();
        return;
      case 0x00c7:
        return this.files.makeDirectory(this.text());
      case 0x009e:
        return this.files.changeDirectory(this.text());
      case 0x00e5:
        return this.files.removeDirectory(this.text());
      case 0x0043: // CHAIN keeps files and COMMON; RUN a file keeps neither
      case 0x0071: {
        const name = this.text();
        const file = this.files.contents(/\.[^\\]*$/.test(name) ? name : `${name}.BAS`);
        const end = file.indexOf(0x1a);
        const source = String.fromCharCode(...(end < 0 ? file : file.slice(0, end)));
        if (code === 0x0071) this.files.open.clear();
        throw new Chain(source, code === 0x0043 ? this.common.map((c) => c) : []);
      }
      case 0x00a7:
      case 0x00ef:
        return this.setClock(code === 0x00a7, this.text());
      case 0x00c2: // LOCK and UNLOCK: nothing else shares the files
      case 0x00f2: {
        const flags = args[0]!;
        if (flags & 0x8000) this.pop();
        if (flags & 0x4000) this.pop();
        this.fileNumber = undefined;
        return;
      }
      case 0x00ab: {
        const m = /^([^= ]+)[= ](.*)$/.exec(this.text()) ?? fail("Illegal function call");
        this.environment.set(m[1]!.toUpperCase(), m[2]!);
        return;
      }
      case 0x0114: {
        const name = this.value();
        if (name.t !== T.string) return unsupported("ENVIRON$(n)");
        const found = this.environment.get(name.v as string);
        return this.push(string(found ?? ""));
      }
      case 0x00f0: // TRON and TROFF: tracing is shown in the editor, not in the output
      case 0x00f1:
        return;
      case 0x0116: // no device ever fails here
        return this.push(int(0));
      case 0x0117:
        return this.push(string(""));
      case 0x00f5:
        this.view = undefined;
        return;
      case 0x00f6: {
        const bottom = this.integer();
        const top = this.integer();
        if (top < 1 || bottom > 25 || top > bottom) fail("Illegal function call");
        this.view = [top, bottom];
        this.row = top;
        this.col = 1;
        return;
      }
      case 0x00f8: {
        // 0173 stands for an argument that was left out
        const noRows = this.ops[at - 1]?.code === 0x0173;
        const first = this.frame.stack.at(-2);
        if (!noRows && first && "value" in first && first.value.t === T.string) return unsupported("WIDTH device, n");
        const height = noRows ? undefined : this.integer();
        const width = this.frame.stack.length ? this.integer() : undefined;
        if (width !== undefined) {
          if (width !== 40 && width !== 80) fail("Illegal function call");
          this.screen.width = width;
        }
        if (height !== undefined && ![25, 30, 43, 50, 60].includes(height)) fail("Illegal function call");
        return;
      }
      case 0x00f9: {
        const width = this.integer();
        if (width < 1 || width > 255) fail("Illegal function call");
        this.printer.width = width === 255 ? Infinity : width;
        return;
      }
      case 0x00fa: { // WIDTH #n and WIDTH device
        const width = this.integer();
        if (width < 1 || width > 255) fail("Illegal function call");
        const file = this.takeFile();
        file.stream.width = width === 255 ? Infinity : width;
        return;
      }
      // memory
      case 0x00a8:
        this.segment = undefined;
        return;
      case 0x00a9: {
        const segment = this.integer();
        if (segment < -32768 || segment > 65535) fail("Overflow");
        this.segment = segment & 0xffff;
        return;
      }
      case 0x013b:
        return this.push(int(this.peek(this.address(this.integer()))));
      case 0x00d7: {
        const value = this.integer();
        const address = this.address(this.integer());
        if (value < -255 || value > 255) fail("Illegal function call");
        return this.poke(address, value & 0xff);
      }
      case 0x009d: {
        const length = this.integer() & 0xffff;
        const offset = this.integer() & 0xffff;
        const name = this.text();
        const start = this.address(offset);
        const header = [0xfd, this.segment! & 0xff, this.segment! >> 8, offset & 0xff, offset >> 8];
        const data = Array.from({ length }, (_, i) => this.peek(start + i));
        this.files.save(name, [...header, length & 0xff, length >> 8, ...data]);
        return;
      }
      case 0x009b:
      case 0x009c: {
        const given = code === 0x009c ? this.integer() & 0xffff : undefined;
        const data = this.files.contents(this.text());
        if (data[0] !== 0xfd) fail("Bad file mode");
        const saved = data[3]! | (data[4]! << 8);
        const start = this.address(given ?? saved);
        const length = data[5]! | (data[6]! << 8);
        for (let i = 0; i < length; i++) this.poke(start + i, data[7 + i] ?? 0);
        return;
      }
      // hardware and the shell, all the host's
      case 0x0121: {
        const ports = this.host.ports ?? unsupported("INP (Host.ports)");
        return this.push(int(ports.in(this.port()) & 0xff));
      }
      case 0x00cf: {
        const value = this.integer();
        const port = this.port();
        if (value < 0 || value > 255) fail("Illegal function call");
        (this.host.ports ?? unsupported("OUT (Host.ports)")).out(port, value);
        return;
      }
      case 0x0077:
      case 0x0078: {
        const flip = code === 0x0078 ? this.integer() & 0xff : 0;
        const mask = this.integer() & 0xff;
        const port = this.port();
        const ports = this.host.ports ?? unsupported("WAIT (Host.ports)");
        if (!((ports.in(port) ^ flip) & mask)) {
          // try again as one more step
          this.frame.stack.push({ value: int(port) }, { value: int(mask) });
          if (code === 0x0078) this.push(int(flip));
          if (this.steps >= this.limit) throw new Stop("step limit");
          this.pc = at;
        }
        return;
      }
      case 0x00ea: {
        const command = this.frame.stack.length ? this.text() : "";
        if (!this.host.shell) return unsupported("SHELL (Host.shell)");
        this.host.shell(command);
        return;
      }
      case 0x00b7: {
        const text = this.text();
        const external = this.takeFile().external ?? fail("Illegal function call");
        (external.control ?? unsupported("IOCTL (Device.control)")).call(external, text);
        return;
      }
      case 0x0127: {
        const file = this.fileNumber === undefined ? this.files.get(this.integer()) : this.takeFile();
        const external = file.external ?? fail("Illegal function call");
        return this.push(string((external.status ?? unsupported("IOCTL$ (Device.status)")).call(external)));
      }
      case 0x00a3:
        this.frame.stack.length = 0;
        if (this.graphics) this.graphics.clear();
        this.clearScreen();
        return;
      // graphics
      case 0x007e:
      case 0x007f:
      case 0x0080: {
        // CIRCLE's aspect, end and start follow the values they take
        const item = this.pop();
        if (!("missing" in item))
          this.arc[code === 0x007e ? "aspect" : code === 0x007f ? "end" : "start"] = num(this.valueOf(item));
        return;
      }
      case 0x009f:
      case 0x00a0: {
        const g = this.screenMode();
        const given = code === 0x00a0 ? this.frame.stack.pop() : undefined;
        const colour = given && !("missing" in given) ? convert(this.valueOf(given), T.int).v as number : undefined;
        const radius = this.number();
        const y = this.number();
        const x = this.number();
        const arc = this.arc;
        this.arc = {};
        return g.circle(x, y, radius, g.attribute(colour), arc);
      }
      case 0x00d0:
      case 0x00d1: {
        const g = this.screenMode();
        // x, y, then paint, border and background, each there or left out
        if (code === 0x00d1) this.value();
        const rest = this.frame.stack.splice(0);
        if (rest.length < 2) return unsupported("PAINT's arguments");
        const [x, y] = rest.slice(0, 2).map((i) => num(this.valueOf(i))) as [number, number];
        const [first, second] = rest.slice(2).map((i) => ("missing" in i ? undefined : this.valueOf(i)));
        const fill = first?.t === T.string ? (first.v as string) : g.attribute(first && (convert(first, T.int).v as number));
        const border = second ? g.attribute(convert(second, T.int).v as number) : typeof fill === "number" ? fill : g.foreground;
        return g.paint(x, y, fill, border);
      }
      case 0x00aa:
        return draw(this.screenMode(), this.pen, this.text(), (p) => this.pointee(p));
      case 0x00b4: {
        const g = this.screenMode();
        const target = this.imageStore(this.pop());
        const y2 = this.number();
        const x2 = this.number();
        const y1 = this.number();
        const x1 = this.number();
        return target.write(g.get(x1, y1, x2, y2));
      }
      case 0x00b5: {
        const g = this.screenMode();
        const source = this.imageStore(this.pop());
        const y = this.number();
        const x = this.number();
        const actions: Record<number, Action> = { 0: "or", 1: "and", 2: "preset", 3: "pset", 4: "xor", 0xffff: "xor" };
        return g.put(x, y, (i) => source.read(i), actions[args[0]!] ?? unsupported("PUT's action"));
      }
      case 0x00d4: {
        const palette = this.graphics?.palette ?? this.textPalette;
        const store = this.imageStore(this.pop());
        const colours = palette.map((_, i) => store.number(i));
        colours.forEach((c, i) => c >= 0 && (palette[i] = c));
        return;
      }
      case 0x00e7:
        return this.setScreen(this.popItems(this.frame.stack.length));
      case 0x0081: // coordinates stay on the stack; STEP makes them relative to the last point
        return;
      case 0x0082:
      case 0x0084: {
        const y = this.number();
        const x = this.number();
        // 0084 is relative to the line's first point, which is on the stack in front of it
        const first = code === 0x0084 && this.frame.stack.length >= 2 ? this.frame.stack.slice(-2) : undefined;
        const g = this.screenMode();
        const [bx, by] = first ? first.map((i) => num(this.valueOf(i))) as [number, number] : [g.x, g.y];
        this.push({ t: T.single, v: bx + x });
        this.push({ t: T.single, v: by + y });
        return;
      }
      case 0x0083:
        return;
      case 0x00d8:
      case 0x00d9:
      case 0x00da:
      case 0x00db: {
        const g = this.screenMode();
        const given = code === 0x00d9 || code === 0x00db ? this.integer() : undefined;
        const y = this.number();
        const x = this.number();
        g.set(x, y, g.attribute(given, code <= 0x00d9 ? g.background : g.foreground));
        return;
      }
      case 0x013f:
        return this.push(single(this.screenMode().current(this.integer())));
      case 0x0140: {
        const y = this.number();
        const x = this.number();
        return this.push(int(this.screenMode().point(x, y)));
      }
      case 0x013e: {
        const what = this.integer();
        const value = this.number();
        return this.push(single(this.screenMode().map(value, what)));
      }
      case 0x00bb:
      case 0x00bc:
      case 0x00bd:
      case 0x00be: {
        const g = this.screenMode();
        const style = code >= 0x00bd ? this.integer() & 0xffff : undefined;
        const colour = code === 0x00bc || code === 0x00be ? this.integer() : undefined;
        const y2 = this.number();
        const x2 = this.number();
        // without a first point the line starts at the last one
        const y1 = this.frame.stack.length ? this.number() : g.y;
        const x1 = this.frame.stack.length ? this.number() : g.x;
        g.line(x1, y1, x2, y2, g.attribute(colour), args[0]!, style);
        return;
      }
      case 0x00f3:
      case 0x00f7: {
        const g = this.screenMode();
        // 0173 stands for a colour left out and pushes nothing
        const given = this.frame.stack.length - 4;
        let fill: number | undefined;
        let border: number | undefined;
        if (given === 2) [fill, border] = [this.integer(), this.integer()].reverse() as [number, number];
        else if (given === 1) {
          if (this.ops[at - 1]?.code === 0x0173) fill = this.integer();
          else border = this.integer();
        }
        const box = this.popItems(4).map((i) => num(this.valueOf(i))) as [number, number, number, number];
        g.setView(box, code === 0x00f7, fill, border);
        return;
      }
      case 0x00f4:
        return this.screenMode().setView(undefined, false);
      case 0x00fb:
      case 0x00fd: {
        const box = this.popItems(4).map((i) => num(this.valueOf(i))) as [number, number, number, number];
        return this.screenMode().setWindow(box, code === 0x00fd);
      }
      case 0x00fc:
        return this.screenMode().setWindow(undefined, false);
      case 0x00d2: {
        const g = this.graphics;
        if (!g) return this.textPalette.forEach((_, i) => (this.textPalette[i] = i));
        g.palette.forEach((_, i) => (g.palette[i] = i));
        return;
      }
      case 0x00d3: {
        const palette = this.graphics?.palette ?? this.textPalette;
        const colour = this.integer();
        const attribute = this.integer();
        if (attribute < 0 || attribute >= palette.length || colour < -1) fail("Illegal function call");
        if (colour >= 0) palette[attribute] = colour;
        return;
      }
      case 0x00d5: {
        const to = this.integer();
        const from = this.integer();
        if (this.graphics) return this.graphics.copyPage(from, to);
        // text: page 0 is the one shown and written
        if (from < 0 || from > 7 || to < 0 || to > 7) fail("Illegal function call");
        const page = from === 0 ? [this.characters.slice(), this.attributes.slice()] : this.textPages.get(from);
        const [characters, attributes] = page ?? [new Uint8Array(2000).fill(32), new Uint8Array(2000).fill(7)];
        if (to === 0) {
          this.characters.set(characters!);
          this.attributes.set(attributes!);
        } else this.textPages.set(to, [characters!.slice(), attributes!.slice()]);
        return;
      }
      case 0x00c1: {
        const items = this.frame.stack.splice(0);
        const [row, col] = items;
        if (row && !("missing" in row)) this.row = convert(this.valueOf(row), T.int).v as number;
        if (col && !("missing" in col)) this.col = convert(this.valueOf(col), T.int).v as number;
        if (this.row < 1 || this.row > this.textRows() || this.col < 1 || this.col > this.screen.width)
          fail("Illegal function call");
        // PRINT carries on from the cursor
        this.screen.column = this.col - 1;
        return;
      }
      case 0x00a4: {
        if (this.graphics) return this.graphicsColour(this.popItems(this.frame.stack.length));
        // text mode: foreground (above 15 blinks), background, border
        const [fg, bg] = this.frame.stack.splice(0);
        const given = (item: Item | undefined, limit: number): number | undefined => {
          if (!item || "missing" in item) return undefined;
          const v = convert(this.valueOf(item), T.int).v as number;
          return v >= 0 && v <= limit ? v : fail("Illegal function call");
        };
        const front = given(fg, 31);
        const back = given(bg, 7);
        if (front !== undefined) this.attribute = (this.attribute & 0x70) | (front & 15) | ((front & 16) << 3);
        if (back !== undefined) this.attribute = (this.attribute & 0x8f) | (back << 4);
        return;
      }
      case 0x0147:
      case 0x0148: {
        const what = code === 0x0148 ? this.integer() : 0;
        const col = this.integer();
        const row = this.integer();
        if (row < 1 || row > 25 || col < 1 || col > this.screen.width) fail("Illegal function call");
        const at = (row - 1) * 80 + col - 1;
        return this.push(int(what ? this.attributes[at]! : this.characters[at]!));
      }

      // devices a silent machine ignores
      case 0x009a:
        return;
      case 0x00d6:
        this.pop();
        return;
      case 0x00ec:
        this.pop();
        this.pop();
        return;
      case 0x0150:
      case 0x0152:
      case 0x013c:
      case 0x013d:
        this.pop();
        return this.push(int(0));
      // events: the device word, then ON ... GOSUB's label or ON, OFF, STOP
      case 0x0027:
      case 0x0029:
      case 0x002f:
      case 0x0031:
      case 0x0033: {
        const n = this.integer();
        const device = { 0x27: "com", 0x29: "key", 0x2f: "play", 0x31: "strig", 0x33: "timer" }[code]!;
        if (device === "timer" && (n < 1 || n > 86400)) fail("Illegal function call");
        this.lastTrap = this.event(device, n);
        return;
      }
      case 0x002d:
      case 0x002e:
      case 0x0032:
        this.lastTrap = this.event({ 0x2d: "pen", 0x2e: "play", 0x32: "timer" }[code]!, 0);
        return;
      case 0x0028:
        this.lastTrap!.label = args[0]!;
        return;
      case 0x002a:
      case 0x002b:
      case 0x002c: {
        const trap = this.lastTrap!;
        if (code === 0x002b && trap.state === "off") trap.since = this.now().seconds;
        trap.state = code === 0x002b ? "on" : code === 0x002c ? "stop" : "off";
        if (code === 0x002a) trap.pending = false;
        return;
      }
      case 0x0030:
      case 0x017a:
        return unsupported("SIGNAL and UEVENT");
      case 0x00b8:
        return this.keyList(args[0]!);
      case 0x00b9: {
        const s = this.text();
        const n = this.integer();
        if (n >= 1 && n <= 10) this.keys[n - 1] = s.slice(0, 15);
        else if (n < 15 || n > 25) unsupported("KEY n beyond 10"); // 15 to 25 define trap keys
        return;
      }

      // files
      case 0x00c9:
      case 0x00ca: {
        const length = code === 0x00ca ? this.integer() : undefined;
        const n = this.fileNumber ?? this.integer();
        this.fileNumber = undefined;
        // the high bits are ACCESS and LOCK, which one program alone cannot notice
        this.files.openFile(n, this.text(), args[0]! & 0x3f, length, this.devices());
        return;
      }
      case 0x00cb: // OPEN "mode", #n, name [, length]
      case 0x00cc: {
        const length = code === 0x00cc ? this.integer() : undefined;
        const name = this.text();
        const n = this.fileNumber ?? this.integer();
        this.fileNumber = undefined;
        const letter = this.text().slice(0, 1).toUpperCase();
        const modes: Record<string, number> = { O: 2, I: 1, R: 4, B: 0x20, A: 8 };
        this.files.openFile(n, name, modes[letter] ?? fail("Bad file mode"), length, this.devices());
        return;
      }
      case 0x00a2: {
        const count = args[0]!;
        if (!count) this.files.open.clear();
        for (let i = 0; i < count; i++) this.files.close(this.integer());
        return;
      }
      case 0x00e4:
        this.files.open.clear();
        return;
      case 0x00ba:
        return this.files.kill(this.text());
      case 0x00c8: {
        const to = this.text();
        return this.files.rename(this.text(), to);
      }
      case 0x0085:
        return this.field();
      case 0x00b0:
      case 0x00b1:
      case 0x00b2:
      case 0x00b3:
      case 0x00dc:
      case 0x00dd:
      case 0x00de:
      case 0x00df:
        return this.record_(code);
      case 0x00e8: {
        const position = this.integer();
        const file = this.takeFile();
        if (position < 1) fail("Bad record number");
        if (file.mode === Access.random) file.at = (position - 1) * file.recordLength;
        else file.at = position - 1;
        file.record = position - 1;
        return;
      }
      case 0x0115:
      {
        const f = this.files.get(this.integer());
        return this.push(int((f.mode === Access.random ? f.short : f.ended) ? -1 : 0));
      }
      case 0x012f:
        return this.push(long(this.files.get(this.integer()).data.length));
      case 0x012e: {
        const f = this.files.get(this.integer());
        if (f.mode === Access.random) return this.push(long(f.record));
        return this.push(long(f.mode === Access.binary ? f.at : Math.max(1, Math.ceil(f.at / 128))));
      }
      case 0x0149: {
        const f = this.files.get(this.integer());
        return this.push(long(f.mode === Access.random ? f.record + 1 : f.at + 1));
      }
      case 0x011e:
        return this.push(int(this.files.free()));
      case 0x011b: {
        const what = this.integer();
        const f = this.files.get(this.integer());
        if (what !== 1) return unsupported("FILEATTR(n, 2)");
        return this.push(long(f.mode));
      }
      case 0x0122:
      case 0x0123: {
        if (code === 0x0122) {
          const count = this.integer();
          let typed = "";
          while (typed.length < count) {
            const key = this.host.inkey();
            if (!key) throw new Stop("waiting for input");
            typed += key;
          }
          return this.push(string(typed.slice(0, count)));
        }
        const n = this.fileNumber ?? this.integer();
        this.fileNumber = undefined;
        const count = this.integer();
        const bytes = this.files.get(n).read(count);
        if (bytes.length < count) fail("Input past end of file");
        return this.push(string(String.fromCharCode(...bytes)));
      }
      default:
        return unsupported(
          `${NOT_IMPLEMENTED[code] ?? "statement"} (p-code ${code.toString(16).padStart(4, "0")}, line ${op.line + 1})`,
        );
    }
  }

  // Not transcribed
  private length(): number {
    const n = this.integer();
    if (n < 0 || n > 32767) fail("Illegal function call");
    return n;
  }

  // Not transcribed
  private byte(n: number): number {
    const v = roundEven(n);
    return v >= 0 && v <= 255 ? v : fail("Illegal function call");
  }

  // Not transcribed
  private math(f: (x: number) => number): void {
    const v = this.value();
    const t = v.t === T.long || v.t === T.double ? T.double : T.single;
    this.push(result(f(num(v)), t));
  }

  // Not transcribed
  private binary(code: number): void {
    const b = this.value();
    const a = this.value();
    this.push(operate(code, a, b));
  }

  // Not transcribed: the generator QuickBASIC is known to use; matches test/programs/rnd.bas
  private random(argument?: Value): number {
    const x = argument === undefined ? 1 : num(argument);
    if (x < 0) {
      const bytes = toBytes(convert(argument!, T.single));
      const bits = fromBytes(bytes, T.long).v as number;
      this.seed = ((bits & 0xffffff) + (bits >>> 24)) & 0xffffff;
    }
    if (x !== 0) this.seed = Number((BigInt(this.seed) * 0xfd43fdn + 0xc39ec3n) & 0xffffffn);
    return this.seed / 0x1000000;
  }

  // Not transcribed: likewise
  private randomize(value: Value): void {
    const bytes = toBytes(convert(value, T.double));
    const high = fromBytes(bytes.slice(4), T.long).v as number;
    const mixed = (high ^ (high >>> 16)) & 0xffff;
    this.seed = (this.seed & 0xff0000ff) | (mixed << 8);
  }

  // Not transcribed: KEY LIST for the ten function keys
  private keyList(what: number): void {
    if (what !== 2) return;
    this.keys.forEach((s, i) => {
      const shown = s.replace(/\r/g, " ");
      this.screen.write(`F${i + 1}${i < 9 ? " " : ""} ${shown}`);
      this.screen.newline();
    });
  }

  // Not transcribed
  private field(): void {
    const file = this.takeFile();
    let offset = 0;
    // widths and variables follow, each closed by 0086
    while (this.pc < this.ops.length && this.ops[this.pc]!.line === this.ops[this.pc - 1]!.line) {
      const op = this.ops[this.pc++]!;
      if (op.code !== 0x0086) {
        this.step(op, this.pc - 1);
        continue;
      }
      const cell = this.cell();
      const width = this.length();
      if (cell.kind !== "scalar" || cell.t !== T.string) fail("Type mismatch");
      if (offset + width > file.recordLength) fail("FIELD overflow");
      const from = offset;
      offset += width;
      this.fields.push({ file, cell: cell as Extract<Cell, { kind: "scalar" }>, from, width });
      (cell as Extract<Cell, { kind: "scalar" }>).v = String.fromCharCode(...file.buffer.slice(from, from + width));
      if (this.ops[this.pc]?.line !== op.line) break;
    }
  }

  private readonly fields: { file: OpenFile; cell: Extract<Cell, { kind: "scalar" }>; from: number; width: number }[] = [];

  // Not transcribed
  private size(cell: Cell): number {
    if (cell.kind === "record") return [...cell.fields.values()].reduce((n, c) => n + this.size(c), 0);
    if (cell.t === T.string) return cell.length || (cell.v as string).length;
    return [0, 2, 4, 4, 8][cell.t]!;
  }

  // Not transcribed
  private image(cell: Cell): string {
    if (cell.kind === "record") return [...cell.fields.values()].map((c) => this.image(c)).join("");
    if (cell.t === T.string) return cell.v as string;
    return toBytes({ t: cell.t, v: cell.v });
  }

  // Not transcribed
  private load(cell: Cell, bytes: string): void {
    if (cell.kind === "record") {
      let at = 0;
      for (const c of cell.fields.values()) {
        const n = this.size(c);
        this.load(c, bytes.slice(at, at + n));
        at += n;
      }
    } else if (cell.t === T.string) cell.v = bytes;
    else cell.v = fromBytes(bytes, cell.t).v;
  }

  // GET and PUT
  // Not transcribed
  private record_(code: number): void {
    const put = code >= 0x00dc;
    const hasVariable = code === 0x00b2 || code === 0x00b3 || code === 0x00de || code === 0x00df;
    const hasPosition = code === 0x00b1 || code === 0x00b3 || code === 0x00dd || code === 0x00df;
    const variable = hasVariable ? this.cell() : undefined;
    const position = hasPosition ? this.integer() : undefined;
    const file = this.takeFile();
    const random = file.mode === Access.random;
    if (!random && file.mode !== Access.binary) fail("Bad file mode");
    if (position !== undefined) {
      if (position < 1) fail("Bad record number");
      file.at = (position - 1) * (random ? file.recordLength : 1);
    }
    const start = file.at;
    const mine = this.fields.filter((f) => f.file === file);
    if (put) {
      let bytes: number[];
      if (variable) {
        let s = this.image(variable);
        // a variable-length string in a random file carries its length
        if (random && variable.kind === "scalar" && variable.t === T.string && !variable.length)
          s = toBytes(int(s.length)) + s;
        bytes = Array.from(s, (c) => c.charCodeAt(0));
        if (random && bytes.length > file.recordLength) fail("Bad record length");
      } else {
        for (const f of mine)
          for (let i = 0; i < f.width; i++) file.buffer[f.from + i] = (f.cell.v as string).charCodeAt(i) || 0;
        bytes = [...file.buffer];
      }
      file.write(bytes);
    } else if (variable) {
      let n = this.size(variable);
      if (random && variable.kind === "scalar" && variable.t === T.string && !variable.length)
        n = num(fromBytes(String.fromCharCode(...file.read(2)), T.int));
      const bytes = file.read(n);
      file.short = bytes.length < n;
      while (bytes.length < n) bytes.push(0);
      this.load(variable, String.fromCharCode(...bytes));
    } else {
      const bytes = file.read(file.recordLength);
      file.short = bytes.length < file.recordLength;
      while (bytes.length < file.recordLength) bytes.push(0);
      file.buffer = bytes;
      for (const f of mine) f.cell.v = String.fromCharCode(...bytes.slice(f.from, f.from + f.width));
    }
    if (random) {
      file.record = start / file.recordLength + 1;
      file.at = start + file.recordLength;
    }
  }
}

// Not transcribed
const two = (n: number): string => String(n).padStart(2, "0");

// Not transcribed
const wordsToBytes = (words: number[]): string =>
  words.map((w) => String.fromCharCode(w & 0xff, w >> 8)).join("");

// Not transcribed
const inRange = (loop: { limit: number; step: number; cell: Cell }): boolean => {
  // Not transcribed
  const v = (loop.cell as Extract<Cell, { kind: "scalar" }>).v as number;
  return loop.step >= 0 ? v <= loop.limit : v >= loop.limit;
};

// Not transcribed
const compare = (a: Value, b: Value): number => {
  if ((a.t === T.string) !== (b.t === T.string)) fail("Type mismatch");
  // mixed precision compares at the lower one
  if (a.t === T.single && b.t === T.double) b = convert(b, T.single);
  if (b.t === T.single && a.t === T.double) a = convert(a, T.single);
  return a.v < b.v ? -1 : a.v > b.v ? 1 : 0;
};

/** 1 '=', 2 '<', 3 '>', 4 '<=', 5 '>=', 6 '<>' */
// Not transcribed
const relation = (r: number, c: number): boolean => [c === 0, c < 0, c > 0, c <= 0, c >= 0, c !== 0][r - 1]!;

const RELATIONS: Record<number, number> = { 0x0103: 1, 0x0163: 2, 0x015f: 3, 0x0162: 4, 0x015e: 5, 0x0171: 6 };

// Not transcribed
const result = (v: number, t: number): Value =>
  t === T.single ? { ...convert({ t: T.double, v }, T.double), t } : convert({ t: T.double, v }, t);

// Not transcribed: result types as observed in test/programs/numbers*.bas
function operate(code: number, a: Value, b: Value): Value {
  const r = RELATIONS[code];
  if (r !== undefined) return int(relation(r, compare(a, b)) ? -1 : 0);
  if (a.t === T.string || b.t === T.string) {
    if (code === 0x0100) {
      const s = str(a) + str(b);
      return s.length > 32767 ? fail("Out of string space") : string(s);
    }
    return fail("Type mismatch");
  }
  // Not transcribed
  const either = (t: number): boolean => a.t === t || b.t === t;
  const sum = either(T.double) || (either(T.single) && either(T.long))
    ? T.double
    : either(T.single)
      ? T.single
      : either(T.long)
        ? T.long
        : T.int;
  const x = a.v as number;
  const y = b.v as number;
  // a SINGLE result stays in extended precision until it is stored
  // Not transcribed
  const make = (v: number, t: number): Value => result(v, t);
  switch (code) {
    case 0x0100:
      return make(x + y, sum);
    case 0x0177:
      return make(x - y, sum);
    case 0x0170:
      return make(x * y, sum);
    case 0x0102:
    case 0x0176: {
      const low = (v: Value): boolean => v.t === T.int || v.t === T.single;
      const t = low(a) && low(b) ? T.single : T.double;
      if (code === 0x0102) return y === 0 ? fail("Division by zero") : make(x / y, t);
      const p = x ** y;
      return Number.isNaN(p) ? fail("Illegal function call") : make(p, t);
    }
  }
  const t = either(T.long) || either(T.double) ? T.long : T.int;
  const i = convert(a, t).v as number;
  const j = convert(b, t).v as number;
  switch (code) {
    case 0x0160:
    case 0x016f:
      if (j === 0) return fail("Division by zero");
      return make(code === 0x0160 ? Math.trunc(i / j) : i % j, t);
    case 0x0101:
      return make(i & j, t);
    case 0x0175:
      return make(i | j, t);
    case 0x0179:
      return make(i ^ j, t);
    case 0x0104:
      return make(~(i ^ j), t);
    case 0x0161:
      return make(~i | j, t);
    default:
      return unsupported(`operator ${code.toString(16)}`);
  }
}


