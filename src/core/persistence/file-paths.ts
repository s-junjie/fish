import { getFileHandle } from "./file-handle";

export function openedFileName(): string | undefined {
  if (typeof window === "undefined") return undefined;
  const base = (window.location?.pathname ?? "").split("/").pop();
  if (!base) return undefined;
  try {
    return decodeURIComponent(base);
  } catch {
    return base;
  }
}

export function openedFilePath(): string | undefined {
  if (typeof window === "undefined" || window.location?.protocol !== "file:") return undefined;
  const raw = window.location.pathname ?? "";
  if (!raw) return undefined;
  try {
    const decoded = decodeURIComponent(raw);
    return decoded.replace(/^\/([a-zA-Z]:)/, "$1");
  } catch {
    return raw.replace(/^\/([a-zA-Z]:)/, "$1");
  }
}

export function openedFileDirectory(): string | undefined {
  const path = openedFilePath();
  if (!path) return undefined;
  const lastSlash = path.lastIndexOf("/");
  if (lastSlash === -1) return undefined;
  return path.substring(0, lastSlash) || "/";
}

const WELL_KNOWN_DIRECTORIES = ["desktop", "documents", "downloads", "pictures", "music", "videos"] as const;

export function wellKnownDirectoryOf(path?: string): string | undefined {
  if (!path) return undefined;
  const parent = path.replace(/[\\/][^\\/]*$/, "");
  const name = parent.split(/[\\/]/).filter(Boolean).pop()?.toLowerCase();
  if (!name) return undefined;
  if (name === "movies") return "videos";
  return (WELL_KNOWN_DIRECTORIES as readonly string[]).includes(name) ? name : undefined;
}

export type PickerStartIn = string | { readonly name?: string };

export function pickerStartIn(): PickerStartIn | undefined {
  return getFileHandle() ?? wellKnownDirectoryOf(openedFilePath());
}

export function getFileName(): string | undefined {
  return (getFileHandle()?.name as string | undefined) ?? openedFileName();
}

