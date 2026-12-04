// The pass over the whole program before it runs: procedures, labels, DATA, TYPEs, variable types and where
// blocks end.
//
// Not transcribed. The original does this while compiling p-code to threaded code (segment 14FB).
import type { SymbolTables } from "../parser/symbols.ts";
import { text, type Op } from "./decode.ts";
import { compileFail, T, unsupported } from "./values.ts";

export interface VarType {
  /** 1..5, or 6 for a record. */
  t: number;
  record?: number;
  length?: number;
}

export interface TypeDef {
  fields: { id: number; type: VarType }[];
}

export interface Param {
  id: number;
  type: VarType;
  array: boolean;
}

export interface Proc {
  /** 1 SUB, 2 FUNCTION, 3 DEF FN. */
  kind: number;
  name: number;
  result: VarType;
  params: Param[];
  header: number;
  /** The operation that returns. */
  end: number;
  oneLine: boolean;
  /** Every variable keeps its value. */
  static: boolean;
  /** Keys, "s:" or "a:" and the variable. */
  shared: Set<string>;
  statics: Set<string>;
  declared: Map<number, VarType>;
}

export interface Program {
  ops: Op[];
  procs: Map<number, Proc>;
  headers: Map<number, Proc>;
  labels: Map<number, number>;
  data: string[];
  dataAt: Map<number, number>;
  types: Map<number, TypeDef>;
  /** Per operation that names a variable. */
  opType: Map<number, VarType>;
  jump: Map<number, number>;
  exit: Map<number, number>;
  otherwise: Map<number, number>;
  /** DIM SHARED and COMMON SHARED. */
  shared: Set<string>;
  /** Where statements begin, ascending. */
  starts: number[];
  /** Per operation, the last line number at or before it. */
  erl: number[];
}

export const keyOf = (id: number, type: VarType): string => `${id}:${type.t}`;

// Not transcribed
export const isCaseLine = (ops: Op[], at: number): boolean => {
  const line = ops[at]!.line;
  for (let i = at; ops[i]?.line === line; i++) if (ops[i]!.code >= 0x003a && ops[i]!.code <= 0x0042) return true;
  return false;
};

const isExpression = (code: number): boolean =>
  code >= 0x0100 || (code >= 0x000b && code <= 0x0013 && code !== 0x000c && code !== 0x000f && code !== 0x0012);

const VARIABLE = new Set([0x000b, 0x000c, 0x000d, 0x000e, 0x000f, 0x0010]);

/** The items of one DATA statement. */
// Not transcribed
export function dataItems(line: string): string[] {
  const items: string[] = [];
  let i = 0;
  for (;;) {
    while (line[i] === " ") i++;
    let item = "";
    if (line[i] === '"') {
      i++;
      while (i < line.length && line[i] !== '"') item += line[i++];
      i++;
      while (line[i] === " ") i++;
    } else {
      while (i < line.length && line[i] !== ",") item += line[i++];
      item = item.replace(/[ \0]+$/, "");
    }
    items.push(item);
    if (line[i] !== ",") return items;
    i++;
  }
}

// Not transcribed
export function link(ops: Op[], symbols: SymbolTables): Program {
  const p: Program = {
    ops,
    procs: new Map(),
    headers: new Map(),
    labels: new Map(),
    data: [],
    dataAt: new Map(),
    types: new Map(),
    opType: new Map(),
    jump: new Map(),
    exit: new Map(),
    otherwise: new Map(),
    shared: new Set(),
    starts: [],
    erl: [],
  };
  const defaults = new Array<number>(26).fill(T.single);
  const module = new Map<number, VarType>();
  const blocks: { kind: string; at: number; pending: number; exits: number[] }[] = [];
  let type: TypeDef | undefined;
  let proc: Proc | undefined;
  /** The SHARED, STATIC or DIM SHARED word of the statement being read. */
  let modifier = 0;
  let line = 0;

  const defaultType = (name: number): VarType => {
    const letter = symbols.nameAt(name).toUpperCase().replace(/^FN/, "").charCodeAt(0) - 0x41;
    return { t: defaults[letter] ?? T.single };
  };
  const typeAfter = (i: number): VarType | undefined => {
    const op = ops[i];
    if (!op) return undefined;
    if (op.code === 0x0016) return { t: op.args[0]! };
    if (op.code === 0x0015) return { t: 6, record: op.args[0]! };
    if (op.code === 0x017c) {
      if (op.args[0] !== 6) unsupported("STRING * constant name");
      return { t: T.string, length: op.args[1]! };
    }
    return undefined;
  };
  const block = (kind: string): (typeof blocks)[number] => {
    const b = blocks.at(-1);
    if (!b || b.kind !== kind) return compileFail(`${kind} block mismatch`, line);
    return b;
  };
  const exitFrom = (kind: string, at: number): void => {
    const b = blocks.findLast((x) => x.kind === kind) ?? compileFail(`EXIT without ${kind}`, line);
    b.exits.push(at);
  };
  const close = (kind: string, end: number): void => {
    const b = block(kind);
    blocks.pop();
    for (const at of b.exits) p.exit.set(at, end);
  };

  // procedures first: a name may be called ahead of its definition
  ops.forEach((op, i) => {
    if (op.code !== 0x0076 && op.code !== 0x0058 && op.code !== 0x0045) return;
    const def = op.code === 0x0045;
    const [, ...rest] = def ? op.args.slice(1) : op.args;
    const args = def ? op.args.slice(2) : op.args.slice(1);
    void rest;
    const [id, flags, count] = args as [number, number, number];
    const name = def ? id : (symbols.procedures.get(id) ?? unsupported("unknown procedure"));
    const params: Param[] = [];
    for (let k = 0; k < (count === 0xffff ? 0 : count); k++) {
      const [pid, pflags, ptype] = args.slice(3 + 3 * k, 6 + 3 * k) as [number, number, number];
      if (pflags & 0x1800) unsupported("SEG and BYVAL parameters");
      params.push({
        id: pid,
        type: ptype > 5 ? { t: 6, record: ptype } : { t: ptype },
        array: !!(pflags & 0x400),
      });
    }
    let oneLine = false;
    let end = i + 1;
    if (def) while (ops[end]?.line === op.line && ops[end]!.code !== 0x0026) end++;
    if (def && ops[end]?.code === 0x0026) oneLine = true;
    else
      while (ops[end] && ops[end]!.code !== (def ? 0x004f : 0x0051)) end++;
    if (!ops[end]) compileFail("SUB/FUNCTION without END SUB/FUNCTION", op.line);
    if (p.procs.has(name)) compileFail("Duplicate definition", op.line);
    const record: Proc = {
      kind: def ? 3 : op.code === 0x0076 ? 1 : 2,
      name,
      result: { t: flags & 7 },
      params,
      header: i,
      end,
      oneLine,
      static: !!(flags & 0x8000),
      shared: new Set(),
      statics: new Set(),
      declared: new Map(),
    };
    p.procs.set(name, record);
    p.headers.set(i, record);
  });

  for (let i = 0; i < ops.length; i++) {
    const op = ops[i]!;
    const { code, args } = op;
    const previous = ops[i - 1];
    line = op.line;
    const newStatement =
      !previous ||
      previous.line !== op.line ||
      previous.code === 0x0006 ||
      previous.code === 0x0007 ||
      previous.code === 0x005d ||
      (previous.code === 0x0049 && previous.args[0] === 0);
    if (newStatement) {
      p.starts.push(i);
      modifier = 0;
    }
    p.erl[i] = p.erl[i - 1] ?? 0;
    const header = p.headers.get(i);
    if (header) {
      if (blocks.length) compileFail("block not closed before a procedure", line);
      proc = header;
      // functions without a suffix take the default type of their name
      if (!proc.result.t) proc.result = defaultType(proc.name);
      for (const param of proc.params) proc.declared.set(param.id, param.type);
    }
    switch (code) {
      case 0x0004:
      case 0x0005:
      case 0x0034:
      case 0x0035: {
        const label = args[1]!;
        if (p.labels.has(label)) compileFail("Duplicate label", line);
        p.labels.set(label, i);
        p.dataAt.set(label, p.data.length);
        if (symbols.nameFlags(label) & 2) {
          const s = symbols.nameAt(label);
          p.erl[i] = s.charCodeAt(0) | (s.charCodeAt(1) << 8);
        }
        break;
      }
      case 0x00a6:
        p.data.push(...dataItems(text(args.slice(2), args[0]! - 3)));
        break;
      case 0x001a:
      case 0x001e:
      case 0x001f:
        modifier = code;
        break;
      case 0x001b: {
        const [, low, high] = args as [number, number, number];
        const mask = ((high << 16) | (low & ~7)) >>> 0;
        for (let k = 0; k < 26; k++) if (mask & (0x80000000 >>> k)) defaults[k] = low & 7;
        break;
      }
      case 0x0020:
        type = { fields: [] };
        p.types.set(args[1]!, type);
        break;
      case 0x0019: {
        const t = typeAfter(i + 1) ?? compileFail("AS clause required", line);
        if (!type) compileFail("Illegal outside of TYPE block", line);
        type!.fields.push({ id: args[0]!, type: t });
        i++;
        p.erl[i] = p.erl[i - 1]!;
        break;
      }
      case 0x001d:
        type = undefined;
        break;
      case 0x005d: // IF ... THEN statements
      case 0x005e: {
        // the ELSE of the same line, if any
        let depth = 0;
        for (let k = i + 1; k < ops.length && ops[k]!.line === op.line; k++) {
          const c = ops[k]!.code;
          if (c === 0x005d || c === 0x005e) depth++;
          if (
            (c === 0x0049 && ops[k]!.args[0] === 0) ||
            c === 0x004c ||
            (c === 0x004a && ops[k - 1]!.code !== 0x004c)
          ) {
            if (depth === 0) {
              p.otherwise.set(i, c === 0x004a ? k : k + 1);
              break;
            }
            depth--;
          }
        }
        if (!p.otherwise.has(i)) {
          let k = i + 1;
          while (k < ops.length && ops[k]!.line === op.line) k++;
          p.otherwise.set(i, k);
        }
        break;
      }
      case 0x0049:
      case 0x004c:
        if (code === 0x0049 && args[0] !== 0) {
          // block ELSE
          const b = block("if");
          p.otherwise.set(b.pending, i + 1);
          b.pending = -1;
          b.exits.push(i);
        } else {
          let k = i + 1;
          while (k < ops.length && ops[k]!.line === op.line) k++;
          p.jump.set(i, k);
        }
        break;
      case 0x0061:
        blocks.push({ kind: "if", at: i, pending: i, exits: [] });
        break;
      case 0x004d: {
        // ELSEIF: the branch before ends, and this test is where its failure goes
        const b = block("if");
        let k = i - 1;
        while (k >= 0 && ops[k]!.line === op.line) k--;
        p.otherwise.set(b.pending, k + 1);
        b.pending = i;
        // reaching the line from above skips to END IF
        p.jump.set(k + 1, -1);
        b.exits.push(k + 1);
        break;
      }
      case 0x0050: {
        const b = block("if");
        if (b.pending >= 0) p.otherwise.set(b.pending, i + 1);
        close("if", i + 1);
        break;
      }
      case 0x0056:
      case 0x0057:
        blocks.push({ kind: "for", at: i, pending: -1, exits: [] });
        break;
      case 0x0065:
      case 0x0066: {
        const b = block("for");
        p.jump.set(i, b.at + 1);
        p.jump.set(b.at, i + 1);
        close("for", i + 1);
        break;
      }
      case 0x0046:
      case 0x0047:
      case 0x0048:
      case 0x007a: {
        // a loop's test starts with its line or the statement before it
        let k = i - 1;
        while (k >= 0 && ops[k]!.line === op.line && isExpression(ops[k]!.code)) k--;
        blocks.push({ kind: code === 0x007a ? "while" : "do", at: i, pending: k + 1, exits: [] });
        break;
      }
      case 0x0062:
      case 0x0063:
      case 0x0064:
      case 0x0079: {
        const kind = code === 0x0079 ? "while" : "do";
        const b = block(kind);
        p.jump.set(i, b.pending);
        p.jump.set(b.at, i + 1);
        close(kind, i + 1);
        break;
      }
      case 0x0053:
        exitFrom("do", i);
        break;
      case 0x0054:
        exitFrom("for", i);
        break;
      case 0x0055: // EXIT SUB, FUNCTION, DEF
        if (!proc) compileFail("Illegal outside of SUB, FUNCTION or DEF FN", line);
        p.exit.set(i, proc!.end);
        break;
      case 0x0074:
        blocks.push({ kind: "select", at: i, pending: -1, exits: [] });
        break;
      case 0x003a:
      case 0x003b:
      case 0x003c:
      case 0x003d:
      case 0x003e:
      case 0x003f:
      case 0x0040:
      case 0x0041:
      case 0x0042: {
        const b = block("select");
        let first = i;
        while (first > 0 && ops[first - 1]!.line === op.line) first--;
        if (b.pending !== first) {
          if (b.pending >= 0) {
            p.otherwise.set(b.at, first);
            b.exits.push(first);
            p.jump.set(first, -1);
          }
          b.pending = first;
        }
        // the last test of the line goes on to the next CASE if nothing matched
        let end = i + 1;
        while (ops[end]?.line === op.line && isCaseLine(ops, end)) end++;
        if (end === i + 1) b.at = i;
        break;
      }
      case 0x0052: {
        const b = block("select");
        p.otherwise.set(b.at, i);
        close("select", i);
        break;
      }
    }
    if (VARIABLE.has(code)) {
      const id = args.at(-1)!;
      const declaration = code === 0x000d || code === 0x0010 || ops[i + 1]?.code === 0x001c;
      const as = declaration ? typeAfter(i - 1) : undefined;
      const sharing = declaration && modifier;
      const here = proc && !(sharing && modifier === 0x001a) ? proc.declared : module;
      if (as) here.set(id, as);
      if (sharing && modifier === 0x001e) {
        const outer = module.get(id);
        if (outer && !as) here.set(id, outer);
      }
      const found =
        proc && !proc.declared.has(id) && p.shared.has(`d:${id}`) ? module.get(id) : (proc?.declared ?? module).get(id);
      const t = op.hi ? { t: op.hi } : (found ?? defaultType(id));
      p.opType.set(i, t);
      const key = `${code === 0x0010 || code === 0x000f || code === 0x000e ? "a" : "s"}:${keyOf(id, t)}`;
      if (sharing && modifier === 0x001a) {
        p.shared.add(key);
        p.shared.add(`d:${id}`);
      }
      if (sharing && modifier === 0x001e) proc?.shared.add(key);
      if (sharing && modifier === 0x001f) proc?.statics.add(key);
    }
    if (proc && i === proc.end) {
      if (blocks.length) compileFail("block not closed in a procedure", line);
      proc = undefined;
    }
  }
  if (blocks.length) compileFail(`${blocks.at(-1)!.kind} block not closed`, line);
  return p;
}
