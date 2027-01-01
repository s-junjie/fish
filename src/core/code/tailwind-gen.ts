const PALETTE: Record<string, string> = {
  "black": "#000000", "white": "#ffffff", "transparent": "transparent", "current": "currentColor",
  "zinc-50": "#fafafa", "zinc-100": "#f4f4f5", "zinc-200": "#e4e4e7", "zinc-300": "#d4d4d8", "zinc-400": "#a1a1aa",
  "zinc-500": "#71717a", "zinc-600": "#52525b", "zinc-700": "#3f3f46", "zinc-800": "#27272a", "zinc-900": "#18181b", "zinc-950": "#09090b",
  "slate-50": "#f8fafc", "slate-100": "#f1f5f9", "slate-200": "#e2e8f0", "slate-300": "#cbd5e1", "slate-400": "#94a3b8",
  "slate-500": "#64748b", "slate-600": "#475569", "slate-700": "#334155", "slate-800": "#1e293b", "slate-900": "#0f172a", "slate-950": "#020617",
  "gray-50": "#f9fafb", "gray-100": "#f3f4f6", "gray-200": "#e5e7eb", "gray-300": "#d1d5db", "gray-400": "#9ca3af",
  "gray-500": "#6b7280", "gray-600": "#4b5563", "gray-700": "#374151", "gray-800": "#1f2937", "gray-900": "#111827", "gray-950": "#030712",
  "neutral-50": "#fafafa", "neutral-100": "#f5f5f5", "neutral-200": "#e5e5e5", "neutral-300": "#d4d4d4", "neutral-400": "#a3a3a3",
  "neutral-500": "#737373", "neutral-600": "#525252", "neutral-700": "#404040", "neutral-800": "#262626", "neutral-900": "#171717", "neutral-950": "#0a0a0a",
  "red-400": "#f87171", "red-500": "#ef4444", "red-600": "#dc2626", "red-900": "#7f1d1d",
  "orange-400": "#fb923c", "orange-500": "#f97316", "orange-600": "#ea580c",
  "amber-300": "#fcd34d", "amber-400": "#fbbf24", "amber-500": "#f59e0b", "amber-600": "#d97706",
  "yellow-400": "#facc15", "yellow-500": "#eab308",
  "green-400": "#4ade80", "green-500": "#22c55e", "green-600": "#16a34a",
  "emerald-400": "#34d399", "emerald-500": "#10b981", "emerald-600": "#059669",
  "teal-400": "#2dd4bf", "teal-500": "#14b8a6", "cyan-400": "#22d3ee", "cyan-500": "#06b6d4",
  "sky-400": "#38bdf8", "sky-500": "#0ea5e9",
  "blue-400": "#60a5fa", "blue-500": "#3b82f6", "blue-600": "#2563eb", "blue-700": "#1d4ed8",
  "indigo-400": "#818cf8", "indigo-500": "#6366f1", "indigo-600": "#4f46e5",
  "violet-400": "#a78bfa", "violet-500": "#8b5cf6", "purple-400": "#c084fc", "purple-500": "#a855f7",
  "pink-400": "#f472b6", "pink-500": "#ec4899", "rose-400": "#fb7185", "rose-500": "#f43f5e"
};

const RADII: Record<string, string> = {
  "": "0.25rem", "none": "0px", "sm": "0.125rem", "md": "0.375rem", "lg": "0.5rem",
  "xl": "0.75rem", "2xl": "1rem", "3xl": "1.5rem", "full": "9999px"
};

const TEXT_SIZES: Record<string, string> = {
  "xs": "font-size:0.75rem;line-height:1rem",
  "sm": "font-size:0.875rem;line-height:1.25rem",
  "base": "font-size:1rem;line-height:1.5rem",
  "lg": "font-size:1.125rem;line-height:1.75rem",
  "xl": "font-size:1.25rem;line-height:1.75rem",
  "2xl": "font-size:1.5rem;line-height:2rem",
  "3xl": "font-size:1.875rem;line-height:2.25rem",
  "4xl": "font-size:2.25rem;line-height:2.5rem",
  "5xl": "font-size:3rem;line-height:1"
};

const FONT_WEIGHTS: Record<string, string> = {
  "thin": "100", "light": "300", "normal": "400", "medium": "500",
  "semibold": "600", "bold": "700", "extrabold": "800", "black": "900"
};

const SHADOWS: Record<string, string> = {
  "": "0 1px 3px 0 rgb(0 0 0/.1),0 1px 2px -1px rgb(0 0 0/.1)",
  "none": "none",
  "sm": "0 1px 2px 0 rgb(0 0 0/.05)",
  "md": "0 4px 6px -1px rgb(0 0 0/.1),0 2px 4px -2px rgb(0 0 0/.1)",
  "lg": "0 10px 15px -3px rgb(0 0 0/.1),0 4px 6px -4px rgb(0 0 0/.1)",
  "xl": "0 20px 25px -5px rgb(0 0 0/.1),0 8px 10px -6px rgb(0 0 0/.1)",
  "2xl": "0 25px 50px -12px rgb(0 0 0/.25)"
};

const STATIC_RULES: Record<string, string> = {
  "block": "display:block", "inline": "display:inline", "inline-block": "display:inline-block",
  "flex": "display:flex", "inline-flex": "display:inline-flex", "grid": "display:grid",
  "inline-grid": "display:inline-grid", "hidden": "display:none",
  "flex-row": "flex-direction:row", "flex-col": "flex-direction:column",
  "flex-row-reverse": "flex-direction:row-reverse", "flex-col-reverse": "flex-direction:column-reverse",
  "flex-wrap": "flex-wrap:wrap", "flex-nowrap": "flex-wrap:nowrap",
  "flex-1": "flex:1 1 0%", "flex-auto": "flex:1 1 auto", "flex-none": "flex:none",
  "grow": "flex-grow:1", "grow-0": "flex-grow:0", "shrink": "flex-shrink:1", "shrink-0": "flex-shrink:0",
  "items-start": "align-items:flex-start", "items-end": "align-items:flex-end",
  "items-center": "align-items:center", "items-stretch": "align-items:stretch", "items-baseline": "align-items:baseline",
  "justify-start": "justify-content:flex-start", "justify-end": "justify-content:flex-end",
  "justify-center": "justify-content:center", "justify-between": "justify-content:space-between",
  "justify-around": "justify-content:space-around", "justify-evenly": "justify-content:space-evenly",
  "self-start": "align-self:flex-start", "self-end": "align-self:flex-end",
  "self-center": "align-self:center", "self-stretch": "align-self:stretch",
  "relative": "position:relative", "absolute": "position:absolute", "fixed": "position:fixed",
  "sticky": "position:sticky", "static": "position:static", "inset-0": "inset:0",
  "overflow-hidden": "overflow:hidden", "overflow-auto": "overflow:auto", "overflow-scroll": "overflow:scroll",
  "overflow-visible": "overflow:visible", "overflow-x-auto": "overflow-x:auto", "overflow-y-auto": "overflow-y:auto",
  "text-left": "text-align:left", "text-center": "text-align:center", "text-right": "text-align:right",
  "font-sans": "font-family:system-ui,-apple-system,sans-serif",
  "font-mono": "font-family:ui-monospace,SFMono-Regular,Menlo,monospace",
  "italic": "font-style:italic", "not-italic": "font-style:normal",
  "uppercase": "text-transform:uppercase", "lowercase": "text-transform:lowercase", "capitalize": "text-transform:capitalize",
  "underline": "text-decoration-line:underline", "line-through": "text-decoration-line:line-through", "no-underline": "text-decoration-line:none",
  "tabular-nums": "font-variant-numeric:tabular-nums",
  "truncate": "overflow:hidden;text-overflow:ellipsis;white-space:nowrap",
  "whitespace-nowrap": "white-space:nowrap", "whitespace-pre": "white-space:pre", "whitespace-pre-wrap": "white-space:pre-wrap",
  "break-words": "overflow-wrap:break-word",
  "antialiased": "-webkit-font-smoothing:antialiased",
  "cursor-pointer": "cursor:pointer", "cursor-default": "cursor:default", "cursor-not-allowed": "cursor:not-allowed",
  "select-none": "user-select:none", "select-text": "user-select:text",
  "pointer-events-none": "pointer-events:none", "pointer-events-auto": "pointer-events:auto",
  "box-border": "box-sizing:border-box", "box-content": "box-sizing:content-box",
  "object-cover": "object-fit:cover", "object-contain": "object-fit:contain",
  "transition": "transition-property:color,background-color,border-color,opacity,transform,box-shadow;transition-duration:150ms",
  "transition-colors": "transition-property:color,background-color,border-color;transition-duration:150ms",
  "transition-all": "transition-property:all;transition-duration:150ms",
  "transition-transform": "transition-property:transform;transition-duration:150ms",
  "transition-opacity": "transition-property:opacity;transition-duration:150ms",
  "backdrop-blur": "backdrop-filter:blur(8px)", "backdrop-blur-sm": "backdrop-filter:blur(4px)",
  "backdrop-blur-md": "backdrop-filter:blur(12px)", "backdrop-blur-lg": "backdrop-filter:blur(16px)",
  "border": "border-width:1px;border-style:solid", "border-0": "border-width:0px",
  "border-t": "border-top-width:1px;border-top-style:solid",
  "border-b": "border-bottom-width:1px;border-bottom-style:solid",
  "border-l": "border-left-width:1px;border-left-style:solid",
  "border-r": "border-right-width:1px;border-right-style:solid",
  "border-x": "border-left-width:1px;border-right-width:1px;border-left-style:solid;border-right-style:solid",
  "border-y": "border-top-width:1px;border-bottom-width:1px;border-top-style:solid;border-bottom-style:solid",
  "sr-only": "position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap"
};

const BREAKPOINTS: Record<string, string> = {
  "sm": "@media (min-width:640px)",
  "md": "@media (min-width:768px)",
  "lg": "@media (min-width:1024px)",
  "xl": "@media (min-width:1280px)"
};

function escClass(cls: string): string {
  return cls.replace(/[^A-Za-z0-9_-]/g, (c) => `\\${c}`);
}

function unwrapArbitrary(raw: string): string | null {
  if (!raw.startsWith("[") || !raw.endsWith("]")) return null;
  return raw.slice(1, -1).replace(/_/g, " ");
}

function resolveSpace(val: string, axis: "x" | "y" = "y"): string | null {
  const arb = unwrapArbitrary(val);
  if (arb !== null) return arb;
  if (val === "auto") return "auto";
  if (val === "px") return "1px";
  if (val === "full") return "100%";
  if (val === "screen") return axis === "x" ? "100vw" : "100vh";
  if (val === "min") return "min-content";
  if (val === "max") return "max-content";
  if (val === "fit") return "fit-content";
  const frac = /^(\d+)\/(\d+)$/.exec(val);
  if (frac) return `${((Number(frac[1]) / Number(frac[2])) * 100).toFixed(4).replace(/\.?0+$/, "")}%`;
  const n = Number(val);
  if (Number.isFinite(n) && val !== "") return `${n * 0.25}rem`;
  return null;
}

function resolveColor(val: string): string | null {
  const [base, alphaRaw] = val.split("/");
  const rawArb = unwrapArbitrary(base);
  const arb = rawArb !== null ? rawArb.replace(/^color:/, "") : null;
  const color = arb ?? PALETTE[base];
  if (!color) return null;
  if (!alphaRaw) return color;
  const pct = Number(alphaRaw);
  if (!Number.isFinite(pct)) return color;
  if (/^#[0-9a-f]{6}$/i.test(color)) {
    const r = parseInt(color.slice(1, 3), 16);
    const g = parseInt(color.slice(3, 5), 16);
    const b = parseInt(color.slice(5, 7), 16);
    return `rgb(${r} ${g} ${b}/${pct / 100})`;
  }
  return `color-mix(in srgb,${color} ${pct}%,transparent)`;
}

interface ResolvedUtility {
  decl: string;
  suffix?: string;
}

function resolveUtility(raw: string): ResolvedUtility | null {
  const neg = raw.startsWith("-");
  const token = neg ? raw.slice(1) : raw;
  const sign = neg ? "-" : "";

  if (token in STATIC_RULES) return { decl: STATIC_RULES[token] };

  const mSpacing = /^(p|px|py|pt|pr|pb|pl|m|mx|my|mt|mr|mb|ml|gap|gap-x|gap-y)-(.+)$/.exec(token);
  if (mSpacing) {
    const [, prefix, rest] = mSpacing;
    const axis = prefix === "px" || prefix === "pl" || prefix === "pr" || prefix === "mx" || prefix === "ml" || prefix === "mr" || prefix === "gap-x" ? "x" : "y";
    const v = resolveSpace(rest, axis);
    if (!v) return null;
    const s = v === "auto" ? "auto" : `${sign}${v}`;
    const map: Record<string, string> = {
      p: `padding:${s}`, px: `padding-inline:${s}`, py: `padding-block:${s}`,
      pt: `padding-top:${s}`, pr: `padding-right:${s}`, pb: `padding-bottom:${s}`, pl: `padding-left:${s}`,
      m: `margin:${s}`, mx: `margin-inline:${s}`, my: `margin-block:${s}`,
      mt: `margin-top:${s}`, mr: `margin-right:${s}`, mb: `margin-bottom:${s}`, ml: `margin-left:${s}`,
      gap: `gap:${s}`, "gap-x": `column-gap:${s}`, "gap-y": `row-gap:${s}`
    };
    return map[prefix] ? { decl: map[prefix] } : null;
  }

  const mSize = /^(w|h|min-w|max-w|min-h|max-h|size|top|right|bottom|left|inset-x|inset-y)-(.+)$/.exec(token);
  if (mSize) {
    const [, prefix, rest] = mSize;
    if (prefix === "size" && rest === "screen") {
      return { decl: "width:100vw;height:100vh" };
    }
    const axis = prefix === "w" || prefix === "min-w" || prefix === "max-w" || prefix === "left" || prefix === "right" || prefix === "inset-x" ? "x" : "y";
    const v = resolveSpace(rest, axis);
    if (!v) return null;
    const s = v === "auto" ? "auto" : `${sign}${v}`;
    const map: Record<string, string> = {
      w: `width:${s}`, h: `height:${s}`, "min-w": `min-width:${s}`, "max-w": `max-width:${s}`,
      "min-h": `min-height:${s}`, "max-h": `max-height:${s}`, size: `width:${s};height:${s}`,
      top: `top:${s}`, right: `right:${s}`, bottom: `bottom:${s}`, left: `left:${s}`,
      "inset-x": `left:${s};right:${s}`, "inset-y": `top:${s};bottom:${s}`
    };
    return map[prefix] ? { decl: map[prefix] } : null;
  }

  const mGrid = /^grid-cols-(\d+)$/.exec(token);
  if (mGrid) return { decl: `grid-template-columns:repeat(${mGrid[1]},minmax(0,1fr))` };
  const mColSpan = /^col-span-(\d+)$/.exec(token);
  if (mColSpan) return { decl: `grid-column:span ${mColSpan[1]}/span ${mColSpan[1]}` };

  const mRounded = /^rounded(?:-(t|b|l|r|tl|tr|bl|br))?(?:-(.+))?$/.exec(token);
  if (mRounded) {
    const [, side, size = ""] = mRounded;
    const v = unwrapArbitrary(size) ?? RADII[size];
    if (!v) return null;
    if (!side) return { decl: `border-radius:${v}` };
    const sideMap: Record<string, string> = {
      t: `border-top-left-radius:${v};border-top-right-radius:${v}`,
      b: `border-bottom-left-radius:${v};border-bottom-right-radius:${v}`,
      l: `border-top-left-radius:${v};border-bottom-left-radius:${v}`,
      r: `border-top-right-radius:${v};border-bottom-right-radius:${v}`,
      tl: `border-top-left-radius:${v}`, tr: `border-top-right-radius:${v}`,
      bl: `border-bottom-left-radius:${v}`, br: `border-bottom-right-radius:${v}`
    };
    return sideMap[side] ? { decl: sideMap[side] } : null;
  }

  const mBg = /^bg-(.+)$/.exec(token);
  if (mBg) {
    const c = resolveColor(mBg[1]);
    return c ? { decl: `background-color:${c}` } : null;
  }

  const mText = /^text-(.+)$/.exec(token);
  if (mText) {
    const rest = mText[1];
    if (rest in TEXT_SIZES) return { decl: TEXT_SIZES[rest] };
    const arb = unwrapArbitrary(rest);
    if (arb && /^[\d.]+(?:px|rem|em|%)$/.test(arb)) return { decl: `font-size:${arb}` };
    const c = resolveColor(rest);
    return c ? { decl: `color:${c}` } : null;
  }

  const mFont = /^font-(.+)$/.exec(token);
  if (mFont && mFont[1] in FONT_WEIGHTS) return { decl: `font-weight:${FONT_WEIGHTS[mFont[1]]}` };

  const mBorder = /^border-(.+)$/.exec(token);
  if (mBorder) {
    const rest = mBorder[1];
    if (/^\d+$/.test(rest)) return { decl: `border-width:${rest}px;border-style:solid` };
    const c = resolveColor(rest);
    return c ? { decl: `border-color:${c}` } : null;
  }

  const mShadow = /^shadow(?:-(.+))?$/.exec(token);
  if (mShadow) {
    const s = mShadow[1] ?? "";
    const v = unwrapArbitrary(s) ?? SHADOWS[s];
    return v ? { decl: `box-shadow:${v}` } : null;
  }

  const mOpacity = /^opacity-(\d+)$/.exec(token);
  if (mOpacity) return { decl: `opacity:${Number(mOpacity[1]) / 100}` };

  const mZ = /^z-(\d+|auto)$/.exec(token);
  if (mZ) return { decl: `z-index:${mZ[1] === "auto" ? "auto" : `${sign}${mZ[1]}`}` };

  const mLeading = /^leading-(.+)$/.exec(token);
  if (mLeading) {
    const map: Record<string, string> = { none: "1", tight: "1.25", snug: "1.375", normal: "1.5", relaxed: "1.625", loose: "2" };
    const v = map[mLeading[1]] ?? unwrapArbitrary(mLeading[1]) ?? (/^\d+$/.test(mLeading[1]) ? `${Number(mLeading[1]) * 0.25}rem` : null);
    return v ? { decl: `line-height:${v}` } : null;
  }

  const mTracking = /^tracking-(.+)$/.exec(token);
  if (mTracking) {
    const map: Record<string, string> = { tighter: "-0.05em", tight: "-0.025em", normal: "0em", wide: "0.025em", wider: "0.05em", widest: "0.1em" };
    const v = map[mTracking[1]] ?? unwrapArbitrary(mTracking[1]);
    return v ? { decl: `letter-spacing:${v}` } : null;
  }

  const mSpace = /^(space-[xy])-(.+)$/.exec(token);
  if (mSpace) {
    const axis = mSpace[1] === "space-x" ? "x" : "y";
    const v = resolveSpace(mSpace[2], axis);
    if (!v) return null;
    const s = v === "auto" ? "auto" : `${sign}${v}`;
    return {
      decl: axis === "x" ? `margin-left:${s}` : `margin-top:${s}`,
      suffix: ">:not([hidden])~:not([hidden])"
    };
  }

  return null;
}

const CANDIDATE_TOKEN = /(?<![A-Za-z0-9_-])(?:-?(?:[a-z0-9]+:)*-?[a-z][a-z0-9-]*(?:\/[0-9.]+|\[[^\s"'`]+\])?(?:\/[0-9]+)?)/;

function splitVariants(part: string): string[] {
  const segs: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < part.length; i++) {
    const ch = part[i];
    if (ch === "[") depth++;
    else if (ch === "]" && depth > 0) depth--;
    else if (ch === ":" && depth === 0) {
      segs.push(part.slice(start, i));
      start = i + 1;
    }
  }
  segs.push(part.slice(start));
  return segs;
}

function extractStringSegments(source: string, out: string[]): void {
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (ch === "/" && source[i + 1] === "/") {
      const nl = source.indexOf("\n", i + 2);
      i = nl === -1 ? source.length : nl + 1;
      continue;
    }
    if (ch === "/" && source[i + 1] === "*") {
      const end = source.indexOf("*/", i + 2);
      i = end === -1 ? source.length : end + 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      let j = i + 1;
      while (j < source.length && source[j] !== ch) {
        if (source[j] === "\\") j += 2;
        else j++;
      }
      out.push(source.slice(i + 1, j));
      i = j < source.length ? j + 1 : j;
      continue;
    }
    if (ch === "`") {
      let j = i + 1;
      let chunkStart = j;
      while (j < source.length) {
        if (source[j] === "\\") {
          j += 2;
          continue;
        }
        if (source[j] === "$" && source[j + 1] === "{") {
          out.push(source.slice(chunkStart, j));
          let depth = 1;
          let k = j + 2;
          while (k < source.length && depth > 0) {
            const c = source[k];
            if (c === '"' || c === "'") {
              k++;
              while (k < source.length && source[k] !== c) {
                if (source[k] === "\\") k += 2;
                else k++;
              }
              k++;
              continue;
            }
            if (c === "`") {
              let m = k + 1;
              let bd = 0;
              while (m < source.length) {
                if (source[m] === "\\") {
                  m += 2;
                  continue;
                }
                if (source[m] === "$" && source[m + 1] === "{") {
                  bd++;
                  m += 2;
                  continue;
                }
                if (bd > 0) {
                  if (source[m] === "{") bd++;
                  else if (source[m] === "}") bd--;
                  m++;
                  continue;
                }
                if (source[m] === "`") {
                  m++;
                  break;
                }
                m++;
              }
              extractStringSegments(source.slice(k, m), out);
              k = m;
              continue;
            }
            if (c === "{") depth++;
            else if (c === "}") depth--;
            k++;
          }
          extractStringSegments(source.slice(j + 2, depth === 0 ? k - 1 : k), out);
          j = k;
          chunkStart = j;
          continue;
        }
        if (source[j] === "`") {
          out.push(source.slice(chunkStart, j));
          j++;
          break;
        }
        j++;
      }
      i = j;
      continue;
    }
    i++;
  }
}

export function generateTailwindCss(source: string): string {
  const seen = new Set<string>();
  const baseRules: string[] = [];
  const variantRules: string[] = [];
  const segments: string[] = [];
  extractStringSegments(source, segments);

  for (const raw of segments) {
    for (const part of raw.split(/\s+/)) {
      if (!part || seen.has(part)) continue;
      if (!CANDIDATE_TOKEN.test(part)) continue;
      seen.add(part);

      const segs = splitVariants(part);
      const utility = segs.pop()!;
      const resolved = resolveUtility(utility);
      if (!resolved) continue;

      let selector = `.${escClass(part)}`;
      let media: string | null = null;
      let dark = false;
      for (const v of segs) {
        if (v === "hover" || v === "focus" || v === "active" || v === "disabled" || v === "focus-visible") {
          selector += `:${v}`;
        } else if (v === "dark") {
          dark = true;
        } else if (v in BREAKPOINTS) {
          media = BREAKPOINTS[v];
        } else {
          selector = "";
          break;
        }
      }
      if (!selector) continue;
      if (dark) selector = `[data-theme="dark"] ${selector}`;
      if (resolved.suffix) selector += resolved.suffix;
      const rule = `${selector}{${resolved.decl}}`;
      if (media) variantRules.push(`${media}{${rule}}`);
      else if (segs.length > 0) variantRules.push(rule);
      else baseRules.push(rule);
    }
  }

  const reset =
    `*,*::before,*::after{box-sizing:border-box}` +
    `html,body,#root{margin:0;padding:0;width:100%;height:100%;font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}` +
    `button,input,select,textarea{font:inherit;color:inherit}` +
    `button{background:transparent;border:0;padding:0}`;

  return [reset, ...baseRules, ...variantRules].join("\n");
}
