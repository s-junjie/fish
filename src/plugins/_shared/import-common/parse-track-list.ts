import type { TrackSize } from "../../../core/dsl/types";
import { splitTopLevelWhitespace } from "../../_host";

export interface TrackList {
  tracks?: TrackSize[];
  autoFit?: { min: number };
}

const ABSOLUTE_UNITS = /^(?:\d+\.?\d*|\.\d+)(?:px|pt|pc|in|cm|mm|q)$/i;

function absolutePx(raw: string): number | undefined {
  const value = raw.trim();
  if (value === "0") return 0;
  if (!ABSOLUTE_UNITS.test(value)) return undefined;
  const n = parseFloat(value);
  return Number.isFinite(n) ? n : undefined;
}

function lengthOf(raw: string): number | undefined {
  const value = absolutePx(raw.trim());
  return value === undefined ? undefined : Math.max(0, value);
}

function trackMin(raw: string): number | undefined {
  const minmax = /^minmax\(\s*([^,]+)\s*,/i.exec(raw.trim());
  return lengthOf((minmax ? minmax[1] : raw).trim());
}

function trackOf(token: string): TrackSize | undefined {
  const text = token.trim();
  const weight = /^(-?\d+(?:\.\d+)?)fr$/i.exec(text);
  if (weight) return { fr: Math.max(0, Number(weight[1])) };
  const length = lengthOf(text);
  if (length !== undefined) return length;
  const minmax = /^minmax\(\s*([^,]+)\s*,\s*(.+?)\s*\)$/i.exec(text);
  if (!minmax) return undefined;
  const upper = /^(-?\d+(?:\.\d+)?)fr$/i.exec(minmax[2].trim());
  if (upper) {
    const floor = lengthOf(minmax[1].trim()) ?? 0;
    return floor > 0 ? undefined : { fr: Math.max(0, Number(upper[1])) };
  }
  return undefined;
}

function expandTracks(tokens: string[], autoFit?: TrackList): TrackSize[] | undefined {
  const out: TrackSize[] = [];
  for (const token of tokens) {
    const counted = /^repeat\(\s*(\d+)\s*,\s*(.+?)\s*\)$/i.exec(token);
    if (counted) {
      const inner = expandTracks(splitTopLevelWhitespace(counted[2]), autoFit);
      if (!inner) return undefined;
      for (let i = 0; i < Number(counted[1]); i++) out.push(...inner);
      continue;
    }
    const auto = /^repeat\(\s*auto-(fit|fill)\s*,\s*(.+?)\s*\)$/i.exec(token);
    if (auto) {
      if (auto[1].toLowerCase() !== "fit") return undefined;
      const min = trackMin(auto[2]);
      if (min === undefined) return undefined;
      if (autoFit) autoFit.autoFit = { min };
      return [];
    }
    const track = trackOf(token);
    if (track === undefined) return undefined;
    out.push(track);
  }
  return out;
}

export function parseTrackList(raw: string | undefined): TrackList | undefined {
  if (!raw || raw === "none") return undefined;
  const list: TrackList = {};
  const tracks = expandTracks(splitTopLevelWhitespace(raw), list);
  if (list.autoFit) return list;
  return tracks && tracks.length > 0 ? { tracks } : undefined;
}
