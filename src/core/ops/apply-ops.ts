import type { DesignDocument, DesignElement } from "../dsl/types";
import { getActivePage, updateActivePageElements } from "../dsl/document-ops";
import { resolveInstanceSelection, type InstanceSelection } from "../interactions/instance-resolve";
import {
  findElementById,
  findParentById,
  insertElementIntoContainer,
  isContainer,
  mapElements,
  removeElementFromTree
} from "../geometry/tree-ops";
import {
  createComponentFromElement,
  createInstanceFromComponent,
  detachInstance,
  resetInstance
} from "../interactions/component-ops";
import { performBooleanOperation, type BooleanOp } from "../geometry/boolean-ops";
import { layoutOf } from "../dsl/layout-flat";
import { pxLength } from "../dsl/normalize/shared";
import { mergeProps } from "./patch-props";
import { REPEAT_IDENT, substituteTemplate } from "./repeat-template";
import { applyComponentIntent } from "./component-intent";
import { absoluteOriginOf, placeElement, wrapInLayout } from "./placement";
import { isObj, mintId, num, str } from "./op-primitives";
import { compileHtmlToFish } from "../html-author";
import { refuseDerived, runOps, type ApplyOpsResult, type OpOutcome, type OpStepResult } from "./core-ops";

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
      case "insert-html": {
        const html = str(raw.html);
        if (!html) return fail("insert-html needs `html: string`");
        const parentId = str(raw.parentId);
        const parent = parentId ? findElementById(els, parentId) : null;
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
        if (lossy.length > 0) return fail(lossy[0].message);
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

        const repeatParentId = str(raw.parentId);
        const repeatParent = repeatParentId ? findElementById(els, repeatParentId) : null;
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
          const x = (pxLength((element as { x?: unknown }).x) ?? 0) + offsetX;
          const y = (pxLength((element as { y?: unknown }).y) ?? 0) + offsetY;
          const placedOne = placeElement(els, { ...element, x, y } as DesignElement, repeatParentId ? { x, y } : undefined, repeatParentId);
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
        const id = created.instance.id;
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
          next = updateActivePageElements(next, insertElementIntoContainer(stripped, local, parentId));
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
        const { doc: next, newElementId } = performBooleanOperation(cur, new Set(ids), intent as BooleanOp);
        if (!newElementId) {
          return fail(`boolean ${intent} produced nothing: it needs at least two shapes that draw an outline (rect / ellipse / polygon / star / path)`, ids[0]);
        }
        return { doc: next, outcome: { op, ok: true, detail: `${intent} of ${found.length} shapes`, id: newElementId } };
      }

      default:
        return null;
    }
  });
}
