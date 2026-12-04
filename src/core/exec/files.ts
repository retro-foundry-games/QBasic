// Files, held in memory.
//
// Not transcribed: the original's file routines are DOS calls with their own buffering. Written from the
// documented behaviour and the help examples' output.
import type { Device } from "./host.ts";
import { TextStream } from "./stream.ts";
import { fail, unsupported } from "./values.ts";

export const Access = { input: 1, output: 2, random: 4, append: 8, binary: 0x20 } as const;

export interface Devices {
  screen?: (text: string) => void;
  printer?: (text: string) => void;
  host?: (name: string) => Device | undefined;
}

export class OpenFile {
  readonly name: string;
  readonly mode: number;
  readonly recordLength: number;
  data: number[];
  /** Byte position of the next read or write. */
  at = 0;
  /** The last record read or written, 1-based. */
  record = 0;
  /** The last GET ran past the end; what EOF reports for a random file. */
  short = false;
  buffer: number[];
  readonly stream: TextStream;
  /** Where a device's output goes; undefined for a file. */
  device: ((text: string) => void) | undefined;
  /** The host's device behind the file, if it came from there. */
  external: Device | undefined;

  // Not transcribed
  constructor(name: string, mode: number, recordLength: number, data: number[]) {
    this.name = name;
    this.mode = mode;
    this.recordLength = recordLength;
    this.data = data;
    this.buffer = new Array<number>(mode === Access.random ? recordLength : 0).fill(0);
    if (mode === Access.append) this.at = data.length;
    this.stream = new TextStream((text) => this.writeText(text), Infinity);
  }

  // Not transcribed
  private writeText(text: string): void {
    if (this.device) return this.device(text);
    if (this.mode !== Access.output && this.mode !== Access.append) fail("Bad file mode");
    this.write(Array.from(text, (c) => c.charCodeAt(0)));
  }

  // Not transcribed
  write(bytes: number[]): void {
    if (bytes.some((b) => b > 0xff)) unsupported("the bytes of VARPTR$");
    while (this.data.length < this.at) this.data.push(0);
    for (const b of bytes) this.data[this.at++] = b;
  }

  // Not transcribed
  read(count: number): number[] {
    if (this.device) {
      const external = this.external?.read ?? unsupported("reading from this device (Device.read)");
      return Array.from(external.call(this.external, count), (c) => c.charCodeAt(0) & 0xff);
    }
    const out = this.data.slice(this.at, this.at + count);
    this.at += out.length;
    return out;
  }

  // Not transcribed
  get ended(): boolean {
    if (this.device) return unsupported("end of input from a device");
    return this.at >= this.data.length || this.data[this.at] === 0x1a;
  }

  // Not transcribed
  readByte(): number {
    if (this.ended) fail("Input past end of file");
    return this.data[this.at++]!;
  }

  // Not transcribed
  readLine(): string {
    if (this.ended) fail("Input past end of file");
    let line = "";
    while (!this.ended) {
      const c = this.data[this.at++]!;
      if (c === 13) {
        if (this.data[this.at] === 10) this.at++;
        break;
      }
      line += String.fromCharCode(c);
    }
    return line;
  }

  /** One item of INPUT #: quoted, or up to a comma or end of line (or a space, for a number). */
  // Not transcribed
  readItem(numeric: boolean): string {
    if (this.ended) fail("Input past end of file");
    const peek = (): number => (this.ended ? -1 : this.data[this.at]!);
    while (peek() === 32 || peek() === 13 || peek() === 10) this.at++;
    let item = "";
    if (peek() === 34) {
      this.at++;
      while (peek() >= 0 && peek() !== 34) item += String.fromCharCode(this.data[this.at++]!);
      this.at++;
      while (peek() === 32) this.at++;
    } else {
      while (peek() >= 0 && peek() !== 44 && peek() !== 13 && !(numeric && peek() === 32))
        item += String.fromCharCode(this.data[this.at++]!);
      if (!numeric) item = item.replace(/ +$/, "");
      while (peek() === 32) this.at++;
    }
    if (peek() === 44) this.at++;
    else if (peek() === 13) {
      this.at++;
      if (peek() === 10) this.at++;
    }
    return item;
  }
}

// Not transcribed: written from the documented behaviour of DOS paths; one drive, held in memory
export class FileSystem {
  private readonly disk = new Map<string, number[]>();
  /** Directories as full paths, "" being the root. */
  private readonly directories = new Set<string>([""]);
  private current = "";
  readonly open = new Map<number, OpenFile>();

  // Not transcribed: the full path of a name; its directory must exist
  private path(name: string): string {
    let text = name.toUpperCase().replace(/^C:/, "");
    if (/^[A-Z]:/.test(text)) unsupported("other drives");
    if (!text) fail("Bad file name");
    const parts = text.startsWith("\\") || !this.current ? [] : this.current.split("\\");
    for (const part of text.split("\\")) {
      if (part === "..") parts.pop() ?? fail("Path not found");
      else if (part && part !== ".") parts.push(part);
    }
    if (!this.directories.has(parts.slice(0, -1).join("\\"))) fail("Path not found");
    return parts.join("\\");
  }

  // Not transcribed
  openFile(number: number, name: string, mode: number, length: number | undefined, devices: Devices = {}): void {
    if (number < 1 || number > 255) fail("Bad file name or number");
    if (this.open.has(number)) fail("File already open");
    const device = /^(COM\d|LPT\d|CONS|SCRN|KYBD):/i.exec(name)?.[1]!.toUpperCase();
    if (device) {
      const own = device === "SCRN" || device === "CONS" ? devices.screen : device === "LPT1" ? devices.printer : undefined;
      const external = own ? undefined : devices.host?.(name);
      const sink = own ?? (external ? (text: string) => external.write(text) : undefined);
      if (!sink) return unsupported(`device ${device}: (Host.open)`);
      if (own && mode !== Access.output) return fail("Bad file mode");
      const file = new OpenFile(`${device}:`, mode, length ?? 0, []);
      file.device = sink;
      file.external = external;
      this.open.set(number, file);
      return;
    }
    const key = this.path(name);
    if (this.directories.has(key)) fail("Path/File access error");
    let data = this.disk.get(key);
    if (!data && mode === Access.input) fail("File not found");
    if (!data || mode === Access.output) {
      data = [];
      this.disk.set(key, data);
    }
    const recordLength = length ?? (mode === Access.random ? 128 : 0);
    this.open.set(number, new OpenFile(key, mode, recordLength, data));
  }

  // Not transcribed
  save(name: string, bytes: number[]): void {
    this.disk.set(this.path(name), bytes);
  }

  /** A whole file's bytes. */
  contents(name: string): number[] {
    return this.disk.get(this.path(name)) ?? fail("File not found");
  }

  // Not transcribed
  get(number: number): OpenFile {
    return this.open.get(number) ?? fail("Bad file name or number");
  }

  // Not transcribed
  close(number: number): void {
    this.open.get(number)?.external?.close?.();
    this.open.delete(number);
  }

  // Not transcribed
  kill(name: string): void {
    const key = this.path(name);
    for (const f of this.open.values()) if (f.name === key) fail("File already open");
    if (!this.disk.delete(key)) fail("File not found");
  }

  // Not transcribed
  rename(from: string, to: string): void {
    const source = this.path(from);
    const target = this.path(to);
    const data = this.disk.get(source) ?? fail("File not found");
    if (this.disk.has(target) || this.directories.has(target)) fail("File already exists");
    this.disk.delete(source);
    this.disk.set(target, data);
  }

  // Not transcribed
  makeDirectory(name: string): void {
    const key = this.path(name);
    if (this.directories.has(key) || this.disk.has(key)) fail("Path/File access error");
    this.directories.add(key);
  }

  // Not transcribed
  changeDirectory(name: string): void {
    const key = this.path(name);
    if (!this.directories.has(key)) fail("Path not found");
    this.current = key;
  }

  // Not transcribed
  removeDirectory(name: string): void {
    const key = this.path(name);
    if (!key || !this.directories.has(key)) fail("Path not found");
    const inside = (p: string): boolean => p.startsWith(`${key}\\`);
    if (key === this.current || [...this.disk.keys(), ...this.directories].some(inside)) fail("Path/File access error");
    this.directories.delete(key);
  }

  // Not transcribed
  free(): number {
    let n = 1;
    while (this.open.has(n)) n++;
    return n;
  }
}
