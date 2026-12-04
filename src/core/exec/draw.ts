// DRAW's macro language. Addresses are image offsets in segment 14FB.
//
// Transcribed: the command table (cs:2094), the directions (20C8), scaling (21F6), rotation by A and TA (2224,
// 2252), the sub-pixel position (2156), B and N (2169). Not transcribed: the reading of numbers, "X" and "=".
import type { Graphics } from "./graphics.ts";
import { fail, roundEven, unsupported } from "./values.ts";

export interface Pen {
  /** DS:2626: S, in quarters. */
  scale: number;
  /** The angle A or TA set, in degrees; undefined before either. */
  angle: number | undefined;
  /** DS:264E, DS:264F: the fraction of the position, in 256ths. */
  fx: number;
  fy: number;
}

export const newPen = (): Pen => ({ scale: 4, angle: undefined, fx: 0x80, fy: 0x80 });

/** What a VARPTR$ in the string stands for: the variable's present value. */
export type Resolve = (pointer: string) => number | string;

export function draw(g: Graphics, pen: Pen, source: string, resolve: Resolve, depth = 0): void {
  if (depth > 20) unsupported("DRAW X nested more than 20 deep");
  // the three characters of a VARPTR$ are above 0xFF and survive both
  const text = source.replace(/[a-z]/g, (c) => c.toUpperCase()).replace(/[ \t]/g, "");
  let at = 0;
  let colour = g.foreground;
  let blind = false;
  let stay = false;
  const peek = (): string => text[at] ?? "";
  // a number, or undefined where there is none
  const number = (): number | undefined => {
    let sign = 1;
    if (peek() === "+" || peek() === "-") sign = text[at++] === "-" ? -1 : 1;
    let v: number;
    if (peek() === "=") {
      const value = resolve(text.slice(at + 1, at + 4));
      at += 4;
      if (peek() === ";") at++;
      v = typeof value === "number" ? roundEven(value) : fail("Type mismatch");
    } else {
      const m = /^\d+/.exec(text.slice(at));
      if (!m) return sign === 1 && !/[+-]/.test(text[at - 1] ?? "") ? undefined : fail("Illegal function call");
      at += m[0].length;
      v = Number(m[0]);
    }
    v *= sign;
    return v >= -32768 && v <= 32767 ? v : fail("Illegal function call");
  };
  const required = (): number => number() ?? fail("Illegal function call");
  // 14FB:21F6: v * S / 4 towards zero
  const scaled = (v: number): number => (pen.scale ? Math.trunc((v * pen.scale) / 4) : v);

  const move = (x: number, y: number, absolute: boolean): void => {
    const start = g.physical(g.x, g.y);
    let target: [number, number] = [x, y];
    if (!absolute) {
      let dy = scaled(y);
      let dx = scaled(x);
      let addX = 0;
      let addY = 0;
      if (pen.angle !== undefined) {
        // 14FB:2252, 14FB:2135
        const radians = pen.angle * Math.fround(0.01745329238474369);
        const cos = Math.fround(Math.cos(radians));
        const sin = Math.sin(radians);
        // DS:23CA: the mode's y multiplier
        const aspect = g.mode.aspect[0] / 256;
        const newY = roundEven((dx * Math.fround(-sin * aspect) + dy * cos) * 256);
        const newX = roundEven((dy * Math.fround(sin / aspect) + dx * cos) * 256);
        dx = newX >> 8;
        dy = newY >> 8;
        addX = newX & 0xff;
        addY = newY & 0xff;
      }
      // 14FB:2156: the fraction is kept only if the pen moves (14FB:217F)
      const fx = pen.fx + addX;
      const fy = pen.fy + addY;
      dx += fx >> 8;
      dy += fy >> 8;
      if (!stay) {
        pen.fx = fx & 0xff;
        pen.fy = fy & 0xff;
      }
      target = [start[0] + dx, start[1] + dy];
    }
    // an absolute M starts the fraction again at a half
    else if (!stay) pen.fx = pen.fy = 0x80;
    if (!blind) g.pixelLine(start, target, colour);
    if (!stay) g.moveTo(target);
    blind = false;
    stay = false;
  };

  while (at < text.length) {
    const c = text[at++]!;
    if (c === ";") continue;
    const direction = { U: [0, -1], D: [0, 1], L: [-1, 0], R: [1, 0], E: [1, -1], F: [1, 1], G: [-1, 1], H: [-1, -1] }[c];
    if (direction) {
      const n = number() ?? 1;
      move(direction[0]! * n, direction[1]! * n, false);
    } else if (c === "M") {
      const relative = peek() === "+" || peek() === "-";
      const x = required();
      if (text[at++] !== ",") fail("Illegal function call");
      move(x, required(), !relative);
    } else if (c === "B") blind = true;
    else if (c === "N") stay = true;
    else if (c === "C") colour = g.foreground = g.attribute(required());
    else if (c === "S") {
      const n = required();
      if (n < 0 || n > 255) fail("Illegal function call");
      if (n) pen.scale = n;
    } else if (c === "A") {
      const n = required();
      if (n < 0 || n > 3) fail("Illegal function call");
      pen.angle = 90 * n;
    } else if (c === "T") {
      if (text[at++] !== "A") fail("Illegal function call");
      const n = required();
      if (n < -360 || n > 360) fail("Illegal function call");
      pen.angle = n < 0 ? n + 360 : n;
    } else if (c === "P") {
      const fill = required();
      if (text[at++] !== ",") fail("Illegal function call");
      colour = g.foreground = g.attribute(fill);
      g.paint(g.x, g.y, colour, g.attribute(required()));
    } else if (c === "X") {
      const value = resolve(text.slice(at, at + 3));
      at += 3;
      draw(g, pen, typeof value === "string" ? value : fail("Type mismatch"), resolve, depth + 1);
      colour = g.foreground;
    }
    else fail("Illegal function call");
  }
}
