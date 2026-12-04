// Text output with PRINT's column logic.
//
// Not transcribed: written from test/programs/layout.bas.

export class TextStream {
  /** Characters since the last end of line. */
  column = 0;
  width: number;
  private readonly sink: (text: string) => void;

  // Not transcribed
  constructor(sink: (text: string) => void, width = 80) {
    this.sink = sink;
    this.width = width;
  }

  // Not transcribed
  write(text: string): void {
    this.sink(text);
    const nl = text.lastIndexOf("\n");
    this.column = nl < 0 ? this.column + text.length : text.length - nl - 1;
  }

  // Not transcribed
  newline(): void {
    this.write("\r\n");
  }

  // Not transcribed: an item that does not fit starts a new line
  item(text: string): void {
    if (this.column > 0 && this.column + text.length > this.width) this.newline();
    this.write(text);
  }

  // Not transcribed: ',' goes to the next zone of 14
  zone(): void {
    const next = (Math.floor(this.column / 14) + 1) * 14;
    if (next + 14 > this.width) this.newline();
    else this.write(" ".repeat(next - this.column));
  }

  // Not transcribed
  tab(n: number): void {
    const target = n < 1 ? 0 : (n - 1) % this.width;
    if (this.column > target) this.newline();
    this.write(" ".repeat(target - this.column));
  }

  // Not transcribed
  spc(n: number): void {
    let count = n < 0 ? 0 : n % this.width;
    if (this.column + count > this.width) {
      count -= this.width - this.column;
      this.newline();
    }
    this.write(" ".repeat(count));
  }
}
