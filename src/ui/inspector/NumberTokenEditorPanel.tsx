import { X } from "lucide-react";

import type { DocumentMode, NumberToken, NumberTokenCategory, NumberTokenValue, TokenAliasRef } from "../../core/dsl/types";
import { isTokenAliasRef, rawTokenSlot, type TokenLookup } from "../../core/dsl/token-value";
import { DEFAULT_NUMBER_MODES, getNumberTokenModeValue } from "../../core/interactions/mode-ops";
import { t } from "../../i18n";
import { useDraftHistory } from "../hooks/useDraftHistory";
import { ScrubInput } from "../ScrubInput";
import { formatFieldNumber } from "../field-number";
import { Select } from "../Select";
import { SUB_LABEL_CLASS } from "../label-tier";
import { ROW_CLASS } from "../row-style";
import { NUMBER_TOKEN_CATEGORIES } from "../tokens/CategoryIcon";
import { TokenEditorDialog, type TokenEditorRow } from "./TokenEditorDialog";

export interface NumberTokenEditorDraft {
  name: string;
  value: NumberTokenValue;
  modes?: Record<string, NumberTokenValue | undefined>;
  darkValue?: NumberTokenValue;
  category: NumberTokenCategory;
  description: string;
}

interface NumberTokenEditorPanelProps {
  token: NumberToken | null;
  tokens?: TokenLookup;
  modes?: DocumentMode[];
  anchorRef: { current: HTMLElement | null };
  initialValue?: number;
  initialName?: string;
  initialCategory?: NumberTokenCategory;
  onSave: (draft: NumberTokenEditorDraft) => void;
  onClose: () => void;
}

export function NumberTokenEditorPanel({
  token,
  tokens,
  modes = DEFAULT_NUMBER_MODES,
  anchorRef,
  initialValue = 0,
  initialName,
  initialCategory = "spacing",
  onSave,
  onClose
}: NumberTokenEditorPanelProps) {
  const effectiveModes = modes.length > 0 ? modes : DEFAULT_NUMBER_MODES;
  const baseMode = effectiveModes[0];
  const otherModes = effectiveModes.slice(1);

  const {
    value: draft,
    set: setDraft,
    startGesture,
    endGesture,
    undoHost
  } = useDraftHistory(() => {
    const initialModeValues: Record<string, number | undefined> = {};
    const initialAliases: Record<string, TokenAliasRef> = {};
    if (token) {
      const rawBase = rawTokenSlot(token, baseMode.id, baseMode.id);
      if (isTokenAliasRef(rawBase)) initialAliases[baseMode.id] = rawBase;
    }
    for (const m of otherModes) {
      if (token?.modes?.[m.id] !== undefined) {
        initialModeValues[m.id] = getNumberTokenModeValue(token, m.id, tokens);
        if (isTokenAliasRef(token.modes[m.id])) initialAliases[m.id] = token.modes[m.id] as TokenAliasRef;
      }
    }
    return {
      name: token?.name ?? initialName ?? "",
      description: token?.description ?? "",
      value: token ? getNumberTokenModeValue(token, baseMode.id, tokens) : initialValue,
      modeValues: initialModeValues,
      preservedAliases: initialAliases,
      category: token?.category ?? initialCategory
    };
  });

  const { name, description, value, modeValues, preservedAliases, category } = draft;

  const withoutAlias = (aliases: Record<string, TokenAliasRef>, modeId: string) => {
    if (!(modeId in aliases)) return aliases;
    const next = { ...aliases };
    delete next[modeId];
    return next;
  };
  const setName = (next: string) => setDraft((d) => ({ ...d, name: next }), true);
  const setDescription = (next: string) => setDraft((d) => ({ ...d, description: next }), true);
  const setCategory = (next: NumberTokenCategory) => setDraft((d) => ({ ...d, category: next }), true);
  const setValue = (next: number, discrete = true) =>
    setDraft(
      (d) => ({
        ...d,
        value: next,
        preservedAliases: withoutAlias(d.preservedAliases, baseMode.id)
      }),
      discrete
    );
  const setModeValue = (modeId: string, next: number | undefined, discrete = true) =>
    setDraft((d) => {
      const copy = { ...d.modeValues };
      if (next === undefined) delete copy[modeId];
      else copy[modeId] = next;
      return {
        ...d,
        modeValues: copy,
        preservedAliases: withoutAlias(d.preservedAliases, modeId)
      };
    }, discrete);

  const rows: TokenEditorRow[] = [
    {
      key: baseMode.id,
      label: baseMode.name,
      control: (
        <div className="flex-1 min-w-0">
          <ScrubInput
            label=""
            value={value}
            onDragStart={startGesture}
            onDragEnd={endGesture}
            onChange={setValue}
            className="w-full"
          />
        </div>
      )
    },
    ...otherModes.map((m) => {
      const mVal = modeValues[m.id];
      return {
        key: m.id,
        label: m.name,
        control: (
          <div className="flex-1 min-w-0">
            <ScrubInput
              label=""
              value={mVal}
              placeholder={formatFieldNumber(value)}
              onDragStart={startGesture}
              onDragEnd={endGesture}
              onChange={(v, discrete) => setModeValue(m.id, v, discrete)}
              trailing={
                mVal !== undefined ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setModeValue(m.id, undefined, true);
                    }}
                    title={t("tokens.resetToInherited")}
                    className="flex-none p-1 rounded-swatch text-ink-dim hover:text-ink hover:bg-raised transition-[opacity,background-color,color] duration-micro ease-snap mr-1 cursor-pointer"
                  >
                    <X size={10} />
                  </button>
                ) : null
              }
              className="w-full"
            />
          </div>
        )
      };
    })
  ];

  return (
    <TokenEditorDialog
      ariaLabel={token ? t("tokens.editNumberToken") : t("tokens.newNumberToken")}
      panelAttr={{ "data-number-token-editor": "1", "data-number-token-editor-panel": "1" }}
      fieldScope="number-token-editor"
      anchorRef={anchorRef}
      deps={[token?.id ?? "new"]}
      fallbackHeight={260}
      undoHost={undoHost}
      hostSelector="[data-number-token-picker], [data-host-popover], [data-style-picker-popover]"
      leadingRows={
        <div className={ROW_CLASS}>
          <span className={`${SUB_LABEL_CLASS} w-16 shrink-0`}>{t("tokens.category")}</span>
          <Select
            value={category}
            onChange={(c) => setCategory(c as NumberTokenCategory)}
            className="flex-1 min-w-0"
            data-token-category="1"
          >
            {NUMBER_TOKEN_CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {t(`tokens.categories.${cat}`)}
              </option>
            ))}
          </Select>
        </div>
      }
      name={{
        value: name,
        placeholder: t("tokens.numberNamePlaceholder"),
        onInput: setName
      }}
      description={{
        value: description,
        placeholder: t("tokens.descriptionPlaceholder"),
        onInput: setDescription
      }}
      rows={rows}
      submitLabel={token ? t("tokens.save") : t("tokens.create")}
      canSubmit={!!name.trim()}
      onSubmit={() => {
        const nextModes: Record<string, NumberTokenValue | undefined> = {};
        for (const m of otherModes) {
          if (preservedAliases[m.id]) nextModes[m.id] = preservedAliases[m.id];
          else if (modeValues[m.id] !== undefined) nextModes[m.id] = modeValues[m.id];
        }
        onSave({
          name: name.trim(),
          value: preservedAliases[baseMode.id] ?? value,
          modes: nextModes,
          darkValue: nextModes["dark"],
          category,
          description: description.trim()
        });
      }}
      onClose={onClose}
    />
  );
}
