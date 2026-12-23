import type { DesignDocument, DesignElement, DesignToken, ShaderDef, ShaderInput } from "../../../../core/dsl/types";
import type { BooleanOp } from "../../../../core/geometry/boolean-ops";
import type { InstanceSelection } from "../../../../core/interactions/instance-resolve";
import { pxLength } from "../../../../core/dsl/normalize/shared";
import {
  composeColorAlpha,
  createColorToken,
  createComponentFromElement,
  createId,
  createInstanceFromComponent,
  createNumberToken,
  detachInstance,
  findElementById,
  findParentById,
  getActivePage,
  insertElementIntoContainer,
  isContainer,
  layoutOf,
  mapElements,
  parseCssColor,
  performBooleanOperation,
  removeElementFromTree,
  resetInstance,
  resolveInstanceSelection,
  updateActivePageElements
} from "../../../_host";
import { mergeProps } from "./patch-props";
import { REPEAT_IDENT, substituteTemplate } from "./repeat-template";
import { applyComponentIntent } from "./component-intent";
import { absoluteOriginOf, placeElement, wrapInLayout } from "./placement";
import { isObj, mintId, num, str } from "./op-primitives";
import { compileHtmlToFish } from "../html-author";
import { queryNodes, type NodeQueryFilter } from "../query";
import { applyPatchOp, refuseDerived, runOps, type ApplyOpsResult, type OpOutcome, type OpStepResult } from "./core-ops";
import { applyDuplicateOp, applyMoveOp } from "./tree-ops";
import { applyExtractComponentOp, applySwapInstanceOp } from "./extract-ops";

export type { ApplyOpsResult, OpOutcome };

export interface ApplyOpsOptions {
  compileHtml?: typeof compileHtmlToFish;
}

const BOOLEAN_OPS: BooleanOp[] = ["union", "subtract", "intersect", "exclude"];

export function applyOps(doc: DesignDocument, input: unknown, options?: ApplyOpsOptions): ApplyOpsResult {
  const compileHtml = options?.compileHtml ?? compileHtmlToFish;
  return runOps(doc, input, ({ doc: cur, els, op, targetId, target, raw, commit, fail }): OpStepResult | null => {
    const componentIntent = applyComponentIntent(cur, op, targetId, raw);
    if (componentIntent) return componentIntent;

    switch (op) {
      case "add-page": {
        const activePage = getActivePage(cur);
        const existingPages = Array.isArray(cur.pages) && cur.pages.length > 0 ? cur.pages : [activePage];
        const requestedName = str(raw.name)?.trim();
        const name = requestedName || `Page ${existingPages.length + 1}`;
        const duplicateName = existingPages.find((page) => page.name === name);
        if (duplicateName) {
          return fail(
            `a page named "${name}" already exists (#${duplicateName.id}) — use @page "${name}"; to scope blocks to it, or choose another page name`
          );
        }
        const requestedId = str(raw.id)?.trim();
        let id = requestedId || createId("page");
        if (existingPages.some((page) => page.id === id)) {
          if (!requestedId) id = createId("page");
          else return fail(`page id "${id}" already exists`);
        }
        const canvas = activePage.canvas ?? cur.canvas;
        const page = {
          id,
          name,
          canvas: canvas ? { ...canvas } : undefined,
          children: []
        } as (typeof existingPages)[number];
        return {
          doc: { ...cur, pages: [...existingPages, page] },
          outcome: { op, ok: true, detail: `added page "${name}" (${id})`, id }
        };
      }

      case "remove-page": {
        const activePage = getActivePage(cur);
        const existingPages = Array.isArray(cur.pages) && cur.pages.length > 0 ? cur.pages : [activePage];
        const requestedId = str(raw.id)?.trim();
        const requestedName = str(raw.name)?.trim() ?? str(raw.page)?.trim();
        const ref = requestedId ?? requestedName;
        if (!ref) return fail("remove-page needs `id` or `name`");
        const targetPage =
          (requestedId ? existingPages.find((p) => p.id === requestedId) : undefined) ??
          existingPages.find((p) => p.id === ref) ??
          existingPages.find((p) => p.name === ref) ??
          existingPages.find((p) => p.name.toLowerCase() === ref.toLowerCase());
        if (!targetPage) {
          const available = existingPages.map((p) => `${p.name} (${p.id})`).join(", ");
          return fail(`no page matching "${ref}" (available: ${available})`);
        }
        if (existingPages.length <= 1) {
          return fail(`cannot remove the only page "${targetPage.name}"`);
        }
        const force = raw.force === true;
        const pageChildren = targetPage.children ?? [];
        const masterIds = new Set<string>();
        const collectMasters = (nodes: readonly DesignElement[] | undefined) => {
          for (const node of nodes ?? []) {
            if (node.type === "component" || node.type === "componentSet") masterIds.add(node.id);
            const kids = (node as { children?: DesignElement[] }).children;
            if (kids?.length) collectMasters(kids);
          }
        };
        collectMasters(pageChildren);
        const externalRefs: string[] = [];
        if (masterIds.size > 0) {
          const collectRefs = (nodes: readonly DesignElement[] | undefined) => {
            for (const node of nodes ?? []) {
              if (node.type === "instance") {
                const compId = (node as { componentId?: string }).componentId;
                if (compId && masterIds.has(compId)) externalRefs.push(`${node.id}→${compId}`);
              }
              const kids = (node as { children?: DesignElement[] }).children;
              if (kids?.length) collectRefs(kids);
            }
          };
          for (const p of existingPages) {
            if (p.id !== targetPage.id) collectRefs(p.children);
          }
        }
        if (!force && externalRefs.length > 0) {
          return fail(
            `page "${targetPage.name}" owns component(s) referenced from other pages (${externalRefs.slice(0, 4).join(", ")}) — detach/reassign those instances or pass force: true to remove anyway`
          );
        }
        if (!force && pageChildren.length > 0) {
          return fail(
            `page "${targetPage.name}" is not empty (${pageChildren.length} top-level element(s)) — remove its elements first or pass force: true / @remove-page "${targetPage.name}" force;`
          );
        }
        const remaining = existingPages.filter((p) => p.id !== targetPage.id);
        const nextActiveId = cur.activePageId === targetPage.id ? remaining[0].id : cur.activePageId;
        const warn = externalRefs.length > 0 ? ` (warning: ${externalRefs.length} cross-page instance ref(s) left dangling)` : "";
        return {
          doc: { ...cur, pages: remaining, activePageId: nextActiveId },
          outcome: { op, ok: true, detail: `removed page "${targetPage.name}" (${targetPage.id})${warn}`, id: targetPage.id }
        };
      }

      case "create-token": {
        const name = str(raw.name);
        if (!name) return fail("create-token needs `name`");
        const isNum = raw.type === "number" || typeof raw.value === "number";
        let colorVal = typeof raw.value === "string" && raw.value.trim() ? raw.value.trim() : "#000000";
        if (!isNum && !colorVal.startsWith("#") && colorVal.toLowerCase() !== "transparent") {
          const parsed = parseCssColor(colorVal);
          if (parsed) {
            colorVal = parsed.opacity !== undefined
              ? composeColorAlpha(parsed.color, Math.round(parsed.opacity * 100))
              : parsed.color;
          }
        }
        const tok = isNum
          ? createNumberToken(name, typeof raw.value === "number" ? raw.value : Number(raw.value ?? 0))
          : createColorToken(name, colorVal);
        const customId = str(raw.id);
        if (customId) tok.id = customId;
        const mode = str(raw.mode);
        const prev = cur.tokens ?? [];
        const idx = prev.findIndex((t) => t.id === tok.id || t.name.toLowerCase() === name.toLowerCase());
        let tokens;
        if (mode) {
          if (idx >= 0) {
            const existing = prev[idx];
            const modes = { ...(existing.modes ?? {}), [mode]: tok.value };
            tokens = prev.map((t, i) => (i === idx ? ({ ...existing, modes } as typeof existing) : t));
          } else {
            const withMode = { ...tok, modes: { [mode]: tok.value } } as typeof tok;
            tokens = [...prev, withMode];
          }
        } else if (idx >= 0) {
          const existing = prev[idx];
          const updated = (
            existing.type === tok.type
              ? {
                  ...existing,
                  ...tok,
                  id: existing.id,
                  ...(existing.type === "number" ? { category: existing.category } : {})
                }
              : {
                  ...tok,
                  id: existing.id
                }
          ) as DesignToken;
          tokens = prev.map((t, i) => (i === idx ? updated : t));
        } else {
          tokens = [...prev, tok];
        }
        return {
          doc: { ...cur, tokens },
          outcome: { op, ok: true, detail: mode ? `token ${name} [${mode}]` : `token ${name}`, id: idx >= 0 ? prev[idx].id : tok.id }
        };
      }

      case "upsert-shader": {
        const id = str(raw.id)?.trim();
        if (!id) return fail("upsert-shader needs `id`");
        if (id.startsWith("fish:")) {
          return fail(
            `cannot overwrite built-in shader "${id}" — use a custom id such as "custom-${id.slice(5)}" and reference it in fills[]`
          );
        }
        const source = str(raw.source)?.trim();
        if (!source) return fail("upsert-shader needs `source` (GLSL fragment body defining vec4 shade(vec2 uv))");
        if (source.length > 16384) return fail("upsert-shader `source` exceeds 16KB limit");
        const name = str(raw.name)?.trim() || id;
        const rawInputs = Array.isArray(raw.inputs) ? raw.inputs : undefined;
        const inputs: ShaderInput[] | undefined = rawInputs
          ? rawInputs.filter((item): item is ShaderInput => isObj(item) && typeof item.name === "string" && typeof item.kind === "string")
          : undefined;
        const nextDef: ShaderDef = {
          id,
          name,
          kind: "fill",
          lang: "glsl",
          source,
          ...(inputs && inputs.length > 0 ? { inputs } : {})
        };
        const prev = cur.shaders ?? [];
        const idx = prev.findIndex((s) => s.id === id);
        const shaders = idx >= 0 ? prev.map((s, i) => (i === idx ? nextDef : s)) : [...prev, nextDef];
        return {
          doc: { ...cur, shaders },
          outcome: { op, ok: true, detail: idx >= 0 ? `updated shader "${id}"` : `created shader "${id}"`, id }
        };
      }

      case "batch-patch": {
        const props = raw.props;
        if (!isObj(props)) return fail("batch-patch needs `props: { ... }`");
        if (props.fills !== undefined && props.color !== undefined) {
          return fail(
            'batch-patch cannot combine "fills" and "color" in the same props. Hint: use "fills" alone (works on both text and shapes) or split batch-patch by query: { type: "text" } vs shapes'
          );
        }
        let ids: string[] = [];
        if (Array.isArray(raw.targetIds)) {
          ids = raw.targetIds.filter((v): v is string => typeof v === "string" && Boolean(v));
        }
        if (isObj(raw.query)) {
          const hits = queryNodes(cur, raw.query as NodeQueryFilter).map((h) => h.id);
          if (ids.length > 0) {
            const hitSet = new Set(hits);
            ids = ids.filter((id) => hitSet.has(id));
          } else {
            ids = hits;
          }
        } else if (!Array.isArray(raw.targetIds)) {
          return fail("batch-patch needs `targetIds: [...]` or `query: { ... }`");
        }
        const uniqueIds = [...new Set(ids)];
        if (uniqueIds.length === 0) return fail("batch-patch matched 0 element(s)");
        let nextDoc = cur;
        for (const id of uniqueIds) {
          const step = applyPatchOp(nextDoc, id, props);
          if (!step.outcome.ok) return fail(`batch-patch failed on "${id}": ${step.outcome.detail}`, id);
          nextDoc = step.doc;
        }
        return {
          doc: nextDoc,
          outcome: { op, ok: true, detail: `batch-patched ${uniqueIds.length} element(s)`, id: uniqueIds[0] }
        };
      }

      case "insert-html": {
        const html = str(raw.html);
        if (!html) return fail("insert-html needs `html: string`");
        const rawParentId = str(raw.parentId);
        const foundParent = rawParentId ? findElementById(els, rawParentId) : null;
        const pageId = getActivePage(cur).id;
        const isRootAlias =
          !foundParent && (rawParentId === "root" || rawParentId === "canvas" || rawParentId === pageId);
        const parentId = isRootAlias ? undefined : rawParentId;
        const parent = parentId ? foundParent : null;
        if (parentId && !parent) {
          const parentDerived = resolveInstanceSelection(cur, parentId);
          return parentDerived
            ? refuseDerived(cur, op, parentDerived)
            : fail(`no element with id "${parentId}"`, parentId);
        }
        if (parent && !isContainer(parent)) {
          return fail(`"${parentId}" is a ${parent.type}; only a frame / component can take children`, parentId);
        }
        const parentLayout = parent ? (layoutOf(parent) ?? null) : null;
        const compiled = compileHtml(html, {
          doc: cur,
          parentLayout,
          parentBox: parent ? { width: parent.width, height: parent.height } : undefined,
          idPrefix: `${mintId("html")}_`
        });
        const lossy = compiled.repairs.filter((r) => r.severity !== "info");
        if (lossy.length > 0) {
          const unique = [...new Set(lossy.map((r) => r.message))];
          const shown = unique.slice(0, 10);
          const suffix = unique.length > shown.length ? ` (+${unique.length - shown.length} more)` : "";
          return fail(shown.join("; ") + suffix);
        }
        if (compiled.nodes.length === 0) return fail("insert-html produced no elements");
        let nextEls = els;
        const insertIndex = num(raw.index);
        compiled.nodes.forEach((node, i) => {
          const at = insertIndex !== undefined ? insertIndex + i : undefined;
          nextEls = insertElementIntoContainer(nextEls, node, parentId, at);
        });
        const ids = compiled.nodes.map((n) => n.id);
        return {
          doc: commit(nextEls),
          outcome: { op, ok: true, detail: `inserted ${ids.length} element(s) from HTML`, id: ids[0] }
        };
      }

      case "repeat": {
        const template = raw.template;
        if (!isObj(template)) return fail("repeat needs `template: { ... }`");

        const hasOver = Array.isArray(raw.over);
        const hasCount = raw.count !== undefined;
        if (hasOver === hasCount) {
          return fail(`repeat needs exactly one of \`over: [...]\` or \`count: N\`${hasOver ? " (both were given)" : " (neither was given)"}`);
        }
        let entries: unknown[];
        if (hasOver) {
          entries = raw.over as unknown[];
        } else {
          const count = num(raw.count);
          if (count === undefined || !Number.isInteger(count) || count < 0) {
            return fail("repeat `count` must be a non-negative integer");
          }
          entries = Array.from({ length: count }, (_, i) => i);
        }

        const as = str(raw.as) ?? "item";
        if (as === "i" || !REPEAT_IDENT.test(as)) {
          return fail(`repeat \`as\` must be an identifier other than the reserved "i" (got "${as}")`);
        }

        const repeatPosition = raw.position;
        if (repeatPosition !== undefined && !isObj(repeatPosition)) {
          return fail("repeat `position` must be an { x, y } offset object");
        }
        const offsetX = isObj(repeatPosition) ? pxLength(repeatPosition.x) ?? 0 : 0;
        const offsetY = isObj(repeatPosition) ? pxLength(repeatPosition.y) ?? 0 : 0;

        const rawRepeatParentId = str(raw.parentId);
        const foundRepeatParent = rawRepeatParentId ? findElementById(els, rawRepeatParentId) : null;
        const pageId = getActivePage(cur).id;
        const isRepeatRootAlias =
          !foundRepeatParent && (rawRepeatParentId === "root" || rawRepeatParentId === "canvas" || rawRepeatParentId === pageId);
        const repeatParentId = isRepeatRootAlias ? undefined : rawRepeatParentId;
        const repeatParent = repeatParentId ? foundRepeatParent : null;
        if (repeatParentId && !repeatParent) {
          const parentDerived = resolveInstanceSelection(cur, repeatParentId);
          return parentDerived
            ? refuseDerived(cur, op, parentDerived)
            : fail(`no element with id "${repeatParentId}"`, repeatParentId);
        }
        if (repeatParent && !isContainer(repeatParent)) {
          return fail(`"${repeatParentId}" is a ${repeatParent.type}; only a frame / component can take children`, repeatParentId);
        }

        const idsSeen = new Set<string>();
        const prepared: DesignElement[] = [];
        for (let i = 0; i < entries.length; i += 1) {
          let substituted: unknown;
          try {
            substituted = substituteTemplate(template, { index: i, entry: entries[i], as });
          } catch (err) {
            return fail(`repeat entry ${i}: ${err instanceof Error ? err.message : String(err)}`);
          }
          if (!isObj(substituted)) return fail(`repeat entry ${i}: template did not expand to an object`);
          const explicitId = str(substituted.id);
          const id = explicitId ?? mintId("el");
          if (explicitId) {
            if (idsSeen.has(id)) {
              return fail(`repeat: id "${id}" repeats within the batch — give the template a unique id such as "x_$i"`);
            }
            idsSeen.add(id);
          }
          prepared.push({ ...substituted, id } as unknown as DesignElement);
        }

        const placed: DesignElement[] = [];
        for (const element of prepared) {
          const rawEl = element as unknown as Record<string, unknown>;
          const { left: rawLeft, top: rawTop, ...restEl } = rawEl;
          const hasWorldXY = rawEl.x !== undefined || rawEl.y !== undefined;
          const hasLocalLeftTop = rawLeft !== undefined || rawTop !== undefined;
          const baseX = pxLength(rawEl.x ?? rawLeft) ?? 0;
          const baseY = pxLength(rawEl.y ?? rawTop) ?? 0;
          const x = baseX + offsetX;
          const y = baseY + offsetY;
          const nextEl = { ...restEl, x, y } as unknown as DesignElement;
          const placedOne =
            repeatParentId && hasLocalLeftTop && !hasWorldXY
              ? nextEl
              : placeElement(els, nextEl, repeatParentId ? { x, y } : undefined, repeatParentId);
          if (!placedOne) return fail(`repeat: no container with id "${repeatParentId}"`, repeatParentId);
          placed.push(placedOne);
        }

        const withRepeats = repeatParentId
          ? commit(mapElements(els, (el) => (el.id === repeatParentId && isContainer(el) ? { ...el, children: [...(el.children ?? []), ...placed] } as DesignElement : el)))
          : commit([...els, ...placed]);
        return {
          doc: withRepeats,
          outcome: {
            op,
            ok: true,
            detail: repeatParentId ? `repeated ${placed.length} element(s) into ${repeatParentId}` : `repeated ${placed.length} element(s) at canvas level`,
            id: placed[0]?.id
          }
        };
      }

      case "make-component": {
        const created = createComponentFromElement(cur, targetId as string);
        if (!created.component) {
          return fail(
            `"${targetId}" cannot become a component (already one, or a node derived from one, or nested inside one)`,
            targetId
          );
        }
        let next = created.doc;
        const patches: Record<string, unknown> = {};
        if (str(raw.name)) patches.name = raw.name;
        if (Object.keys(patches).length > 0) {
          next = updateActivePageElements(
            next,
            mapElements(getActivePage(next).children, (el) =>
              el.id === created.component!.id ? (mergeProps(el as unknown as Record<string, unknown>, patches) as unknown as DesignElement) : el
            )
          );
        }
        return {
          doc: next,
          outcome: {
            op,
            ok: true,
            detail: created.component.id === targetId ? "promoted to component" : "wrapped in a frame and promoted — the component has a new id",
            id: created.component.id
          }
        };
      }

      case "instantiate": {
        const componentId = str(raw.componentId);
        if (!componentId) return fail("instantiate needs `componentId`");
        const position = isObj(raw.position) ? { x: num(raw.position.x) ?? 0, y: num(raw.position.y) ?? 0 } : undefined;
        const created = createInstanceFromComponent(cur, componentId, position);
        if (!created.instance) return fail(`no component with id "${componentId}" (a master is a node with type:"component")`, componentId);
        let next = created.doc;
        let id = created.instance.id;
        const desiredId = str(raw.id);
        if (desiredId && desiredId !== id && !findElementById(getActivePage(next).children, desiredId)) {
          next = updateActivePageElements(
            next,
            mapElements(getActivePage(next).children, (el) => (el.id === id ? { ...el, id: desiredId } : el))
          );
          id = desiredId;
        }
        const parentId = str(raw.parentId);
        if (parentId) {
          const parent = findElementById(getActivePage(next).children, parentId);
          if (!parent || !isContainer(parent)) {
            return { doc: next, outcome: { op, ok: true, detail: `instantiated at canvas level; "${parentId}" cannot take children`, id } };
          }
          const list = getActivePage(next).children;
          const [stripped, moved] = removeElementFromTree(list, id);
          const parentAbs = absoluteOriginOf(stripped, parentId);
          if (!moved || !parentAbs) return { doc: next, outcome: { op, ok: true, detail: `instantiated at canvas level; could not move into ${parentId}`, id } };
          const local = { ...moved, x: moved.x - parentAbs.x, y: moved.y - parentAbs.y } as DesignElement;
          const rawIndex = num(raw.index);
          const at = rawIndex !== undefined ? Math.max(0, Math.floor(rawIndex)) : undefined;
          next = updateActivePageElements(next, insertElementIntoContainer(stripped, local, parentId, at));
          if (position) {
            const detail = `instantiated ${componentId} in ${parentId} at local (${Math.round(local.x)}, ${Math.round(local.y)}) [world (${Math.round(position.x)}, ${Math.round(position.y)})]`;
            return { doc: next, outcome: { op, ok: true, detail, id } };
          }
        }
        return { doc: next, outcome: { op, ok: true, detail: `instantiated ${componentId}`, id } };
      }

      case "reset-instance": {
        if (!target) return fail("reset-instance needs `targetId`");
        if (target.type !== "instance") return fail(`"${targetId}" is a ${target.type}, not an instance`, targetId);
        const cleared = resetInstance(cur, targetId as string);
        if (!cleared) {
          return { doc: cur, outcome: { op, ok: true, detail: "nothing to reset — the instance already reads as its master", id: targetId } };
        }
        return { doc: cleared, outcome: { op, ok: true, detail: "overrides cleared", id: targetId } };
      }

      case "detach-instance": {
        if (!target) return fail("detach-instance needs `targetId`");
        if (target.type !== "instance") return fail(`"${targetId}" is a ${target.type}, not an instance`, targetId);
        const detached = detachInstance(cur, targetId as string);
        if (!detached.frame) return fail(`detach failed: no master for "${targetId}"`, targetId);
        return { doc: detached.doc, outcome: { op, ok: true, detail: "instance expanded into a frame", id: detached.frame.id } };
      }

      case "intent": {
        const intent = str(raw.intent);
        const ids = Array.isArray(raw.targetIds) ? raw.targetIds.filter((v): v is string => typeof v === "string") : [];
        if (ids.length === 0) return fail("intent needs `targetIds: [...]`");
        if (intent !== "wrap-in-stack" && intent !== "wrap-in-grid") {
          return fail(`intent "${intent ?? "(none)"}" is not applied by this tool; wrap-in-stack and wrap-in-grid are`);
        }
        const wrappedId = ids.map((id) => resolveInstanceSelection(cur, id)).find((s): s is InstanceSelection => Boolean(s));
        if (wrappedId) return refuseDerived(cur, op, wrappedId);
        const wrapped = wrapInLayout(els, ids, intent === "wrap-in-grid", isObj(raw.params) ? raw.params : {});
        if (!wrapped) return fail("wrap needs every target to share one parent", ids[0]);
        return { doc: commit(wrapped.els), outcome: { op, ok: true, detail: `wrapped ${ids.length} element(s) in a ${intent === "wrap-in-grid" ? "grid" : "flex"} frame`, id: wrapped.id } };
      }

      case "boolean": {
        const ids = Array.isArray(raw.targetIds) ? raw.targetIds.filter((v): v is string => typeof v === "string") : [];
        if (ids.length < 2) return fail("boolean needs `targetIds: [id, id]` — at least two shapes");
        const intent = str(raw.intent) ?? str(raw.operation);
        if (!intent || !BOOLEAN_OPS.includes(intent as BooleanOp)) {
          return fail(`boolean needs \`intent\` (or \`operation\`) of ${BOOLEAN_OPS.join(" | ")}`, ids[0]);
        }
        const located = ids.map((id) => ({ id, el: findElementById(els, id) }));
        const found = located.filter((x): x is { id: string; el: DesignElement } => Boolean(x.el));
        const derived = located
          .filter((x) => !x.el)
          .map((x) => resolveInstanceSelection(cur, x.id))
          .filter((s): s is InstanceSelection => Boolean(s));
        if (derived.length > 0) return refuseDerived(cur, op, derived[0]);
        const unknown = located.filter((x) => !x.el).map((x) => x.id);
        if (unknown.length > 0) return fail(`no element with id "${unknown.join('", "')}"`, unknown[0]);
        const parents = new Set(found.map((x) => findParentById(els, x.id)?.id ?? null));
        if (parents.size > 1) {
          return fail(
            `boolean needs shapes that share one parent; the targets span ${parents.size} different levels — select shapes inside the same frame together`,
            ids[0]
          );
        }
        const { doc: boolDoc, newElementId } = performBooleanOperation(cur, new Set(ids), intent as BooleanOp);
        if (!newElementId) {
          return fail(`boolean ${intent} produced nothing: it needs at least two shapes that draw an outline (rect / ellipse / polygon / star / path)`, ids[0]);
        }
        let next = boolDoc;
        let finalId = newElementId;
        const desiredId = str(raw.id);
        const desiredName = str(raw.name);
        if ((desiredId && desiredId !== newElementId && !findElementById(getActivePage(next).children, desiredId)) || desiredName) {
          const nextId = desiredId && !findElementById(getActivePage(next).children, desiredId) ? desiredId : newElementId;
          next = updateActivePageElements(
            next,
            mapElements(getActivePage(next).children, (el) =>
              el.id === newElementId
                ? { ...el, id: nextId, ...(desiredName ? { name: desiredName } : {}) }
                : el
            )
          );
          finalId = nextId;
        }
        return { doc: next, outcome: { op, ok: true, detail: `${intent} of ${found.length} shapes`, id: finalId } };
      }

      case "move":
        return applyMoveOp({ doc: cur, els, targetId, target, derived: null, raw, commit, fail });

      case "duplicate":
        return applyDuplicateOp({ doc: cur, els, targetId, target, derived: null, raw, commit, fail });

      case "extract-component":
        return applyExtractComponentOp({ doc: cur, els, targetId, target, raw, fail });

      case "swap-instance":
        return applySwapInstanceOp({ doc: cur, els, targetId, target, raw, commit, fail });

      default:
        return null;
    }
  });
}
