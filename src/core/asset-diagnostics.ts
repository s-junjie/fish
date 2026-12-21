import type { CompileDiagnostic } from "./compile";
import { danglingAssetRefs, unusedAssetIds } from "./dsl/asset-usage";
import type { DesignDocument } from "./dsl/types";

export function dataUriBytes(uri: string): number | null {
  if (!uri.startsWith("data:")) return null;
  const comma = uri.indexOf(",");
  if (comma < 0) return null;
  const payload = uri.slice(comma + 1);
  if (!/;base64/i.test(uri.slice(0, comma))) return payload.length;
  const pad = payload.endsWith("==") ? 2 : payload.endsWith("=") ? 1 : 0;
  return Math.floor((payload.length * 3) / 4) - pad;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

export function assetDiagnostics(doc: DesignDocument, strict = false): CompileDiagnostic[] {
  const assets = doc.assets ?? [];
  const out: CompileDiagnostic[] = [];

  for (const ref of danglingAssetRefs(doc)) {
    const what =
      ref.property === "posterAssetId"
        ? "a video poster"
        : ref.elementId
          ? "a paint on this element"
          : "a paint outside the element tree";
    out.push({
      level: "error",
      message:
        `${what} references asset "${ref.assetId}", which doc.assets[] does not declare — ` +
        `nothing is painted there. Import the bytes (fish assets import <file> <doc>) or clear the reference`,
      ...(ref.elementId ? { elementId: ref.elementId } : {})
    });
  }

  const remote = assets.filter((a) => a.uri && !a.uri.startsWith("data:"));
  if (remote.length > 0) {
    out.push({
      level: strict ? "error" : "info",
      message:
        `${remote.length} of ${assets.length} asset(s) are remote URLs (${remote.map((a) => a.id).join(", ")}) — ` +
        "the file will not render them offline. Embed them with `fish assets embed <doc> --all`"
    });
  }

  const unused = unusedAssetIds(doc);
  if (unused.length > 0) {
    const bytes = assets
      .filter((a) => unused.includes(a.id))
      .reduce((sum, a) => sum + (a.uri ? (dataUriBytes(a.uri) ?? 0) : 0), 0);
    out.push({
      level: "info",
      message:
        `${unused.length} asset(s) in doc.assets[] are painted nowhere (${unused.map((id) => `"${id}"`).join(", ")}) — ` +
        `${formatBytes(bytes)} of the file. \`fish assets prune <doc>\` drops them`
    });
  }

  return out;
}
