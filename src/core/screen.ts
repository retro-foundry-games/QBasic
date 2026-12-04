export const COLUMNS = 80;
export const ROWS = 25;

/** Text-mode page: character byte then attribute byte per cell. */
export function createScreen(): Uint8Array {
  const cells = new Uint8Array(COLUMNS * ROWS * 2);
  for (let i = 0; i < cells.length; i += 2) {
    cells[i] = 0x20;
    cells[i + 1] = 0x07;
  }
  return cells;
}

/** The 16 VGA text colours as 0xRRGGBB. */
export const PALETTE = [
  0x000000, 0x0000aa, 0x00aa00, 0x00aaaa, 0xaa0000, 0xaa00aa, 0xaa5500, 0xaaaaaa,
  0x555555, 0x5555ff, 0x55ff55, 0x55ffff, 0xff5555, 0xff55ff, 0xffff55, 0xffffff,
];
