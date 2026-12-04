// What the program can see of the machine.

/** An open device. IOCTL and IOCTL$ need `control` and `status`. */
export interface Device {
  write(text: string): void;
  read?(count: number): string;
  control?(text: string): void;
  status?(): string;
  close?(): void;
}

export interface Host {
  /** Date and time of day. */
  now(): { year: number; month: number; day: number; seconds: number };
  /** The next key as INKEY$ returns it, or "". */
  inkey(): string;
  /** A line typed for INPUT, or undefined when none will come. */
  line(): string | undefined;
  /** The printer, if there is one. */
  print?(text: string): void;
  /** The video ROM's glyphs, 256 of `height` bytes, for text in graphics modes. */
  font?(height: number): Uint8Array;
  /** A function or user-defined key (1 to 25) pressed since the last call, for ON KEY. */
  trappedKey?(): number | undefined;

  // The machine beyond BASIC. A program that needs one the host lacks stops with NotTranscribed.
  /** INP, OUT and WAIT. */
  ports?: { in(port: number): number; out(port: number, value: number): void };
  /** PEEK, POKE, BLOAD and BSAVE outside video memory, by linear address. */
  memory?: { peek(address: number): number; poke(address: number, value: number): void };
  /** SHELL; "" is SHELL with no command. */
  shell?(command: string): void;
  /** OPEN of COM1:, COM2:, LPT2: and other devices the interpreter has no model of. */
  open?(name: string): Device | undefined;
}

// Not transcribed
export const defaultHost = (): Host => ({
  now() {
    const d = new Date();
    return {
      year: d.getFullYear(),
      month: d.getMonth() + 1,
      day: d.getDate(),
      seconds: d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds() + d.getMilliseconds() / 1000,
    };
  },
  inkey: () => "",
  line: () => undefined,
});
