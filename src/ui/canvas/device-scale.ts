const SCALES = [1, 1.5, 2, 3, 4, 6, 8] as const;

const IMAGE_SCALES = [0.0625, 0.125, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 6, 8] as const;

function devicePixels(): number {
  return typeof window === "undefined" ? 1 : Math.max(1, window.devicePixelRatio || 1);
}

export function deviceScale(zoom: number): number {
  const target = Math.max(1, zoom || 1) * devicePixels();
  for (const s of SCALES) if (s >= target) return s;
  return SCALES[SCALES.length - 1];
}

export function imageDisplayScale(zoom: number): number {
  const target = Math.max(0, zoom || 0) * devicePixels();
  for (const s of IMAGE_SCALES) if (s >= target) return s;
  return IMAGE_SCALES[IMAGE_SCALES.length - 1];
}

export function pixelScale(zoom: number): number {
  const target = Math.max(1, zoom || 1) * devicePixels();
  return 2 ** Math.ceil(Math.log2(target));
}
