// PRINT USING.
//
// Not transcribed: the original's format interpreter was not read. Written from the documented format
// characters and test/programs/using.bas.
import { fail, format, T, type Value } from "./values.ts";

interface Field {
  start: number;
  end: number;
  apply(value: Value): string;
}

const NUMBER = /^(\+)?(\*\*\$|\*\*|\$\$)?(#[#,]*(\.#*)?|\.#+)?(\^\^\^\^)?([+-])?/;

// Not transcribed
function numberField(m: RegExpExecArray): (value: Value) => string {
  const [, plus, lead = "", digits = "", , power, tail] = m;
  const [whole = "", fraction] = digits.split(".");
  const comma = whole.includes(",");
  return (value) => {
    if (value.t === T.string) fail("Type mismatch");
    const v = value.v as number;
    const decimals = fraction?.length ?? 0;
    const width = (plus ? 1 : 0) + lead.length + digits.length + (power?.length ?? 0) + (tail ? 1 : 0);
    let negative = v < 0;
    let body: string;
    if (power) {
      if (lead || comma) fail("Illegal function call");
      // one position of the integer part is kept for the sign
      const places = whole.length - (plus || tail ? 0 : 1);
      let exponent = v === 0 ? 0 : Math.floor(Math.log10(Math.abs(v))) - places + 1;
      let m10 = Math.abs(v) / 10 ** exponent;
      if (Number(m10.toFixed(decimals)) >= 10 ** places && v !== 0) {
        exponent++;
        m10 /= 10;
      }
      body = m10.toFixed(decimals) + (fraction === "" ? "." : "");
      body += `${value.t === T.double ? "D" : "E"}${exponent < 0 ? "-" : "+"}${String(Math.abs(exponent)).padStart(2, "0")}`;
    } else {
      // round the digits PRINT would show, not the binary value
      const shown = value.t === T.single || value.t === T.double ? Number(format(value).replace("D", "E")) : v;
      let text = Math.abs(shown).toFixed(decimals);
      if (Number(text) === 0) negative = false;
      let [i, f] = text.split(".") as [string, string?];
      if (comma) i = i.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
      if (i === "0" && !whole.length && !lead) i = "";
      body = i + (fraction !== undefined ? `.${f ?? ""}` : "");
    }
    if (lead.endsWith("$")) body = `$${body}`;
    if (plus) body = (negative ? "-" : "+") + body;
    else if (!tail && negative) body = `-${body}`;
    if (tail === "+") body += negative ? "-" : "+";
    if (tail === "-") body += negative ? "-" : " ";
    if (body.length > width) return `%${body}`;
    return body.padStart(width, lead.startsWith("**") ? "*" : " ");
  };
}

// Not transcribed: the next field at or after `from`, with the literal text before it
function nextField(fmt: string, from: number): { literal: string; field?: Field } {
  let literal = "";
  for (let i = from; i < fmt.length; i++) {
    const c = fmt[i]!;
    const rest = fmt.slice(i);
    if (c === "_" && i + 1 < fmt.length) {
      literal += fmt[++i];
      continue;
    }
    if (c === "!" || c === "&") {
      const apply = (v: Value): string => {
        if (v.t !== T.string) fail("Type mismatch");
        const s = v.v as string;
        return c === "!" ? (s[0] ?? " ") : s;
      };
      return { literal, field: { start: i, end: i + 1, apply } };
    }
    const fixed = /^\\ *\\/.exec(rest);
    if (fixed) {
      const width = fixed[0].length;
      const apply = (v: Value): string => {
        if (v.t !== T.string) fail("Type mismatch");
        return (v.v as string).slice(0, width).padEnd(width);
      };
      return { literal, field: { start: i, end: i + width, apply } };
    }
    if (/^(\+?(#|\.#|\*\*|\$\$))/.test(rest)) {
      const m = NUMBER.exec(rest)!;
      return { literal, field: { start: i, end: i + m[0].length, apply: numberField(m) } };
    }
    literal += c;
  }
  return { literal };
}

export class Using {
  private readonly fmt: string;
  private at = 0;

  // Not transcribed
  constructor(fmt: string) {
    this.fmt = fmt;
    if (!nextField(fmt, 0).field) fail("Illegal function call");
  }

  /** The text for one more item, including the literals in front of it. */
  // Not transcribed
  item(value: Value): string {
    let { literal, field } = nextField(this.fmt, this.at);
    let text = literal;
    if (!field) {
      ({ literal, field } = nextField(this.fmt, 0));
      text += literal;
    }
    this.at = field!.end;
    return text + field!.apply(value);
  }

  /** The literals after the last item used. */
  // Not transcribed
  tail(): string {
    return nextField(this.fmt, this.at).literal;
  }
}
