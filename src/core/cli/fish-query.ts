import "../plugins/install-host-bridge";
import { readDocument } from "./doc-source";
import { normalizeDesignDocument } from "../dsl/normalize";
import { syncDocumentBindings } from "../interactions/style-ops";
import { findPage, withActivePage } from "../dsl/document-ops";
import { laidOutDocument } from "../layout-report";
import { queryNodes, type NodeQueryFilter } from "../../plugins/_shared/agent-core/query";

export interface QueryCommandOptions {
  json: boolean;
  page?: string;
  type?: string;
  name?: string;
  parent?: string;
  direct?: boolean;
  fill?: string;
  token?: string;
  fontSize?: number;
  text?: string;
  limit?: number;
}

export function queryCommand(file: string, opts: QueryCommandOptions): number {
  const read = readDocument(file);
  if ("error" in read) {
    console.error(read.error);
    return read.code;
  }
  const { src, value } = read;
  const { document: normalized } = normalizeDesignDocument(value);
  let doc = syncDocumentBindings(normalized);
  if (opts.page) {
    const found = findPage(doc, opts.page);
    if (!found) {
      const msg = `no page matching "${opts.page}" in ${src.file}`;
      if (opts.json) console.log(JSON.stringify({ ok: false, file: src.file, error: msg }, null, 2));
      else console.error(msg);
      return 2;
    }
    doc = withActivePage(doc, found.id);
  }
  const prepared = laidOutDocument(doc, value).document;

  const filter: NodeQueryFilter = {
    ...(opts.type ? { type: opts.type.includes(",") ? opts.type.split(",").map((s) => s.trim()).filter(Boolean) : opts.type } : {}),
    ...(opts.name ? { name: opts.name } : {}),
    ...(opts.parent ? { parentId: opts.parent } : {}),
    ...(opts.direct ? { directChildren: true } : {}),
    ...(opts.fill ? { fill: opts.fill } : {}),
    ...(opts.token ? { tokenId: opts.token } : {}),
    ...(opts.fontSize !== undefined && Number.isFinite(opts.fontSize) ? { fontSize: opts.fontSize } : {}),
    ...(opts.text ? { textContains: opts.text } : {}),
    ...(opts.limit !== undefined && Number.isFinite(opts.limit) ? { limit: opts.limit } : {})
  };

  const nodes = queryNodes(prepared, filter);
  if (opts.json) {
    console.log(JSON.stringify({ ok: true, file: src.file, count: nodes.length, nodes }, null, 2));
    return 0;
  }

  console.log(`${src.file} · ${nodes.length} match(es)`);
  for (const hit of nodes) {
    const label = hit.name ? ` "${hit.name}"` : "";
    const parent = hit.parentId ? ` in ${hit.parentId}` : "";
    const text = hit.text ? ` · ${JSON.stringify(hit.text)}` : "";
    console.log(`  ${hit.id} (${hit.type}${label}) ${hit.box.x},${hit.box.y} ${hit.box.width}×${hit.box.height}${parent}${text}`);
  }
  return 0;
}
