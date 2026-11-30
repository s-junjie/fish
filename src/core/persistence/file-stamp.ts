let stamp: number | undefined;

export const FILE_CHANGED_REASON = "file-changed-on-disk";

export function fileStamp(): number | undefined {
  return stamp;
}

export function setFileStamp(value: number | undefined): void {
  stamp = typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export async function rememberFileStamp(handle: unknown): Promise<void> {
  const getFile = (handle as { getFile?: () => Promise<{ lastModified?: number }> } | null)?.getFile;
  if (typeof getFile !== "function") {
    setFileStamp(undefined);
    return;
  }
  try {
    setFileStamp((await getFile.call(handle))?.lastModified);
  } catch {
    setFileStamp(undefined);
  }
}
