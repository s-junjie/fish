export interface WritableStreamLike {
  write: (s: string | Blob) => Promise<void>;
  truncate?: (size: number) => Promise<void>;
  close: () => Promise<void>;
  abort?: () => Promise<void>;
}

export async function writeBytesAtomically(handle: unknown, content: string | Blob): Promise<void> {
  const createWritable = (
    handle as { createWritable?: (opts?: unknown) => Promise<WritableStreamLike> } | null
  )?.createWritable;
  if (typeof createWritable !== "function") throw new Error("no-writable");
  let stream: WritableStreamLike | undefined;
  try {
    stream = await createWritable.call(handle, { keepExistingData: true });
    const byteLength =
      typeof content === "string" ? new TextEncoder().encode(content).byteLength : content.size;
    await stream.write(content);
    await stream.truncate?.(byteLength);
    await stream.close();
  } catch (err) {
    try {
      await stream?.abort?.();
    } catch {
    }
    throw err;
  }
}
