import { readDocument } from "./doc-source";
import { normalizeDesignDocument } from "../dsl/normalize";
import type { DesignDocument } from "../dsl/types";
import { diffDocuments } from "../../plugins/_shared/agent-core/diff";

export function diffCommand(fileA: string, fileB: string, opts: { json: boolean }): number {
  const resA = readDocument(fileA);
  if ("error" in resA) {
    console.error(resA.error);
    return resA.code;
  }
  const resB = readDocument(fileB);
  if ("error" in resB) {
    console.error(resB.error);
    return resB.code;
  }
  const docA = normalizeDesignDocument(resA.value as DesignDocument).document;
  const docB = normalizeDesignDocument(resB.value as DesignDocument).document;

  const { pages, tokens, styles, assets, elements } = diffDocuments(docA, docB);
  const { added, removed, modified } = elements;
  const result = {
    ok: true,
    from: fileA,
    to: fileB,
    pages,
    tokens,
    styles,
    assets,
    elements
  };

  if (opts.json) {
    console.log(JSON.stringify(result, null, 2));
    return 0;
  }

  console.log(`diff ${fileA} → ${fileB}`);
  console.log(`  pages:    +${pages.added.length} -${pages.removed.length} ~${pages.modified.length}`);
  console.log(`  elements: +${added.length} -${removed.length} ~${modified.length}`);
  console.log(`  tokens:   +${tokens.added.length} -${tokens.removed.length} ~${tokens.modified.length}`);
  console.log(`  styles:   +${styles.added.length} -${styles.removed.length} ~${styles.modified.length}`);
  console.log(`  assets:   +${assets.added.length} -${assets.removed.length} ~${assets.modified.length}`);
  for (const m of modified.slice(0, 20)) {
    const parts: string[] = [];
    if (m.structure) parts.push(`structure(${m.structure.join(", ")})`);
    if (m.geometry) parts.push(`geometry(${Object.keys(m.geometry).join(", ")})`);
    if (m.style) parts.push(`style(${m.style.join(", ")})`);
    console.log(`  ~ ${m.id} (${m.type} "${m.name}"): ${parts.join(" · ")}`);
  }
  if (modified.length > 20) console.log(`  ... and ${modified.length - 20} more modified element(s)`);
  return 0;
}
