import fs from "node:fs";
import { parseLenientJson } from "../dsl/lenient-json";
import type { DesignDocument } from "../dsl/types";
import { LATEST_DOCUMENT_VERSION } from "../dsl/version";
import type { NormalizationRepair } from "../dsl/normalize/shared";
import { ASSETS_BLOCK_RE, DOC_BLOCK_RE, mergeAssets, parseAssetsText } from "../persistence/container";

export const REPAIRED_HINT = "Restore the original if the drop was not intended.";

export function reportRepairs(
  repairs: readonly NormalizationRepair[],
  source: string,
  hint?: string,
  options?: { info?: boolean }
): number {
  const includeInfo = options?.info ?? true;
  let lossy = 0;
  const info = new Map<string, { path: string; count: number }>();
  for (const repair of repairs) {
    if (repair.severity === "info") {
      const existing = info.get(repair.message);
      if (existing) existing.count += 1;
      else info.set(repair.message, { path: repair.path, count: 1 });
      continue;
    }
    lossy++;
    console.error(`error: ${repair.path} — ${repair.message}`);
  }
  if (includeInfo) {
    for (const [message, entry] of info) {
      console.error(
        entry.count > 1
          ? `note: ${message} (${entry.count} repairs)`
          : `note: ${entry.path} — ${message}`
      );
    }
  }
  if (lossy > 0) {
    console.error(
      `${source}: ${lossy} repair(s) changed the document — what was written is the REPAIRED one.` +
      (hint ? ` ${hint}` : "")
    );
  }
  return lossy;
}

export { DOC_BLOCK_RE };

function stripAssetsBlock(html: string): string {
  return html.replace(
    new RegExp(`\\s*${ASSETS_BLOCK_RE.source}`, "gi"),
    (full, body: string) => (/^\s*\{/.test(body) ? "" : full)
  );
}

export function injectDocumentBlock(html: string, json: string): string {
  return stripAssetsBlock(html).replace(
    DOC_BLOCK_RE,
    () => `<script id="design-doc" type="application/json">\n${json}\n  </script>`
  );
}

export type Source = { file: string; html: boolean; text: string; source: string };

export function readSource(file: string): Source | string {
  if (!fs.existsSync(file)) return `no such file: ${file}`;
  if (fs.statSync(file).isDirectory()) return `${file} is a directory, not a FISH document`;
  const source = fs.readFileSync(file, "utf8");
  if (!source.trim()) return `${file} is empty — not a FISH document`;
  if (source.includes("\0")) return `${file} appears to be a binary file — not a FISH document`;
  if (file.endsWith(".json")) return { file, html: false, text: source, source };
  const match = DOC_BLOCK_RE.exec(source);
  if (!match) return `no #design-doc block in ${file} — not a FISH document`;
  return { file, html: true, text: match[1], source };
}

export function dialectMismatch(value: unknown, file: string): string | null {
  const version = (value as { version?: unknown } | null)?.version;
  if (typeof version !== "string" || version === "") return null;
  if (version === LATEST_DOCUMENT_VERSION) return null;
  return (
    `${file} is document dialect ${version}; this kit speaks ${LATEST_DOCUMENT_VERSION}, and a dialect does not migrate.\n` +
    `  Nothing was read or written: the kit and the file are not the same FISH. Re-install it ` +
    `(SKILL.md § "Get the kit") rather than translating the document.`
  );
}

export type DocRead =
  | { src: Source; value: unknown }
  | { error: string; code: 1 | 2; parseError?: string };


export function readDocument(file: string): DocRead {
  const src = readSource(file);
  if (typeof src === "string") return { error: src, code: 2 };

  let value: unknown;
  try {
    value = parseLenientJson(src.text.trim() || "{}");
  } catch (err) {
    const parseError = err instanceof Error ? err.message : String(err);
    return { error: `${src.file}: the #design-doc block is not valid JSON — ${parseError}`, code: 1, parseError };
  }

  const mismatch = dialectMismatch(value, src.file);
  if (mismatch) return { error: mismatch, code: 2 };

  if (src.html && value && typeof value === "object" && !Array.isArray(value)) {
    let assetUris: Record<string, string> = {};
    for (const match of src.source.matchAll(new RegExp(ASSETS_BLOCK_RE.source, "gi"))) {
      if (!/^\s*\{/.test(match[1])) continue;
      Object.assign(assetUris, parseAssetsText(match[1]));
    }
    if (Object.keys(assetUris).length > 0) {
      value = mergeAssets(value as DesignDocument, assetUris);
    }
  }

  return { src, value };
}
