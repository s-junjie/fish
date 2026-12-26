
import { NormalizationRepair } from "./shared";

const ANGLE = /^(-?\d*\.?\d+)(deg|rad|grad|turn)?$/i;

export function angleDegrees(raw: unknown): number | undefined {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : undefined;
  if (typeof raw !== "string") return undefined;
  const match = ANGLE.exec(raw.trim());
  if (!match) return undefined;
  const n = Number(match[1]);
  if (!Number.isFinite(n)) return undefined;
  switch ((match[2] ?? "deg").toLowerCase()) {
    case "deg":
      return n;
    case "rad":
      return (n * 180) / Math.PI;
    case "grad":
      return (n * 360) / 400;
    case "turn":
      return n * 360;
    default:
      return undefined;
  }
}

const round = (n: number): number => Math.round(n * 1000) / 1000;

function lengthPx(raw: unknown): number | undefined {
  if (typeof raw === "number") return raw > 0 ? raw : undefined;
  if (typeof raw !== "string") return undefined;
  const match = /^(\d*\.?\d+)(px)?$/i.exec(raw.trim());
  if (!match) return undefined;
  const n = Number(match[1]);
  return n > 0 ? n : undefined;
}

const ROOT_REM = 16;

function translateLengthPx(raw: unknown): number | undefined {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : undefined;
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (/^[+-]?\d*\.?\d+$/.test(trimmed)) {
    const n = Number(trimmed);
    return n === 0 ? 0 : undefined;
  }
  const match = /^([+-]?(?:\d+\.?\d*|\.\d+))(px|rem)$/i.exec(trimmed);
  if (!match) return undefined;
  const n = Number(match[1]);
  if (!Number.isFinite(n)) return undefined;
  return match[2].toLowerCase() === "rem" ? n * ROOT_REM : n;
}

function* transformFunctions(raw: string): Generator<{ name: string; args: string[] }> {
  for (const match of raw.matchAll(/([a-z0-9-]+)\(([^)]*)\)/gi)) {
    yield {
      name: match[1].toLowerCase(),
      args: match[2].split(",").map((part) => part.trim()).filter((part) => part !== "")
    };
  }
}

function translatePct(raw: unknown): number | undefined {
  if (typeof raw !== "string") return undefined;
  const m = /^([+-]?(?:\d+\.?\d*|\.\d+))%$/.exec(raw.trim());
  if (!m) return undefined;
  const n = Number(m[1]) / 100;
  return Number.isFinite(n) ? n : undefined;
}

export interface TransformRead {
  rotation?: number;
  flipX?: boolean;
  flipY?: boolean;
  rotateX?: number;
  rotateY?: number;
  skewX?: number;
  skewY?: number;
  perspective?: number;
  offsetX?: number;
  offsetY?: number;
  translateXPct?: number;
  translateYPct?: number;
  unsupported: string[];
}

function readScale(read: TransformRead, axis: "x" | "y" | "both", value: number, report: (what: string) => void): void {
  if (!Number.isFinite(value)) return;
  if (Math.abs(Math.abs(value) - 1) > 1e-6) {
    report(`scale(${value})`);
    if (value < 0) setFlip(read, axis);
    return;
  }
  if (value < 0) setFlip(read, axis);
}

function setFlip(read: TransformRead, axis: "x" | "y" | "both"): void {
  if (axis !== "y") read.flipX = true;
  if (axis !== "x") read.flipY = true;
}

export function readTransform(el: Record<string, unknown>, onUnsupported: (what: string) => void): TransformRead {
  const read: TransformRead = { unsupported: [] };

  const rotateProperty = angleDegrees(el.rotate);
  if (rotateProperty !== undefined) read.rotation = round(rotateProperty);

  const scaleProperty = el.scale;
  if (typeof scaleProperty === "number") {
    readScale(read, "both", scaleProperty, onUnsupported);
  } else if (typeof scaleProperty === "string" && scaleProperty.trim()) {
    const parts = scaleProperty.trim().split(/\s+/);
    if (parts.length === 1) {
      const n = Number(parts[0]);
      if (Number.isFinite(n)) readScale(read, "both", n, onUnsupported);
      else read.unsupported.push("scale");
    } else {
      const sx = Number(parts[0]);
      const sy = Number(parts[1]);
      if (Number.isFinite(sx)) readScale(read, "x", sx, onUnsupported);
      if (Number.isFinite(sy)) readScale(read, "y", sy, onUnsupported);
    }
  }

  const transform = el.transform;
  if (typeof transform !== "string" || !transform.trim() || transform.trim() === "none") return read;

  for (const { name, args } of transformFunctions(transform)) {
    switch (name) {
      case "rotate":
      case "rotatez": {
        const deg = angleDegrees(args[0]);
        if (deg !== undefined) read.rotation = round(deg);
        else read.unsupported.push(name);
        break;
      }
      case "rotatex": {
        const deg = angleDegrees(args[0]);
        if (deg !== undefined) read.rotateX = round(deg);
        else read.unsupported.push(name);
        break;
      }
      case "rotatey": {
        const deg = angleDegrees(args[0]);
        if (deg !== undefined) read.rotateY = round(deg);
        else read.unsupported.push(name);
        break;
      }
      case "scalex": {
        const n = Number(args[0]);
        if (Number.isFinite(n)) readScale(read, "x", n, onUnsupported);
        else read.unsupported.push(name);
        break;
      }
      case "scaley": {
        const n = Number(args[0]);
        if (Number.isFinite(n)) readScale(read, "y", n, onUnsupported);
        else read.unsupported.push(name);
        break;
      }
      case "scale": {
        const sx = Number(args[0] ?? 1);
        const sy = args.length > 1 ? Number(args[1]) : sx;
        if (Number.isFinite(sx) && Number.isFinite(sy) && sx === sy) readScale(read, "both", sx, onUnsupported);
        else {
          if (Number.isFinite(sx)) readScale(read, "x", sx, onUnsupported);
          if (Number.isFinite(sy)) readScale(read, "y", sy, onUnsupported);
        }
        break;
      }
      case "skew":
      case "skewx":
      case "skewy": {
        const ax = angleDegrees(args[0]);
        if (ax === undefined) {
          read.unsupported.push(name);
          break;
        }
        if (name !== "skewy") read.skewX = round(ax);
        if (name !== "skewx") {
          const ay = name === "skew" ? angleDegrees(args[1] ?? 0) : ax;
          if (ay === undefined) read.unsupported.push(name);
          else if (ay) read.skewY = round(ay);
        }
        break;
      }
      case "perspective": {
        const px = lengthPx(args[0]);
        if (px !== undefined) read.perspective = round(px);
        else read.unsupported.push(name);
        break;
      }
      case "translatex": {
        const tx = translateLengthPx(args[0]);
        if (tx !== undefined) {
          read.offsetX = round((read.offsetX ?? 0) + tx);
        } else {
          const pct = translatePct(args[0]);
          if (pct !== undefined) read.translateXPct = (read.translateXPct ?? 0) + pct;
          else read.unsupported.push(name);
        }
        break;
      }
      case "translatey": {
        const ty = translateLengthPx(args[0]);
        if (ty !== undefined) {
          read.offsetY = round((read.offsetY ?? 0) + ty);
        } else {
          const pct = translatePct(args[0]);
          if (pct !== undefined) read.translateYPct = (read.translateYPct ?? 0) + pct;
          else read.unsupported.push(name);
        }
        break;
      }
      case "translate": {
        const tx = translateLengthPx(args[0]);
        const txPct = tx === undefined ? translatePct(args[0]) : undefined;
        const hasY = args.length > 1;
        const ty = hasY ? translateLengthPx(args[1]) : 0;
        const tyPct = hasY && ty === undefined ? translatePct(args[1]) : undefined;
        const okX = tx !== undefined || txPct !== undefined;
        const okY = !hasY || ty !== undefined || tyPct !== undefined;
        if (okX && okY) {
          if (tx !== undefined) read.offsetX = round((read.offsetX ?? 0) + tx);
          if (txPct !== undefined) read.translateXPct = (read.translateXPct ?? 0) + txPct;
          if (hasY && ty !== undefined) read.offsetY = round((read.offsetY ?? 0) + ty);
          if (hasY && tyPct !== undefined) read.translateYPct = (read.translateYPct ?? 0) + tyPct;
        } else {
          read.unsupported.push(name);
        }
        break;
      }
      default:
        read.unsupported.push(name);
    }
  }
  return read;
}

export function absorbTransform(
  el: Record<string, unknown>,
  base: Record<string, unknown>,
  path: string,
  repairs: NormalizationRepair[]
): { translateXPct?: number; translateYPct?: number } {
  const unsupported: string[] = [];
  const read = readTransform(el, (what) => unsupported.push(what));

  if (read.rotation !== undefined && el.rotation === undefined) base.rotation = read.rotation;

  for (const [field, value] of [
    ["rotateX", read.rotateX],
    ["rotateY", read.rotateY],
    ["perspective", read.perspective],
    ["skewX", read.skewX],
    ["skewY", read.skewY],
    ["offsetX", read.offsetX],
    ["offsetY", read.offsetY]
  ] as const) {
    if (value === undefined || el[field] !== undefined) continue;
    base[field] = value;
  }

  for (const [field, value] of [
    ["flipX", read.flipX],
    ["flipY", read.flipY]
  ] as const) {
    if (!value || el[field] !== undefined) continue;
    base[field] = true;
  }

  const refused = [...new Set([...unsupported, ...read.unsupported])];
  if (refused.length > 0) {
    repairs.push({
      kind: "element",
      path: `${path}/transform`,
      message: `transform functions with no DSL field were skipped: ${refused.join(", ")}`
    });
  }
  return {
    ...(read.translateXPct !== undefined ? { translateXPct: read.translateXPct } : {}),
    ...(read.translateYPct !== undefined ? { translateYPct: read.translateYPct } : {})
  };
}

const SKEW_LIMIT = 89;

export function settleSkew(base: Record<string, unknown>, path: string, repairs: NormalizationRepair[]): void {
  for (const field of ["skewX", "skewY"] as const) {
    const value = base[field];
    if (typeof value !== "number" || Math.abs(value) <= SKEW_LIMIT) continue;
    base[field] = Math.sign(value) * SKEW_LIMIT;
    repairs.push({
      kind: "element",
      path: `${path}/${field}`,
      message: `${field} ${value} is past the vertical axis; clamped to ${base[field]}`
    });
  }

  const ax = typeof base.skewX === "number" ? base.skewX : 0;
  const ay = typeof base.skewY === "number" ? base.skewY : 0;
  if (!ax || !ay) return;
  const det = 1 - Math.tan((ax * Math.PI) / 180) * Math.tan((ay * Math.PI) / 180);
  if (Math.abs(det) > 1e-3) return;
  delete base.skewY;
  repairs.push({
    kind: "element",
    path: `${path}/skewY`,
    message: `skewX ${ax} with skewY ${ay} collapses the box to a line; skewY dropped`
  });
}
