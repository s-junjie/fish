export interface SseEvent {
  event: string;
  data: string;
}

export class TransportError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly isNetwork = false
  ) {
    super(message);
    this.name = "TransportError";
  }
}

const MAX_ATTEMPTS = 3;
const FETCH_TIMEOUT_MS = 120_000;
const INITIAL_TIMEOUT_MS = 120_000;
const STREAM_STALL_TIMEOUT_MS = 75_000;

export async function readJsonWithStatus(
  url: string,
  init: RequestInit
): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (err) {
    throw new TransportError(err instanceof Error ? err.message : String(err), undefined, true);
  }
  const text = await res.text();
  if (!res.ok) {
    throw new TransportError(extractErrorMessage(text, res.status), res.status, false);
  }
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new TransportError(`Invalid JSON response (${res.status})`, res.status, false);
  }
}

function sleepAbortable(ms: number, signal?: AbortSignal | null): Promise<void> {
  if (signal?.aborted) return Promise.reject(new DOMException("Aborted", "AbortError"));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function retryDelayMs(res: Response | null, attempt: number): number {
  if (res) {
    const ra = res.headers?.get?.("Retry-After");
    const sec = ra ? Number(ra) : NaN;
    if (Number.isFinite(sec) && sec > 0 && sec <= 5) return Math.round(sec * 1000);
  }
  return attempt === 0 ? (res ? 800 : 300) : 1600;
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 408 || status >= 500;
}

export function isQuotaErrorMessage(text: string): boolean {
  return /insufficient[ _-]?(?:balance|quota|credits?)|exceeded your current quota|billing|payment required/i.test(text);
}

export async function streamSse(
  url: string,
  init: RequestInit,
  onEvent: (ev: SseEvent) => void
): Promise<void> {
  const callerSignal = init.signal ?? undefined;
  let res: Response | null = null;
  let lastError: string | null = null;
  const controller = new AbortController();
  const onCallerAbort = () => controller.abort();
  if (callerSignal) {
    if (callerSignal.aborted) controller.abort();
    else callerSignal.addEventListener("abort", onCallerAbort, { once: true });
  }

  try {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      const attemptController = new AbortController();
      const onStreamAbort = () => attemptController.abort();
      if (controller.signal.aborted) attemptController.abort();
      else controller.signal.addEventListener("abort", onStreamAbort, { once: true });
      let fetchTimedOut = false;
      const fetchTimer = setTimeout(() => {
        fetchTimedOut = true;
        attemptController.abort();
      }, FETCH_TIMEOUT_MS);
      const attemptInit: RequestInit = { ...init, signal: attemptController.signal };
      try {
        res = await fetch(url, attemptInit);
      } catch (err) {
        clearTimeout(fetchTimer);
        controller.signal.removeEventListener("abort", onStreamAbort);
        if (callerSignal?.aborted) throw new DOMException("Aborted", "AbortError");
        const message = fetchTimedOut
          ? "Request timed out waiting for provider response"
          : err instanceof Error
            ? err.message
            : String(err);
        lastError = message;
        if (attempt < MAX_ATTEMPTS - 1) {
          await sleepAbortable(retryDelayMs(null, attempt), callerSignal);
          continue;
        }
        throw new TransportError(message, undefined, true);
      }
      clearTimeout(fetchTimer);
      if (isRetryableStatus(res.status)) {
        if (res.status === 429) {
          const bodyText = typeof res.clone === "function" ? await res.clone().text().catch(() => "") : "";
          if (isQuotaErrorMessage(bodyText)) {
            controller.signal.removeEventListener("abort", onStreamAbort);
            throw new TransportError(extractErrorMessage(bodyText, res.status), res.status, false);
          }
        }
        if (attempt < MAX_ATTEMPTS - 1) {
          const delay = retryDelayMs(res, attempt);
          await res.body?.cancel?.().catch(() => {});
          controller.signal.removeEventListener("abort", onStreamAbort);
          res = null;
          await sleepAbortable(delay, callerSignal);
          continue;
        }
      }
      break;
    }

    if (!res) throw new TransportError(lastError || "Network error", undefined, true);
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new TransportError(extractErrorMessage(text, res.status), res.status, false);
    }
    if (!res.body) {
      throw new TransportError("Response stream is empty", res.status, false);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let currentEvent = "message";
    let dataLines: string[] = [];
    let idleExpired = false;
    let sawEvent = false;
    let idleTimer: ReturnType<typeof setTimeout> | null = null;
    const armIdle = (timeoutMs: number) => {
      if (idleTimer !== null) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        idleExpired = true;
        controller.abort();
      }, timeoutMs);
    };
    const disarmIdle = () => {
      if (idleTimer !== null) {
        clearTimeout(idleTimer);
        idleTimer = null;
      }
    };

    const flush = () => {
      if (dataLines.length === 0) {
        currentEvent = "message";
        return;
      }
      const data = dataLines.join("\n");
      const ev = currentEvent;
      currentEvent = "message";
      dataLines = [];
      if (data === "[DONE]") return;
      sawEvent = true;
      armIdle(STREAM_STALL_TIMEOUT_MS);
      onEvent({ event: ev, data });
    };

    try {
      armIdle(INITIAL_TIMEOUT_MS);
      while (true) {
        let chunk: ReadableStreamReadResult<Uint8Array>;
        try {
          chunk = await reader.read();
        } catch (err) {
          if (callerSignal?.aborted) throw new DOMException("Aborted", "AbortError");
          if (idleExpired) {
            throw new TransportError(
              sawEvent
                ? "Stream stalled waiting for next token from provider"
                : "Stream timed out waiting for response data",
              undefined,
              true
            );
          }
          throw new TransportError(err instanceof Error ? err.message : String(err), undefined, true);
        }
        const { done, value } = chunk;
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let nl: number;
        while ((nl = buffer.indexOf("\n")) !== -1) {
          const line = buffer.slice(0, nl).replace(/\r$/, "");
          buffer = buffer.slice(nl + 1);
          if (line === "") {
            flush();
          } else if (line.startsWith(":")) {
            continue;
          } else if (line.startsWith("event:")) {
            currentEvent = line.slice(6).trim() || "message";
          } else if (line.startsWith("data:")) {
            dataLines.push(line.slice(5).trimStart());
          }
        }
      }
    } finally {
      disarmIdle();
    }
    if (buffer.trim()) {
      const tail = buffer.trim();
      if (tail.startsWith("data:")) dataLines.push(tail.slice(5).trimStart());
    }
    flush();
  } finally {
    callerSignal?.removeEventListener("abort", onCallerAbort);
  }
}

function extractErrorMessage(body: string, status: number): string {
  try {
    const parsed = JSON.parse(body) as { error?: { message?: string } | string; message?: string };
    if (typeof parsed.error === "string") return `HTTP ${status}: ${parsed.error}`;
    if (parsed.error?.message) return `HTTP ${status}: ${parsed.error.message}`;
    if (parsed.message) return `HTTP ${status}: ${parsed.message}`;
  } catch {
  }
  const snippet = body.trim().slice(0, 200);
  return snippet ? `HTTP ${status}: ${snippet}` : `HTTP ${status}`;
}
