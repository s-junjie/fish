import type {
  AssetRef,
  DesignDocument,
  DesignElement,
  FontSpec,
  InstanceElement,
  Page
} from "./dsl/types";
import { adoptTopLevelElements, getActivePage } from "./dsl/document-ops";
import { relayoutDocumentTree } from "./compile";
import { documentStem } from "./document-title";
import { createId } from "./id";
import { isContainer } from "./geometry/tree-ops";


export function mergeDocumentPages(doc: DesignDocument, incomingDoc: DesignDocument): DesignDocument {
  const incoming = adoptTopLevelElements(incomingDoc);
  const clones = (incoming.pages?.length ? incoming.pages : [synthesizePage(incoming)]).map(clonePage);
  const idMap = new Map<string, string>();
  clones.forEach((page) => page.children.forEach((el) => reid(el, idMap)));
  clones.forEach((page) => page.children.forEach((el) => rebind(el, idMap)));

  const taken = new Set(doc.pages.map((p) => p.name));
  const appended: Page[] = clones.map((page) => {
    const name = uniquePageName(page.name, taken);
    taken.add(name);
    return {
      ...page,
      id: createId("page"),
      name,
      children: relayoutDocumentTree(page.children)
    };
  });

  const active = appended[0];
  return {
    ...doc,
    pages: [...doc.pages, ...appended],
    activePageId: active.id,
    assets: mergeById(doc.assets, incoming.assets),
    styles: mergeById(doc.styles, incoming.styles),
    tokens: mergeById(doc.tokens, incoming.tokens),
    fonts: mergeFonts(doc.fonts, incoming.fonts)
  };
}

function synthesizePage(incoming: DesignDocument): Page {
  return {
    id: "page_1",
    name: incoming.name || "Page 1",
    canvas: { ...(incoming.canvas as Page["canvas"]) },
    children: getActivePage(incoming).children
  };
}

function clonePage(page: Page): Page {
  return JSON.parse(JSON.stringify(page)) as Page;
}

function reid(node: DesignElement, idMap: Map<string, string>): void {
  const fresh = createId(node.type);
  idMap.set(node.id, fresh);
  node.id = fresh;
  if (isContainer(node)) (node.children || []).forEach((child) => reid(child, idMap));
}

function rebind(node: DesignElement, idMap: Map<string, string>): void {
  if (node.type === "instance") {
    const mapped = idMap.get((node as InstanceElement).componentId);
    if (mapped) (node as InstanceElement).componentId = mapped;
  }
  const onPath = (node as unknown as { onPath?: { pathId?: string } }).onPath;
  if (onPath && typeof onPath.pathId === "string") {
    const mapped = idMap.get(onPath.pathId);
    if (mapped) onPath.pathId = mapped;
  }
  if (isContainer(node)) (node.children || []).forEach((child) => rebind(child, idMap));
}

function uniquePageName(wanted: string, taken: Set<string>): string {
  const base = wanted.trim() || "Page";
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base} ${n}`)) n += 1;
  return `${base} ${n}`;
}

function mergeById<T extends { id: string }>(
  current: readonly T[] | undefined,
  incoming: readonly T[] | undefined
): T[] | undefined {
  if (!incoming?.length) return current as T[] | undefined;
  const seen = new Set((current ?? []).map((entry) => entry.id));
  const added = incoming.filter((entry) => !seen.has(entry.id));
  return added.length ? [...(current ?? []), ...added] : (current as T[] | undefined);
}

function mergeFonts(
  current: FontSpec[] | undefined,
  incoming: FontSpec[] | undefined
): FontSpec[] | undefined {
  if (!incoming?.length) return current;
  const families = new Set((current ?? []).map((f) => f.family));
  const added = incoming.filter((f) => !families.has(f.family));
  return added.length ? [...(current ?? []), ...added] : current;
}

export function documentJsonFileName(doc: DesignDocument, fileName?: string | null): string {
  const stem = documentStem(fileName, null);
  if (stem) return `${stem}.fish.json`;
  const base = (doc.name || "untitled")
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^\w.-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${base || "untitled"}.fish.json`;
}