import { DesignDocument, DesignElement, ComponentElement, ComponentSetElement, InstanceElement } from "../../core/dsl/types";
import { getActivePage } from "../../core/dsl/document-ops";
import { createComponentFromElement, detachInstance, hasAnythingToReset, instanceOwnFields, resetInstance, resetInstanceField, type InstanceOwnField } from "../../core/interactions/component-ops";
import { canBecomeComponent, canCreateComponentHere, collectComponents, findComponentSet, findMasterComponent, findVariantMember, variantHoles, variantOptionsFor } from "../../core/interactions/component-inventory";
import { componentSwapOptions, swapInstanceComponent } from "../../core/interactions/component-swap";
import { InstanceSwapPicker } from "./InstanceSwapPicker";
import { InstanceVariantSection } from "./InstanceVariantSection";
import { VariantPropertiesSection } from "./VariantPropertiesSection";
import { setNodeOf } from "./set-node";
import { VariantSetMatrix } from "./VariantSetMatrix";
import { combineAsVariants } from "../../core/interactions/component-variants";
import { VARIANT_LABELS } from "./variant-labels";
import { Section } from "./SectionHeader";
import { ComponentMark, InstanceMark, VariantSetMark } from "../ComponentMark";
import { TokenTag } from "../TokenTag";
import { SUB_LABEL_CLASS } from "../label-tier";
import { overrideLabel } from "./override-label";
import type { ComponentChildren } from "preact";
import { t } from "../../i18n";
import { RotateCcw, Unlink, ExternalLink } from "lucide-react";
import { promotionTargets, promoteSelectionToComponents } from "../../core/interactions/component-batch";
import { ACTION_BAR_CLASS, ACTION_BAR_OFF, ACTION_BAR_ON } from "./action-bar-style";
import { Button } from "../Button";

interface ComponentSectionProps {
  primarySelected: DesignElement;
  selectedElements: DesignElement[];
  docRef: { current: DesignDocument };
  onCommitSnapshot: (newDoc: DesignDocument) => void;
  setSelectedIds: (ids: Set<string>) => void;
  onLocateComponent?: (componentId: string) => void;
  onHint?: (message: string) => void;
}

export function ComponentSection({
  primarySelected,
  selectedElements,
  docRef,
  onCommitSnapshot,
  setSelectedIds,
  onLocateComponent,
  onHint
}: ComponentSectionProps) {
  const handleCreateComponent = () => {
    const { doc: nextDoc, component, hoisted } = createComponentFromElement(
      docRef.current,
      primarySelected.id
    );
    if (component) {
      onCommitSnapshot(nextDoc);
      setSelectedIds(new Set([component.id]));
      if (hoisted.length > 0 && onHint) onHint(t("component.hoistedMaster"));
    }
  };

  const multiSelected = selectedElements.length > 1;
  const batchTargets = promotionTargets(getActivePage(docRef.current).children, selectedElements);

  const handleCreateComponents = () => {
    const res = promoteSelectionToComponents(docRef.current, batchTargets);
    if (!res) return;
    onCommitSnapshot(res.doc);
    setSelectedIds(new Set(res.created));
    if (res.hoisted && onHint) onHint(t("component.hoistedMaster"));
  };

  const canCreateHere = canCreateComponentHere(getActivePage(docRef.current).children, primarySelected);

  const batchLabel =
    batchTargets.length > 1 ? t("component.createComponents") : t("component.createComponent");
  const allSelectedAreComponents =
    multiSelected &&
    selectedElements.length >= 2 &&
    selectedElements.every((el) => el.type === "component");

  const handleCombineVariants = () => {
    if (!allSelectedAreComponents) return;
    const res = combineAsVariants(
      docRef.current,
      selectedElements.map((el) => el.id),
      VARIANT_LABELS
    );
    if (res) {
      onCommitSnapshot(res.doc);
      setSelectedIds(new Set([res.setId]));
    }
  };

  const promote = (
    onClick: () => void,
    mark: ComponentChildren,
    label: string,
    title: string,
    enabled: boolean,
    data: Record<string, string | number>
  ) => (
    <div className="pt-3">
      <button
        type="button"
        onClick={onClick}
        disabled={!enabled}
        {...data}
        className={`${ACTION_BAR_CLASS} ${enabled ? ACTION_BAR_ON : ACTION_BAR_OFF}`}
        title={title}
      >
        {mark}
        <span>{label}</span>
      </button>
    </div>
  );

  const createButton = multiSelected ? (
    allSelectedAreComponents ? (
      promote(
        handleCombineVariants,
        <VariantSetMark size={13} className="shrink-0 text-component" />,
        t("component.combineAsVariants"),
        `${t("component.combineAsVariants")} (${selectedElements.length})`,
        true,
        { "data-combine-as-variants": "true" }
      )
    ) : batchTargets.length > 0 ? (
      promote(
        handleCreateComponents,
        <ComponentMark size={13} className="shrink-0 text-component" />,
        batchLabel,
        `${batchLabel} (${batchTargets.length})`,
        true,
        { "data-create-components": batchTargets.length }
      )
    ) : null
  ) : canBecomeComponent(primarySelected) ? (
    promote(
      handleCreateComponent,
      <ComponentMark size={13} className={`shrink-0 ${canCreateHere ? "text-component" : "text-ink-muted"}`} />,
      t("component.createComponent"),
      canCreateHere ? `${t("component.createComponent")} (⌥⌘K)` : t("component.nestedMaster"),
      canCreateHere,
      { "data-create-component": "true" }
    )
  ) : null;

  const componentSectionHeader =
    primarySelected.type === "componentSet"
      ? t("component.componentSet")
      : primarySelected.type === "instance"
      ? t("component.instance")
      : t("component.header");

  if (primarySelected.type === "componentSet") {
    return (
      <Section id="component" title={componentSectionHeader} className="">
        <VariantSetMatrix
          set={primarySelected as ComponentSetElement}
          docRef={docRef}
          onCommitSnapshot={onCommitSnapshot}
          onSelectVariant={(id) => setSelectedIds(new Set([id]))}
        />
      </Section>
    );
  }

  if (primarySelected.type === "component") {
    return (
      <Section id="component" title={componentSectionHeader} className="">
        <VariantPropertiesSection
          comp={primarySelected as ComponentElement}
          set={setNodeOf(docRef.current, primarySelected)}
          docRef={docRef}
          onCommitSnapshot={onCommitSnapshot}
          onSelectSet={(setId) => setSelectedIds(new Set([setId]))}
        />
      </Section>
    );
  }
  if (primarySelected.type === "instance") {
    const inst = primarySelected as InstanceElement;
    const master = findMasterComponent(docRef.current, inst.componentId);

    const handleGoToMain = () => {
      if (!master) return;
      if (onLocateComponent) onLocateComponent(master.id);
      else setSelectedIds(new Set([master.id]));
    };

    const handleReset = () => {
      const nextDoc = resetInstance(docRef.current, inst.id);
      if (nextDoc) onCommitSnapshot(nextDoc);
    };

    const handleDetach = () => {
      const { doc: nextDoc, frame } = detachInstance(docRef.current, inst.id, master || undefined);
      if (frame) {
        onCommitSnapshot(nextDoc);
        setSelectedIds(new Set([frame.id]));
        return;
      }
      onHint?.(t("component.detachNeedsMaster"));
    };

    const instanceDirty = hasAnythingToReset(inst, master ?? undefined);

    const entries = collectComponents(docRef.current);
    const set = findComponentSet(docRef.current, inst.componentId);
    const currentVariant =
      set?.members.find((m) => m.id === inst.componentId)?.variantProperties ?? {};

    const swapTo = (nextComponentId: string) => {
      const next = swapInstanceComponent(docRef.current, inst.id, nextComponentId);
      if (next) onCommitSnapshot(next);
    };

    const setVariant = (property: string, value: string) => {
      if (!set) return;
      const member = findVariantMember(set, { ...currentVariant, [property]: value });
      if (member) {
        swapTo(member.id);
        return;
      }
      onHint?.(t("component.variantCombinationMissing"));
    };

    const swapOptions = componentSwapOptions(docRef.current, inst.id, entries);

    const ownFields = instanceOwnFields(inst, master ?? undefined);
    const childOverrides = (inst.overrides ?? []).length;
    const handleResetField = (field: InstanceOwnField) => {
      const nextDoc = resetInstanceField(docRef.current, inst.id, field);
      if (nextDoc) onCommitSnapshot(nextDoc);
    };

    const identity = set ? set.name : master?.name || t("component.missingComponent");

    return (
      <Section id="component" title={componentSectionHeader} className="">
        {}
        {createButton}
        {}
        <div className="space-y-3 pt-3">
          {}
          <div className="flex items-center justify-between gap-1.5 min-w-0">
            <div className="flex items-center gap-1.5 min-w-0 flex-1">
              <InstanceMark size={13} className="shrink-0 text-component" />
              {swapOptions.length > 1 ? (
                <InstanceSwapPicker
                  className="flex-1 min-w-0"
                  options={swapOptions}
                  value={inst.componentId}
                  onSelect={swapTo}
                />
              ) : (
                <span className="text-row text-ink truncate min-w-0" title={identity}>
                  {identity}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {master && (
                <Button
                  size="icon"
                  onClick={handleGoToMain}
                  title={t("component.goToMain")}
                >
                  <ExternalLink size={12} />
                </Button>
              )}
              <Button
                size="icon"
                onClick={handleReset}
                disabled={!instanceDirty}
                data-instance-reset="true"
                title={instanceDirty ? t("component.resetOverrides") : t("component.resetNothing")}
              >
                <RotateCcw size={12} />
              </Button>
              <Button
                size="icon"
                onClick={handleDetach}
                data-instance-detach="true"
                title={`${t("component.detachInstance")} (⌥⌘B)`}
              >
                <Unlink size={12} />
              </Button>
            </div>
          </div>

          {}
          {(ownFields.length > 0 || childOverrides > 0) && (
            <div className="flex flex-wrap items-center gap-1" data-instance-override-tags="true">
              {ownFields.map((field) => {
                const label = overrideLabel(field);
                const tip = t("component.resetProperty", { name: label });
                return (
                  <TokenTag
                    key={field}
                    name={label}
                    title={tip}
                    detachTitle={tip}
                    onDetach={() => handleResetField(field)}
                    tagProps={{ "data-instance-own-field": field }}
                  />
                );
              })}
              {childOverrides > 0 && (
                <span className={`${SUB_LABEL_CLASS} truncate`} data-instance-child-override-count={childOverrides}>
                  {t("component.childOverrideCount", { count: childOverrides })}
                </span>
              )}
            </div>
          )}

          {}
          <InstanceVariantSection
            variantRows={(set?.properties ?? []).map((p) => ({
              property: p.property,
              value: currentVariant[p.property] ?? p.values[0] ?? "",
              options: variantOptionsFor(set!, p.property, currentVariant),
              holes: variantHoles(set!, p.property, currentVariant)
            }))}
            onSetVariant={setVariant}
          />
        </div>
      </Section>
    );
  }

  if (!createButton) return null;
  return (
    <Section id="component" title={componentSectionHeader} className="">
      {createButton}
    </Section>
  );
}

