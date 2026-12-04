// Graphics, drawn into a buffer of one attribute per pixel.
//
// Transcribed from segment 14FB: line clipping (3D57, 6914, 3DB4), the order of a box's sides (3CC7) and
// Bresenham's stepping with the style word (3E67, 44C4).
// Not transcribed: modes, colours, VIEW, WINDOW and PMAP (the original's coordinate mapping is floating point),
// filling, PSET and POINT. CIRCLE, PAINT, DRAW, GET and PUT are not implemented.
import { fail, roundEven, unsupported } from "./values.ts";

interface Mode {
  width: number;
  height: number;
  attributes: number;
  pages: number;
}

// Not transcribed: the EGA/VGA modes the captures cover
const MODES: Record<number, Mode> = {
  1: { width: 320, height: 200, attributes: 4, pages: 1 },
  2: { width: 640, height: 200, attributes: 2, pages: 1 },
  7: { width: 320, height: 200, attributes: 16, pages: 8 },
  8: { width: 640, height: 200, attributes: 16, pages: 4 },
  9: { width: 640, height: 350, attributes: 16, pages: 2 },
};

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
  /** PALETTE: the colour shown for each attribute. */
  readonly palette: number[];
  private view: { left: number; top: number; right: number; bottom: number; relative: boolean };
  private window: { x1: number; y1: number; x2: number; y2: number; screen: boolean } | undefined;

  // Not transcribed
  constructor(number: number) {
    this.mode = MODES[number] ?? unsupported(`SCREEN ${number}`);
    this.pages = Array.from({ length: this.mode.pages }, () => new Uint8Array(this.mode.width * this.mode.height));
    this.foreground = this.mode.attributes - 1;
    this.palette = Array.from({ length: this.mode.attributes }, (_, i) => i);
    this.view = this.whole();
    this.centre();
  }

  get pixels(): Uint8Array {
    return this.pages[this.active]!;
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
  }

  // Not transcribed: physical coordinates of a point
  physical(x: number, y: number): [number, number] {
    return [this.mapX(x), this.mapY(y)];
  }

  // Not transcribed: pixels per unit, in single precision (test/programs/pmap.bas)
  private scale(): [number, number] {
    const v = this.view;
    const w = this.window!;
    return [Math.fround((v.right - v.left) / (w.x2 - w.x1)), Math.fround((v.bottom - v.top) / (w.y2 - w.y1))];
  }

  // Not transcribed
  private mapX(x: number): number {
    const v = this.view;
    const w = this.window;
    if (!w) return short(roundEven(x) + (v.relative ? v.left : 0));
    return short(roundEven(v.left + (x - w.x1) * this.scale()[0]));
  }

  // Not transcribed: WINDOW without SCREEN measures from the top of the window
  private mapY(y: number): number {
    const v = this.view;
    const w = this.window;
    if (!w) return short(roundEven(y) + (v.relative ? v.top : 0));
    return short(roundEven(v.top + (w.screen ? y - w.y1 : w.y2 - y) * this.scale()[1]));
  }

  // Not transcribed
  private logical(px: number, py: number): [number, number] {
    const v = this.view;
    const w = this.window;
    if (!w) return v.relative ? [px - v.left, py - v.top] : [px, py];
    const [sx, sy] = this.scale();
    const down = (py - v.top) / sy;
    return [Math.fround(w.x1 + (px - v.left) / sx), Math.fround(w.screen ? w.y1 + down : w.y2 - down)];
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
    this.x = x;
    this.y = y;
    this.plot(...this.physical(x, y), colour);
  }

  // Not transcribed
  point(x: number, y: number): number {
    const [px, py] = this.physical(x, y);
    return this.inside(px, py) ? this.pixels[py * this.mode.width + px]! : -1;
  }

  // Not transcribed: POINT(n)
  current(what: number): number {
    const [px, py] = this.physical(this.x, this.y);
    if (what === 0) return px - this.view.left;
    if (what === 1) return py - this.view.top;
    if (what === 2) return this.x;
    if (what === 3) return this.y;
    return fail("Illegal function call");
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
    const [a, b] = this.physical(x1, y1);
    const [c, d] = this.physical(x2, y2);
    this.x = x2;
    this.y = y2;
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
      const [a, b, c, d] = box;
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
}
