import type { DesignDocument } from "../../../core/dsl/types";
import { projectQueryHits, queryNodes, queryNodesGrouped, type NodeQueryFilter, type QueryField, type QueryGroupBy } from "../../_shared/agent-core/query";
import { rememberedToolPageId } from "./page-memory";
import { resolvePageScope } from "./page-scope";
import { guardKnownArgs } from "./tool-args";
import { toolError } from "./tool-error";
import type { ToolExecContext } from "./tools";

const QUERY_ARGS = [
  "type",
  "name",
  "nameExact",
  "parentId",
  "pageId",
  "directChildren",
  "fill",
  "tokenId",
  "unlinkedFills",
  "unlinkedStrokes",
  "fontSize",
  "fontSizeMin",
  "fontSizeMax",
  "textContains",
  "groupBy",
  "fields",
  "limit"
] as const;

const VALID_GROUPS: ReadonlySet<string> = new Set(["type", "fill", "stroke", "fontSize", "parentId"]);
const VALID_FIELDS: ReadonlySet<string> = new Set(["id", "name", "type", "parentId", "path", "box", "text", "fill", "stroke"]);

export function runQueryNodesTool(
  args: Record<string, unknown>,
  exec: ToolExecContext,
  doc: DesignDocument,
  pageParam: string | undefined
): { ok: boolean; output: string } {
  const guard = guardKnownArgs("query_nodes", args, QUERY_ARGS);
  if (!guard.ok) return { ok: false, output: guard.output };
  const scope = resolvePageScope(doc, pageParam ?? rememberedToolPageId(exec.host, doc));
  if (!scope.ok) return { ok: false, output: toolError(scope.error, scope.hint, { pages: scope.pages }) };
  const rawGroupBy = typeof args.groupBy === "string" && args.groupBy.trim() ? args.groupBy.trim() : undefined;
  if (rawGroupBy && !VALID_GROUPS.has(rawGroupBy)) {
    return {
      ok: false,
      output: toolError(`Unknown groupBy "${rawGroupBy}"`, "Pass groupBy as one of: type, fill, stroke, fontSize, parentId.")
    };
  }
  const fields = Array.isArray(args.fields)
    ? args.fields.filter((f): f is QueryField => typeof f === "string" && VALID_FIELDS.has(f))
    : undefined;
  const filter: NodeQueryFilter = {
    ...(args as NodeQueryFilter),
    pageId: scope.page.id,
    ...(fields && fields.length > 0 ? { fields } : {})
  };
  if (rawGroupBy) {
    const grouped = queryNodesGrouped(doc, { ...filter, groupBy: rawGroupBy as QueryGroupBy });
    return { ok: true, output: JSON.stringify(grouped) };
  }
  const hits = queryNodes(doc, filter);
  const nodes = fields && fields.length > 0 ? projectQueryHits(hits, fields) : hits;
  return { ok: true, output: JSON.stringify({ count: hits.length, nodes }) };
}
