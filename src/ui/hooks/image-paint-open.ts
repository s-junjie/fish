export interface ImagePaintOpenRequest {
  elId: string;
  paintIndex: number;
}

type OpenHandler = (request: ImagePaintOpenRequest) => void;

let handler: OpenHandler | null = null;
let queued: ImagePaintOpenRequest | null = null;

export function subscribeImagePaintOpen(next: OpenHandler): () => void {
  handler = next;
  if (queued) {
    const pending = queued;
    queued = null;
    next(pending);
  }
  return () => {
    if (handler === next) handler = null;
  };
}

export function requestImagePaintOpen(elId: string, paintIndex: number): void {
  const request = { elId, paintIndex };
  if (handler) handler(request);
  else queued = request;
}
