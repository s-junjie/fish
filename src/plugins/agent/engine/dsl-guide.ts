import { rawDslDoc } from "../../_shared/agent-core/dsl-doc-raw";
import { DSL_GUIDE_TOPICS, parseDslSections, type DslGuideTopic } from "../../_shared/agent-core/dsl-sections";

export { DSL_GUIDE_TOPICS, type DslGuideTopic };

let cachedSections: Map<DslGuideTopic, string> | null = null;

function projectSectionForInAppAgent(content: string): string {
  return content
    .replace(
      /`edit_canvas` tool calls, `\.fish` files, `fish apply --dsl`, or stdin starting with `:root`, `@page`, `#id`, or `@rule`/g,
      "`edit_canvas` tool calls"
    )
    .replace(
      /run `\.\/tools\/fish schema` to list definitions\/keys, `--find <word>` to search, or `\.\/tools\/fish schema <key\|Def>` instead of reading that file whole; when unsure, run `fish check`/g,
      "use `schema_lookup` to search property/enum spellings, and `check_design` to validate"
    )
    .replace(/`\.\/tools\/fish schema <key>` inspects it and resolves element aliases\./g, "`schema_lookup` inspects it and resolves element aliases.")
    .replace(/`\.\/tools\/fish schema(?:\s+[^`]+)?`/g, "`schema_lookup`")
    .replace(/`fish assets import\/search`/g, "`photo` / `icon` blocks in `edit_canvas`")
    .replace(
      /\(or generate via `\.\/tools\/fish assets icon <file\.svg> --size N` \/ `--source lucide --size N`\)/g,
      "(or use `#id icon { icon: lucide:<name>; size: N; }` in `edit_canvas`)"
    )
    .replace(/`check --skip-page`/g, "`check_design` with `pageId`")
    .replace(/`fish check`/g, "`check_design`")
    .replace(/`\.\/tools\/fish compose`/g, "the document loader")
    .replace(/`fish assets import --trim`/g, "asset alpha trimming");
}

export function readDslGuideSection(topic: string): { topic: string; content: string } | null {
  const key = topic.trim().toLowerCase() as DslGuideTopic;
  if (!cachedSections) cachedSections = parseDslSections(rawDslDoc);
  const content = cachedSections.get(key);
  return content ? { topic: key, content: projectSectionForInAppAgent(content) } : null;
}
