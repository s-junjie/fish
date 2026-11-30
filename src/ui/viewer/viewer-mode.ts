
export type ViewMode = "editor" | "viewer" | "canvas";

export const VIEWER_MAX_WIDTH = 820;

export interface ViewModeInput {
  search: string;
  width: number;
  coarsePointer: boolean;
  readOnly?: boolean;
}

export function resolveViewMode({ search, width, coarsePointer, readOnly = false }: ViewModeInput): ViewMode {
  const requested = new URLSearchParams(search).get("view");
  if (requested === "canvas") return "canvas";
  if (readOnly) return "viewer";
  if (requested === "viewer" || requested === "editor") return requested;
  return coarsePointer && width <= VIEWER_MAX_WIDTH ? "viewer" : "editor";
}

export function editorHref(search: string, href: string): string {
  const params = new URLSearchParams(search);
  params.set("view", "editor");
  const query = params.toString();
  return `${href.split(/[?#]/)[0]}${query ? `?${query}` : ""}`;
}

export function currentViewMode(readOnly = false): ViewMode {
  return resolveViewMode({
    search: typeof window === "undefined" ? "" : window.location.search,
    width: typeof window === "undefined" ? 0 : window.innerWidth,
    coarsePointer:
      typeof window !== "undefined" && typeof window.matchMedia === "function"
        ? window.matchMedia("(pointer: coarse)").matches
        : false,
    readOnly
  });
}
