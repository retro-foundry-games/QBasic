// Graphics, drawn into a buffer of one attribute per pixel.
//
// Transcribed from segment 14FB: line clipping (3D57, 6914, 3DB4), the order of a box's sides (3CC7),
// Bresenham's stepping with the style word (3E67, 44C4), CIRCLE with its aspect and arcs (1B46, 1ADB, 1C69,
// 1CEA-1E1A).
// Not transcribed: modes, colours, VIEW, WINDOW and PMAP (the original's coordinate mapping is floating point),
// PSET, POINT, BF, PAINT, GET, PUT and text.
import { fail, roundEven } from "./values.ts";

interface Mode {
  width: number;
  height: number;
  attributes: number;
  pages: number;
  /** DS:1A51, DS:1A53: the default CIRCLE aspect as y and x multipliers in 256ths. */
  aspect: [number, number];
  /** Height of a character cell. */
  cell: number;
  /** Bits of one pixel in a byte of GET's and PAINT's images; planes stored one after another. */
  bits: number;
  planes: number;
}

// Not transcribed: the EGA/VGA modes the captures cover
const mode = (
  width: number,
  height: number,
  attributes: number,
  pages: number,
  aspect: [number, number],
  cell: number,
  bits: number,
  planes: number,
): Mode => ({ width, height, attributes, pages, aspect, cell, bits, planes });

// the aspects were read from the running original; SCREEN 10 needs a monochrome display
const MODES: Record<number, Mode> = {
  1: mode(320, 200, 4, 1, [0xd5, 0x133], 8, 2, 1),
  2: mode(640, 200, 2, 1, [0x6b, 0x266], 8, 1, 1),
  7: mode(320, 200, 16, 8, [0xd5, 0x133], 8, 1, 4),
  8: mode(640, 200, 16, 4, [0x6b, 0x266], 8, 1, 4),
  9: mode(640, 350, 16, 2, [0xbb, 0x15f], 14, 1, 4),
  11: mode(640, 480, 2, 1, [0x100, 0x100], 16, 1, 1),
  12: mode(640, 480, 16, 1, [0x100, 0x100], 16, 1, 4),
  13: mode(320, 200, 256, 1, [0xd5, 0x133], 8, 8, 1),
};

export interface Arc {
  start?: number;
  end?: number;
  aspect?: number;
}

export type Action = "pset" | "preset" | "and" | "or" | "xor";

// Not transcribed: the x87 multiplies in extended precision and rounds once, to even. A DOUBLE product that
// lands on a half is decided by what the DOUBLE multiplication threw away.
function roundProduct(a: number, b: number): number {
  const product = a * b;
  if (product - Math.floor(product) !== 0.5) return roundEven(product);
  const split = (v: number): [number, number] => {
    const c = 134217729 * v;
    const high = c - (c - v);
    return [high, v - high];
  };
  const [ah, al] = split(a);
  const [bh, bl] = split(b);
  const lost = ah * bh - product + ah * bl + al * bh + al * bl;
  return lost > 0 ? Math.ceil(product) : lost < 0 ? Math.floor(product) : roundEven(product);
}

const short = (v: number): number => (v >= -32768 && v <= 32767 ? v : fail("Overflow"));

export class Graphics {
  readonly mode: Mode;
  readonly pages: Uint8Array[];
  active = 0;
  visible = 0;
  /** The last point referenced, in the program's coordinates. */
  x = 0;
  y = 0;
  foreground: number;
  background = 0;
  /** The attribute the last drawing statement used; DRAW starts with it. */
  last: number;
  /** PALETTE: the colour shown for each attribute. */
  readonly palette: number[];
  private view: { left: number; top: number; right: number; bottom: number; relative: boolean };
  private window: { x1: number; y1: number; x2: number; y2: number; screen: boolean } | undefined;

  // Not transcribed
  constructor(number: number) {
    // 3 to 6 need other adapters, 10 a monochrome display
    this.mode = MODES[number] ?? fail("Illegal function call");
    this.pages = Array.from({ length: this.mode.pages }, () => new Uint8Array(this.mode.width * this.mode.height));
    this.foreground = number === 13 ? 15 : this.mode.attributes - 1;
    this.palette = Array.from({ length: this.mode.attributes }, (_, i) => i);
    this.view = this.whole();
    this.last = this.foreground;
    this.centre();
  }

  get pixels(): Uint8Array {
    return this.pages[this.active]!;
  }

  // Not transcribed
  /** DS:2642: where DRAW's pen is, in pixels. DRAW moves it without moving the last point referenced. */
  cursor: [number, number] = [0, 0];

  // Not transcribed
  private refer(x: number, y: number): void {
    this.x = x;
    this.y = y;
    this.cursor = this.physical(x, y);
  }

  // Not transcribed
  private whole(): Graphics["view"] {
    return { left: 0, top: 0, right: this.mode.width - 1, bottom: this.mode.height - 1, relative: true };
  }

  // Not transcribed: the last point becomes the middle of the viewport
  private centre(): void {
    const { left, top, right, bottom } = this.view;
    const px = left + ((right - left + 1) >> 1);
    const py = top + ((bottom - top + 1) >> 1);
    [this.x, this.y] = this.logical(px, py);
    this.cursor = [px, py];
  }

  // Not transcribed: physical coordinates of a point
  physical(x: number, y: number): [number, number] {
    return [this.mapX(x), this.mapY(y)];
  }

  // 14FB:2B96: pixels per unit, stored as DOUBLEs (DS:238A, DS:2392)
  private scale(): [number, number] {
    const v = this.view;
    const w = this.window!;
    return [(v.right - v.left) / (w.x2 - w.x1), (v.bottom - v.top) / (w.y2 - w.y1)];
  }

  // 14FB:3020: the pixel within the viewport; the viewport's corner is added after rounding
  private mapX(x: number): number {
    const v = this.view;
    const w = this.window;
    if (!w) return short(roundEven(x) + (v.relative ? v.left : 0));
    return short(v.left + roundProduct(Math.fround(x) - w.x1, this.scale()[0]));
  }

  // 14FB:3002: without SCREEN the distance is from the window's far edge, negated
  private mapY(y: number): number {
    const v = this.view;
    const w = this.window;
    if (!w) return short(roundEven(y) + (v.relative ? v.top : 0));
    const sy = this.scale()[1];
    const pixel = w.screen
      ? roundProduct(Math.fround(y) - w.y1, sy)
      : -roundProduct(Math.fround(y) - w.y2, sy);
    return short(v.top + pixel);
  }

  // 14FB:2BF6, 14FB:2C06: back, through the reciprocal scales (DS:237A, DS:2382)
  private logical(px: number, py: number): [number, number] {
    const v = this.view;
    const w = this.window;
    if (!w) return v.relative ? [px - v.left, py - v.top] : [px, py];
    const [sx, sy] = this.scale();
    const down = (py - v.top) * (1 / sy);
    return [Math.fround((px - v.left) * (1 / sx) + w.x1), Math.fround(w.screen ? w.y1 + down : w.y2 - down)];
  }

  // Not transcribed: PMAP 0 and 1 go to physical coordinates, 2 and 3 back
  map(value: number, what: number): number {
    const v = this.view;
    if (what === 0) return this.mapX(value) - v.left;
    if (what === 1) return this.mapY(value) - v.top;
    if (what === 2) return this.logical(value + v.left, v.top)[0];
    if (what === 3) return this.logical(v.left, value + v.top)[1];
    return fail("Illegal function call");
  }

  // Not transcribed
  private inside(px: number, py: number): boolean {
    const v = this.view;
    return px >= v.left && px <= v.right && py >= v.top && py <= v.bottom;
  }

  // Not transcribed
  private plot(px: number, py: number, colour: number): void {
    if (this.inside(px, py)) this.pixels[py * this.mode.width + px] = colour;
  }

  // Not transcribed
  attribute(colour: number | undefined, otherwise = this.foreground): number {
    if (colour === undefined) return otherwise;
    if (colour < 0) fail("Illegal function call");
    return Math.min(colour, this.mode.attributes - 1);
  }

  // Not transcribed
  set(x: number, y: number, colour: number): void {
    this.last = colour;
    this.refer(x, y);
    this.plot(...this.physical(x, y), colour);
  }

  // Not transcribed
  point(x: number, y: number): number {
    const [px, py] = this.physical(x, y);
    return this.inside(px, py) ? this.pixels[py * this.mode.width + px]! : -1;
  }

  // Not transcribed: POINT(n)
  current(what: number): number {
    const [px, py] = this.cursor;
    if (what === 0) return px - this.view.left;
    if (what === 1) return py - this.view.top;
    if (what === 2) return this.x;
    if (what === 3) return this.y;
    return fail("Illegal function call");
  }

  // a line between physical points, for DRAW
  pixelLine(from: number[], to: number[], colour: number): void {
    this.segment(from, to, colour, 0xffff);
  }

  // Not transcribed
  moveTo(to: [number, number]): void {
    this.cursor = to;
  }

  // 14fb:6914
  private outcode(x: number, y: number): number {
    const v = this.view;
    return (x < v.left ? 1 : 0) | (x > v.right ? 2 : 0) | (y < v.top ? 4 : 0) | (y > v.bottom ? 8 : 0);
  }

  // 14fb:3DB4: along the line from (a, b) to (c, d), the other coordinate where the first reaches `at`
  private intersect(at: number, a: number, b: number, c: number, d: number): number {
    const distance = at - a;
    const run = c - a;
    const rise = d - b;
    const quotient = Math.trunc(rise / run);
    const part = Math.trunc((2 * (rise % run) * distance) / run);
    return b + quotient * distance + ((part < 0 ? part : part + 1) >> 1);
  }

  // 14fb:3D57
  private clip(a: number[], b: number[]): [number[], number[]] | undefined {
    const v = this.view;
    for (let pass = 0; pass < 8; pass++) {
      let first = this.outcode(a[0]!, a[1]!);
      const second = this.outcode(b[0]!, b[1]!);
      if (!(first | second)) return [a, b];
      if (first & second) return undefined;
      if (!first) {
        [a, b] = [b, a];
        first = second;
      }
      const [x, y] = a as [number, number];
      const [u, w] = b as [number, number];
      if (first & 3) {
        const at = first & 1 ? v.left : v.right;
        a = [at, this.intersect(at, x, y, u, w)];
      } else {
        const at = first & 4 ? v.top : v.bottom;
        a = [this.intersect(at, y, x, w, u), at];
      }
    }
    return undefined;
  }

  // 14fb:3E67, 14fb:44C4. `style` is rotated left once a pixel; the rotated word is returned.
  private segment(from: number[], to: number[], colour: number, style: number): number {
    const clipped = this.clip(from, to);
    if (!clipped) return style;
    let [[x, y], [u, v]] = clipped as [[number, number], [number, number]];
    if (x > u) [x, y, u, v] = [u, v, x, y];
    const dx = u - x;
    const dy = Math.abs(v - y);
    const up = v - y < 0 ? -1 : 1;
    const steep = dy >= dx;
    const major = steep ? dy : dx;
    const minor = steep ? dx : dy;
    let error = 4 * minor - major;
    for (let i = 0; i <= major; i++) {
      style = ((style << 1) | (style >> 15)) & 0xffff;
      if (style & 1) this.plot(x, y, colour);
      const both = error >= 0 && minor > 0;
      error += both ? 4 * (minor - major) : 4 * minor;
      if (steep) {
        y += up;
        if (both) x++;
      } else {
        x++;
        if (both) y += up;
      }
    }
    return style;
  }

  // LINE: box 0 none, 1 B, 2 BF
  line(x1: number, y1: number, x2: number, y2: number, colour: number, box: number, style = 0xffff): void {
    this.last = colour;
    const [a, b] = this.physical(x1, y1);
    const [c, d] = this.physical(x2, y2);
    this.refer(x2, y2);
    if (box === 2) {
      for (let py = Math.min(b, d); py <= Math.max(b, d); py++)
        for (let px = Math.min(a, c); px <= Math.max(a, c); px++) this.plot(px, py, colour);
    } else if (box === 1) {
      // 14fb:3CC7: the side through the second point, the one through the first, then the upright ones
      style = this.segment([c, d], [a, d], colour, style);
      style = this.segment([c, b], [a, b], colour, style);
      style = this.segment([c, d], [c, b], colour, style);
      this.segment([a, d], [a, b], colour, style);
    } else this.segment([a, b], [c, d], colour, style);
  }

  // Not transcribed: VIEW; the border is one pixel outside
  setView(
    box: [number, number, number, number] | undefined,
    screen: boolean,
    fill?: number,
    border?: number,
  ): void {
    if (!box) {
      this.view = this.whole();
    } else {
      const [x1, y1, x2, y2] = box.map((v) => short(roundEven(v))) as [number, number, number, number];
      const v = { left: Math.min(x1, x2), top: Math.min(y1, y2), right: Math.max(x1, x2), bottom: Math.max(y1, y2) };
      if (v.left < 0 || v.top < 0 || v.right >= this.mode.width || v.bottom >= this.mode.height)
        fail("Illegal function call");
      this.view = this.whole();
      if (border !== undefined) {
        const c = this.attribute(border);
        for (let px = v.left - 1; px <= v.right + 1; px++) {
          this.plot(px, v.top - 1, c);
          this.plot(px, v.bottom + 1, c);
        }
        for (let py = v.top - 1; py <= v.bottom + 1; py++) {
          this.plot(v.left - 1, py, c);
          this.plot(v.right + 1, py, c);
        }
      }
      this.view = { ...v, relative: !screen };
      if (fill !== undefined) this.fillView(this.attribute(fill));
    }
    this.centre();
  }

  // Not transcribed
  setWindow(box: [number, number, number, number] | undefined, screen: boolean): void {
    if (!box) this.window = undefined;
    else {
      // WINDOW takes SINGLEs
      const [a, b, c, d] = box.map(Math.fround) as [number, number, number, number];
      if (a === c || b === d) fail("Illegal function call");
      this.window = { x1: Math.min(a, c), y1: Math.min(b, d), x2: Math.max(a, c), y2: Math.max(b, d), screen };
    }
    this.centre();
  }

  // Not transcribed
  private fillView(colour: number): void {
    const v = this.view;
    for (let py = v.top; py <= v.bottom; py++) for (let px = v.left; px <= v.right; px++) this.plot(px, py, colour);
  }

  // Not transcribed: CLS clears the viewport to attribute 0
  clear(): void {
    this.fillView(0);
    this.centre();
  }

  // Not transcribed
  copyPage(from: number, to: number): void {
    const source = this.pages[from] ?? fail("Illegal function call");
    (this.pages[to] ?? fail("Illegal function call")).set(source);
  }

  // 14FB:1C69: an angle as a count of pixels round the circle. Eighths alternate between counting up in the
  // sine and down to the cosine.
  private arcIndex(angle: number, radius: number, eighth: number): number {
    const v = Math.floor(angle * Math.fround(4 / Math.PI)) + 1;
    let part = Math.abs((v >> 1) & 1 ? Math.cos(angle) : Math.sin(angle));
    if (!(v & 1)) part = -part;
    return roundEven(part * radius + (v & ~1) * eighth);
  }

  // 14FB:1B46, 14FB:1ADB, 14FB:1CEA, 14FB:1D35, 14FB:1D87
  circle(x: number, y: number, radius: number, colour: number, arc: Arc = {}): void {
    if (radius < 0) fail("Illegal function call");
    this.last = colour;
    const w = this.window;
    // 14FB:1B5B: under WINDOW the radius is in x units
    const r = short(w ? roundProduct(Math.fround(radius), this.scale()[0]) : roundEven(radius));
    const eighth = roundEven(r * Math.fround(Math.SQRT1_2));
    let factor: number;
    let wide = false;
    if (arc.aspect === undefined) {
      [factor] = this.mode.aspect;
      if (factor > 0xff) {
        factor = this.mode.aspect[1];
        wide = true;
      }
    } else {
      let a = Math.fround(arc.aspect);
      if (a > 1) {
        wide = true;
        a = 1 / a;
      }
      const f = roundEven(a * 256) & 0xffff;
      factor = !(f & 0xff) && f >> 8 ? (f & 0xff) | 0x100 : f & 0xff;
    }
    const [cx, cy] = this.physical(x, y);
    this.refer(x, y);
    // bit 0 a radius at the low end, bit 7 at the high end; bits 1 and 6 once drawn
    let flags = 0;
    const index = (angle: number, bit: number): number => {
      const a = Math.fround(angle);
      if (a < 0) flags |= bit;
      if (Math.abs(a) > Math.fround(2 * Math.PI)) fail("Illegal function call");
      return this.arcIndex(Math.abs(a), r, eighth);
    };
    let low = arc.start === undefined ? 0 : index(arc.start, 1);
    let high = 0xffff;
    let outside = false;
    if (arc.end !== undefined) {
      high = index(arc.end, 0x80);
      if (high < low) {
        [low, high] = [high, low];
        outside = true;
        if (flags ^ 0x81 && flags) flags ^= 0x81;
      }
      if (low === high && flags & 0x81) flags |= 0x81;
    }
    const arced = arc.start !== undefined || arc.end !== undefined;
    const scaled = (v: number): number => (v * factor + 0x80) >> 8;
    const point = (dx: number, dy: number, at: number): void => {
      const px = cx + dx;
      const py = cy + dy;
      if (arced) {
        if (at === low) {
          if (flags & 1) {
            if (!(flags & 2)) {
              flags |= 2;
              this.segment([cx, cy], [px, py], colour, 0xffff);
            }
            return;
          }
        } else if (at < low) {
          if (!outside) return;
        } else if (at === high) {
          if (flags & 0x80) {
            if (!(flags & 0x40)) {
              flags |= 0x40;
              this.segment([cx, cy], [px, py], colour, 0xffff);
            }
            return;
          }
        } else if (at < high ? outside : !outside) return;
      }
      this.plot(px, py, colour);
    };
    let major = r;
    let minor = 0;
    let error = 1 - r;
    for (;;) {
      const si = wide ? scaled(major) : major;
      const di = wide ? -minor : -scaled(minor);
      const a = wide ? scaled(minor) : minor;
      const b = wide ? major : scaled(major);
      for (let k = 0; k < 4; k++) {
        const [dx, dy] = [[si, di], [-a, -b], [-si, -di], [a, b]][k] as [number, number];
        point(dx, dy, 2 * eighth * k + minor);
      }
      for (let k = 0; k < 4; k++) {
        const [dx, dy] = [[a, -b], [-si, di], [-a, b], [si, -di]][k] as [number, number];
        point(dx, dy, 2 * eighth * (k + 1) - minor);
      }
      if (minor >= major) break;
      if (error >= 0) {
        error += 2 - 2 * major;
        major--;
      }
      error += 2 * minor + 3;
      minor++;
    }
  }

  // Not transcribed: the attribute a PAINT tile gives a pixel
  private tiled(tile: string, px: number, py: number): number {
    const { bits, planes } = this.mode;
    const rows = Math.max(1, Math.floor(tile.length / planes));
    const row = py % rows;
    const byte = (p: number): number => tile.charCodeAt(row * planes + p) || 0;
    if (bits === 8) return byte(0);
    const per = 8 / bits;
    const shift = (per - 1 - (px % per)) * bits;
    let value = 0;
    for (let p = 0; p < planes; p++) value |= ((byte(p) >> shift) & ((1 << bits) - 1)) << p;
    return value;
  }

  // Not transcribed: fills the pixels joined to the start that are not the border. The original's span
  // routine (14FB:4800 onwards) was not read; with a tile and a background argument it may differ.
  paint(x: number, y: number, paint: number | string, border: number): void {
    if (typeof paint === "number") this.last = paint;
    this.refer(x, y);
    this.paintAt(this.physical(x, y), paint, border);
  }

  // Not transcribed
  paintAt([sx, sy]: [number, number], paint: number | string, border: number): void {
    if (typeof paint === "number") this.last = paint;
    const { width } = this.mode;
    const seen = new Uint8Array(width * this.mode.height);
    const todo: [number, number][] = [[sx, sy]];
    while (todo.length) {
      const [px, py] = todo.pop()!;
      const at = py * width + px;
      if (!this.inside(px, py) || seen[at] || this.pixels[at] === border) continue;
      seen[at] = 1;
      todo.push([px + 1, py], [px - 1, py], [px, py + 1], [px, py - 1]);
    }
    for (let at = 0; at < seen.length; at++)
      if (seen[at])
        this.pixels[at] = typeof paint === "number" ? paint : this.tiled(paint, at % width, Math.floor(at / width));
  }

  // Not transcribed: GET's image: width in bits, height, then each row, a plane at a time
  get(x1: number, y1: number, x2: number, y2: number): number[] {
    const [a, b] = this.physical(x1, y1);
    const [c, d] = this.physical(x2, y2);
    this.refer(x2, y2);
    const [left, top, right, bottom] = [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)];
    if (!this.inside(left, top) || !this.inside(right, bottom)) fail("Illegal function call");
    const { bits, planes, width } = this.mode;
    const w = right - left + 1;
    const h = bottom - top + 1;
    const stride = Math.ceil((w * bits) / 8);
    const out = [(w * bits) & 0xff, (w * bits) >> 8, h & 0xff, h >> 8];
    const up = this.window && !this.window.screen;
    for (let n = 0, row = up ? bottom : top; n < h; n++, row += up ? -1 : 1)
      for (let p = 0; p < planes; p++) {
        const bytes = new Array<number>(stride).fill(0);
        for (let i = 0; i < w; i++) {
          const value = this.pixels[row * width + left + i]!;
          const part = planes > 1 ? (value >> p) & 1 : value;
          bytes[Math.floor((i * bits) / 8)]! |= part << (8 - bits - ((i * bits) % 8));
        }
        out.push(...bytes);
      }
    return out;
  }

  // Not transcribed
  put(x: number, y: number, image: (at: number) => number, action: Action): void {
    const [left, top] = this.physical(x, y);
    this.refer(x, y);
    const { bits, planes, width, attributes } = this.mode;
    const w = (image(0) | (image(1) << 8)) / bits;
    const h = image(2) | (image(3) << 8);
    if (!Number.isInteger(w) || w < 1 || h < 1) fail("Illegal function call");
    // with y upwards rows run from the point up (test/screens/wput.bas)
    const down = this.window && !this.window.screen ? -1 : 1;
    const bottom = top + down * (h - 1);
    if (!this.inside(left, top) || !this.inside(left + w - 1, bottom)) fail("Illegal function call");
    const stride = Math.ceil((w * bits) / 8);
    for (let row = 0; row < h; row++)
      for (let i = 0; i < w; i++) {
        let value = 0;
        for (let p = 0; p < planes; p++) {
          const byte = image(4 + (row * planes + p) * stride + Math.floor((i * bits) / 8));
          value |= ((byte >> (8 - bits - ((i * bits) % 8))) & ((1 << bits) - 1)) << p;
        }
        const at = (top + down * row) * width + left + i;
        const old = this.pixels[at]!;
        this.pixels[at] = {
          pset: value,
          preset: value ^ (attributes - 1),
          and: old & value,
          or: old | value,
          xor: old ^ value,
        }[action];
      }
  }

  // a character cell of a graphics mode, as the video BIOS draws it: set bits in the colour, the rest 0
  character(row: number, column: number, glyph: Uint8Array, colour: number): void {
    const h = this.mode.cell;
    for (let dy = 0; dy < h; dy++)
      for (let dx = 0; dx < 8; dx++) {
        const px = column * 8 + dx;
        const py = row * h + dy;
        if (px < this.mode.width && py < this.mode.height)
          this.pixels[py * this.mode.width + px] = glyph[dy]! & (0x80 >> dx) ? colour : 0;
      }
  }

  // Not transcribed: text rows `top` to `bottom` move up one
  scroll(top: number, bottom: number): void {
    const line = this.mode.width * this.mode.cell;
    this.pixels.copyWithin(top * line, (top + 1) * line, (bottom + 1) * line);
    this.pixels.fill(0, bottom * line, (bottom + 1) * line);
  }
}
