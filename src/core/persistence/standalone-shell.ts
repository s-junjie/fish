import { APP_VERSION } from "../version";

const BUNDLE_ROUTE = "/__fish_bundle__";

export const DEV_SHELL_MISSING = "dev-shell-unavailable";

let cached: string | null = null;
let pending: Promise<string | undefined> | null = null;

export function isDevPage(): boolean {
  if (typeof document === "undefined") return false;
  const query = (document as Document).querySelector;
  if (typeof query !== "function") return false;
  try {
    return query.call(document, 'script[src="/@vite/client"]') !== null;
  } catch {
    return false;
  }
}

export async function standaloneShell(): Promise<string | undefined> {
  if (!isDevPage()) return undefined;
  if (cached) return cached;
  if (!pending) pending = load();
  return pending;
}

async function load(): Promise<string | undefined> {
  const html = await fetchShell();
  pending = null;
  if (html) cached = html;
  return html;
}

export function forgetStandaloneShell(): void {
  cached = null;
  pending = null;
}

async function fetchShell(): Promise<string | undefined> {
  try {
    const res = await fetch(BUNDLE_ROUTE);
    if (!res.ok) return warn(`HTTP ${res.status}`);
    const html = await res.text();
    if (!html.includes('id="fish-rt"') || !html.includes('id="design-doc"')) {
      return warn("no runtime block");
    }
    warnIfStale(html);
    return html;
  } catch (err) {
    return warn(err instanceof Error ? err.message : String(err));
  }
}

function warn(reason: string): undefined {
  console.warn(
    `FISH: dev save needs a built shell (${BUNDLE_ROUTE}: ${reason}) — run \`npm run build\``
  );
  return undefined;
}

function warnIfStale(html: string): void {
  const built = /<meta name="fish:version" content="([^"]*)"/.exec(html)?.[1];
  if (built && APP_VERSION !== "dev" && built !== APP_VERSION) {
    console.warn(
      `FISH: dev save writes the dist shell v${built}, but this runtime is v${APP_VERSION} — rebuild before saving`
    );
  }
}
