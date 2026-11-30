import { useRef } from "preact/hooks";
import { getActivePage } from "../../core/dsl/document-ops";
import { ComponentSetElement, DesignDocument, DesignElement, InstanceElement } from "../../core/dsl/types";
import { flattenElements } from "../../core/geometry/tree-ops";
import {
  createInstanceFromComponent,
  hasAnythingToReset,
  removeInstanceOverrides,
  resetInstance
} from "../../core/interactions/component-ops";
import {
  addVariant,
  addVariantProperty,
  combineAsVariants,
  setComponentSetCollapsed
} from "../../core/interactions/component-variants";
import { promotionTargets, promoteSelectionToComponents } from "../../core/interactions/component-batch";
import { findMasterComponent, groupComponentSets } from "../../core/interactions/component-inventory";
import { setNodeHolding } from "../../core/interactions/component-set-tree";
import { resolveInstanceSelection, isStoredNode } from "../../core/interactions/instance-resolve";
import { VARIANT_LABELS } from "../inspector/variant-labels";
import { useEditorCommandSpecs } from "../commands/editor-commands";
import { t } from "../../i18n";

export interface UseComponentCommandsOptions {
  docRef: { current: DesignDocument };
  commitSnapshot: (doc: DesignDocument) => void;
  setSelectedIds: (ids: Set<string>) => void;
  selectedIds: Set<string>;
  primarySelected: DesignElement | null | undefined;
  locateComponent: (componentId: string) => void;
  showHint: (message: string) => void;
}

export function useComponentCommands({
  docRef,
  commitSnapshot,
  setSelectedIds,
  selectedIds,
  primarySelected,
  locateComponent,
  showHint
}: UseComponentCommandsOptions) {
  const live = useRef({ selectedIds, primarySelected });
  live.current = { selectedIds, primarySelected };

  const masterIdOf = (el: DesignElement | null | undefined): string | null => {
    if (!el) return null;
    if (el.type === "instance") return (el as InstanceElement).componentId || null;
    return resolveInstanceSelection(docRef.current, el.id)?.instance.componentId || null;
  };

  useEditorCommandSpecs(() => {
    const primary = () => live.current.primarySelected;
    const instance = (): InstanceElement | null =>
      primary()?.type === "instance" ? (primary() as InstanceElement) : null;
    const storedSelection = (): DesignElement[] => {
      const ids = live.current.selectedIds;
      return flattenElements(getActivePage(docRef.current).children || []).filter((el) => ids.has(el.id));
    };
    const batchTargets = () => promotionTargets(getActivePage(docRef.current).children || [], storedSelection());
    const selectedComponents = () => storedSelection().filter((el) => el.type === "component");
    const childSelection = () => {
      const el = primary();
      return el ? resolveInstanceSelection(docRef.current, el.id) : null;
    };
    const childHasOverrides = () => {
      const sel = childSelection();
      return Boolean(
        sel?.overridable && (sel.instance.overrides || []).some((o) => o.targetId === sel.masterNodeId)
      );
    };

    return [
      ["createInstance", {
        run: () => {
          const el = primary();
          if (!el || el.type !== "component") return;
          const { doc: nextDoc, instance } = createInstanceFromComponent(docRef.current, el.id);
          if (!instance) return;
          commitSnapshot(nextDoc);
          setSelectedIds(new Set([instance.id]));
        },
        enabled: () => primary()?.type === "component"
      }],

      ["goToMainComponent", {
        run: () => {
          const id = masterIdOf(primary());
          if (id) locateComponent(id);
        },
        enabled: () => Boolean(masterIdOf(primary()))
      }],

      ["resetInstanceChanges", {
        run: () => {
          const inst = instance();
          if (!inst) return;
          const next = resetInstance(docRef.current, inst.id);
          if (next) commitSnapshot(next);
          else showHint(t("component.resetNothing"));
        },
        enabled: () => {
          const inst = instance();
          if (!inst || !isStoredNode(docRef.current, inst.id)) return false;
          return hasAnythingToReset(inst, findMasterComponent(docRef.current, inst.componentId) ?? undefined);
        }
      }],

      ["toggleComponentSetCollapse", {
        run: (setId: string) => {
          if (typeof setId !== "string") return;
          const el = flattenElements(getActivePage(docRef.current).children).find((e) => e.id === setId);
          const next = setComponentSetCollapsed(
            docRef.current,
            setId,
            el?.type !== "componentSet" ? false : !(el as ComponentSetElement).collapsed
          );
          if (next) commitSnapshot(next);
        },
        enabled: () => true
      }],

      ["createComponents", {
        run: () => {
          const res = promoteSelectionToComponents(docRef.current, batchTargets());
          if (!res) return;
          commitSnapshot(res.doc);
          setSelectedIds(new Set(res.created));
          if (res.hoisted) showHint(t("component.hoistedMaster"));
        },
        enabled: () => batchTargets().length > 0
      }],

      ["combineAsVariants", {
        run: () => {
          const res = combineAsVariants(
            docRef.current,
            selectedComponents().map((el) => el.id),
            VARIANT_LABELS
          );
          if (!res) return;
          commitSnapshot(res.doc);
          setSelectedIds(new Set([res.setId]));
        },
        enabled: () => selectedComponents().length >= 2
      }],

      ["addVariant", {
        run: () => {
          const el = primary();
          if (!el) return;
          if (el.type === "componentSet") {
            const set = groupComponentSets(docRef.current).sets.find((s) => s.setNodeId === el.id);
            const source =
              set?.defaultMember.id ?? (el as ComponentSetElement).children?.[0]?.id;
            if (!source) return;
            const res = addVariant(
              docRef.current,
              source,
              VARIANT_LABELS,
              Object.keys((el as ComponentSetElement).variantGroupProperties ?? {})[0]
            );
            if (!res.doc) return;
            commitSnapshot(res.doc);
            if (res.variant) setSelectedIds(new Set([res.variant.id]));
            return;
          }
          if (el.type !== "component") return;
          if (!setNodeHolding(docRef.current, el.id)) {
            const made = addVariantProperty(docRef.current, el.id, VARIANT_LABELS);
            if (!made.set) return;
            commitSnapshot(made.doc);
            setSelectedIds(new Set([made.set.id]));
            return;
          }
          const res = addVariant(docRef.current, el.id, VARIANT_LABELS);
          if (!res.doc) return;
          commitSnapshot(res.doc);
          if (res.variant) setSelectedIds(new Set([res.variant.id]));
        },
        enabled: () => {
          const type = primary()?.type;
          return type === "component" || type === "componentSet";
        }
      }],

      ["resetNodeOverrides", {
        run: () => {
          const sel = childSelection();
          if (!sel) return;
          const next = removeInstanceOverrides(docRef.current, sel.instanceId, sel.masterNodeId);
          if (next) commitSnapshot(next);
        },
        enabled: childHasOverrides
      }]
    ];
  });
}
