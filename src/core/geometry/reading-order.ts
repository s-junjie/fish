import { Rect } from "./bounds";

function sharesRow(anchor: Rect, other: Rect): boolean {
  const overlap = Math.min(anchor.y + anchor.height, other.y + other.height) - Math.max(anchor.y, other.y);
  if (overlap <= 0) return false;
  return overlap * 2 > Math.min(anchor.height, other.height);
}

export function readingOrder<T>(items: readonly T[], boxOf: (item: T) => Rect): T[] {
  const byTop = [...items].sort((a, b) => boxOf(a).y - boxOf(b).y || boxOf(a).x - boxOf(b).x);
  const rows: T[][] = [];
  for (const item of byTop) {
    const row = rows[rows.length - 1];
    if (row && sharesRow(boxOf(row[0]), boxOf(item))) row.push(item);
    else rows.push([item]);
  }
  return rows.flatMap((row) => [...row].sort((a, b) => boxOf(a).x - boxOf(b).x));
}
