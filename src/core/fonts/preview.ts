import { fetchWebFaces } from "./google-css";

const previewed = new Map<string, string>();
const pending = new Map<string, Promise<string | null>>();

export function previewFamilyName(family: string): string {
  return `__fish_pv_${family.replace(/[^a-z0-9]+/gi, "_")}`;
}

export function previewFamilySync(family: string): string | null {
  return previewed.get(family) ?? null;
}

async function build(family: string): Promise<string | null> {
  if (typeof document === "undefined" || typeof FontFace === "undefined" || !document.fonts) return null;
  const name = previewFamilyName(family);
  try {
    const label = encodeURIComponent(family).replace(/%20/g, "+");
    const text = encodeURIComponent(family);
    const faces = await fetchWebFaces(
      `https://fonts.googleapis.com/css2?family=${label}&text=${text}&display=swap`
    );
    const face = faces[0];
    if (!face) return null;
    const font = new FontFace(name, `url(${JSON.stringify(face.src)})`, { weight: String(face.weight) });
    document.fonts.add(font);
    await font.load();
    previewed.set(family, name);
    return name;
  } catch {
    return null;
  }
}

export function ensurePreviewFamily(family: string): Promise<string | null> {
  const ready = previewed.get(family);
  if (ready) return Promise.resolve(ready);
  const inflight = pending.get(family);
  if (inflight) return inflight;
  const task = build(family).finally(() => pending.delete(family));
  pending.set(family, task);
  return task;
}

export function resetPreviews(): void {
  previewed.clear();
  pending.clear();
}
