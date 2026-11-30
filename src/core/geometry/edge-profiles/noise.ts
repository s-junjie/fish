
export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function lattice(seed: number): (x: number) => number {
  const r = mulberry32(seed);
  const v = Array.from({ length: 2048 }, r);
  return (x) => {
    const i = Math.floor(x);
    const f = x - i;
    const a = v[((i % 2048) + 2048) % 2048];
    const b = v[(((i + 1) % 2048) + 2048) % 2048];
    const t = f * f * (3 - 2 * f);
    return a + (b - a) * t;
  };
}

export function ridge(v: number): number {
  return 0.5 - Math.abs(v - 0.5) * 2;
}
