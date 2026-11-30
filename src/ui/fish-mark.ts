export const MARK = {
  cell: 10,
  rx: 0.556,
  gap: 7.5,
  origin: 9.5,
  box: 64
} as const;

const pitch = MARK.cell + MARK.gap;

export const MARK_CELLS = [0, 1, 2].flatMap((row) =>
  [0, 1, 2].map((col) => ({
    x: MARK.origin + col * pitch,
    y: MARK.origin + row * pitch,
    lit: row === 1 && col === 1
  }))
);
