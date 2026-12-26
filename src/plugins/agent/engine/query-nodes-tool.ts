import type { DesignDocument } from "../../../core/dsl/types";
import {
  projectQueryHits,
  queryNodesGrouped,
  queryNodesWithMeta,
  type NodeQueryFilter,
  type QueryField,
  type QueryGroupBy
} from "../../_shared/agent-core/query";
import { buildScopedPageNotice, rememberedToolPageId } from "./page-memory";
import { resolvePageScope } from "./page-scope";
import { guardKnownArgs } from "./tool-args";
import { toolError } from "./tool-error";
import type { ToolExecContext } from "./tools";

const QUERY_ARGS = [
  "type",
  "name",
  "nameExact",
  "parentId",
  "componentId",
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
  "limit",
  "offset"
] as const;

const VALID_GROUPS: ReadonlySet<string> = new Set(["type", "fill", "stroke", "fontSize", "parentId"]);
const VALID_FIELDS: ReadonlySet<string> = new Set(["id", "name", "type", "parentId", "path", "box", "text", "fill", "stroke"]);
const QUERY_OUTPUT_BUDGET = 14_500;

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
  const scopedPageNotice = buildScopedPageNotice(doc, pageParam, scope.page.id);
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
  const offset =
    typeof args.offset === "number" && Number.isFinite(args.offset) && args.offset > 0
      ? Math.floor(args.offset)
      : 0;
  const requestedLimit =
    typeof args.limit === "number" && Number.isFinite(args.limit) && args.limit > 0
      ? Math.floor(args.limit)
      : undefined;
  const filter: NodeQueryFilter = {
    ...(args as NodeQueryFilter),
    pageId: scope.page.id,
    ...(fields && fields.length > 0 ? { fields } : {}),
    ...(requestedLimit !== undefined ? { limit: requestedLimit } : {}),
    offset
  };
  if (rawGroupBy) {
    const grouped = queryNodesGrouped(doc, { ...filter, groupBy: rawGroupBy as QueryGroupBy });
    return {
      ok: true,
      output: JSON.stringify({ ...grouped, totalCount: grouped.count, ...(scopedPageNotice ? { scopedPageNotice } : {}) })
    };
  }
  const { hits, totalCount, truncated: limitTruncated } = queryNodesWithMeta(doc, filter);
  const projected = fields && fields.length > 0 ? projectQueryHits(hits, fields) : hits;
  const pageNodes: unknown[] = [];
  let usedChars = 160;
  for (const item of projected) {
    const itemLen = JSON.stringify(item).length + 2;
    if (pageNodes.length > 0 && usedChars + itemLen > QUERY_OUTPUT_BUDGET) break;
    pageNodes.push(item);
    usedChars += itemLen;
  }
  const budgetTruncated = pageNodes.length < projected.length;
  const truncated = limitTruncated || budgetTruncated || offset + pageNodes.length < totalCount;
  const nextOffset = truncated ? offset + pageNodes.length : undefined;
  return {
    ok: true,
    output: JSON.stringify({
      count: pageNodes.length,
      totalCount,
      truncated,
      ...(offset > 0 || truncated ? { returned: pageNodes.length } : {}),
      ...(offset > 0 ? { offset } : {}),
      ...(truncated
        ? {
            nextOffset,
            hint: `Showing ${pageNodes.length} of ${totalCount} matching nodes (offset=${offset}). Pass offset=${nextOffset} to paginate, or narrow with parentId/type/name/limit.`
          }
        : {}),
      nodes: pageNodes,
      ...(scopedPageNotice ? { scopedPageNotice } : {})
    })
  };
}
