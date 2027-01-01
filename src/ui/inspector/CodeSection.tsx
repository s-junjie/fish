import { useState } from "preact/hooks";
import { Code2, Layers, Unlink, FileCode2, Sparkles, AlertTriangle } from "lucide-react";
import type { CodeElement, CodePropDef, DesignDocument, DesignElement } from "../../core/dsl/types";
import { codePropTokenRef, findBoundCodeToken, resolveCodePropValue, resolveDocCodeTokens } from "../../core/code/tokens-bridge";
import { codeElementSnapshotSig, getCodeDomSnapshot } from "../../core/code/dom-snapshot-registry";
import {
  countCodeInstances,
  detachCodeElement,
  findCodeModule,
  updateCodeElementProps,
  upsertCodeModule
} from "../../core/interactions/code-loader";
import { codeErrorsSignal } from "../code/code-runtime-store";
import { openCodeAgentPrompt } from "../code/code-ai-prompt";
import { captureCodeElementHtml } from "../code/convert-code-to-editable";
import { rasterizeCodeDomToPoster } from "../hooks/useCodeSnapshotListener";
import { useSignalValue } from "../hooks/useSignalValue";
import { openCodeEditor } from "../workspace-state";
import { runEditorCommand } from "../commands/editor-commands";
import { Section } from "./SectionHeader";
import { NumberTokenPicker } from "./NumberTokenPicker";
import { ensureDocToken } from "./doc-token";
import { SUB_LABEL_CLASS } from "../label-tier";
import { Button } from "../Button";
import { CheckRow } from "../CheckRow";
import { ColorField } from "../ColorField";
import { ScrubInput } from "../ScrubInput";
import { SegmentedControl } from "../SegmentedControl";
import { Select } from "../Select";
import { t } from "../../i18n";

interface CodeSectionProps {
  primarySelected: DesignElement;
  doc: DesignDocument;
  docRef?: { current: DesignDocument };
  onMutate: (updater: (el: DesignElement) => DesignElement, commitImmediately?: boolean) => void;
  onCommitSnapshot: (newDoc: DesignDocument) => void;
  onDragStart?: () => void;
  onDragEnd?: () => void;
}

interface NumberPickerState {
  name: string;
  anchor: HTMLElement;
  value: number;
  boundId?: string;
}

function renderPropControl(
  def: CodePropDef,
  rawValue: string | number | boolean | undefined,
  ctx: {
    doc: DesignDocument;
    docRef?: { current: DesignDocument };
    tokens: Record<string, string | number>;
    onChange: (next: string | number | boolean, commit?: boolean) => void;
    onBindToken: (next: string) => void;
    onOpenNumberPicker: (state: NumberPickerState) => void;
    onDragStart?: () => void;
    onDragEnd?: () => void;
  }
) {
  const { doc, docRef, tokens, onChange, onBindToken, onOpenNumberPicker, onDragStart, onDragEnd } = ctx;
  const label = def.label || def.name;
  const val = rawValue !== undefined ? rawValue : def.default;

  if (def.kind === "color") {
    const bound = findBoundCodeToken(doc, val, "color");
    const resolved = bound
      ? bound.value
      : typeof val === "string"
        ? String(resolveCodePropValue(val, tokens))
        : def.default;
    return (
      <div key={def.name} className="space-y-1">
        <span className={SUB_LABEL_CLASS}>{label}</span>
        <ColorField
          panelTitle={label}
          value={resolved}
          tokenId={bound?.token.id}
          doc={doc}
          docRef={docRef}
          onBindToken={(tok) => {
            ensureDocToken(docRef, tok);
            onBindToken(codePropTokenRef(tok.name));
          }}
          onDetachToken={() => onChange(resolved, true)}
          onChange={(next, discrete) => onChange(next, discrete)}
          onGestureStart={onDragStart}
          onGestureEnd={onDragEnd}
        />
      </div>
    );
  }

  if (def.kind === "number") {
    const bound = findBoundCodeToken(doc, val, "number");
    const resolved = bound ? bound.value : typeof val === "number" ? val : def.default;
    return (
      <ScrubInput
        key={def.name}
        label={label}
        title={label}
        value={resolved}
        min={def.min}
        max={def.max}
        step={def.step ?? 1}
        tokenName={bound?.token.name}
        onOpenTokenPicker={(anchor) =>
          onOpenNumberPicker({ name: def.name, anchor, value: resolved, boundId: bound?.token.id })
        }
        onDetachToken={() => onChange(resolved, true)}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onChange={(next, discrete) => onChange(next, discrete)}
      />
    );
  }

  if (def.kind === "boolean") {
    return (
      <CheckRow
        key={def.name}
        testId={`code-prop-${def.name}`}
        checked={typeof val === "boolean" ? val : def.default}
        onChange={(checked) => onChange(checked, true)}
        label={label}
      />
    );
  }

  if (def.kind === "choice") {
    const cur = typeof val === "string" && def.options.includes(val) ? val : def.default;
    if (def.options.length <= 3) {
      return (
        <div key={def.name} className="space-y-1">
          <span className={SUB_LABEL_CLASS}>{label}</span>
          <SegmentedControl
            value={cur}
            onChange={(next) => onChange(next, true)}
            items={def.options.map((o) => ({ value: o, label: o, grow: true }))}
          />
        </div>
      );
    }
    return (
      <div key={def.name} className="space-y-1">
        <span className={SUB_LABEL_CLASS}>{label}</span>
        <Select
          value={cur}
          onChange={(next) => onChange(next, true)}
        >
          {def.options.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </Select>
      </div>
    );
  }

  return (
    <div key={def.name} className="space-y-1">
      <span className={SUB_LABEL_CLASS}>{label}</span>
      {def.multiline ? (
        <textarea
          value={typeof val === "string" ? val : def.default}
          rows={3}
          onInput={(e) => onChange((e.target as HTMLTextAreaElement).value, false)}
          onBlur={(e) => onChange((e.target as HTMLTextAreaElement).value, true)}
          onKeyDown={(e) => {
            if (e.isComposing || (e as unknown as { keyCode: number }).keyCode === 229) return;
          }}
          className="w-full px-[7px] py-1 bg-inset rounded-swatch text-row text-ink placeholder:text-ink-muted focus:outline-none ring-1 ring-inset ring-transparent focus:ring-rule-strong resize-y"
        />
      ) : (
        <input
          type="text"
          value={typeof val === "string" ? val : def.default}
          onInput={(e) => onChange((e.target as HTMLInputElement).value, false)}
          onBlur={(e) => onChange((e.target as HTMLInputElement).value, true)}
          onKeyDown={(e) => {
            if (e.isComposing || (e as unknown as { keyCode: number }).keyCode === 229) return;
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          }}
          className="w-full h-[25px] px-[7px] bg-inset rounded-swatch text-row text-ink placeholder:text-ink-muted focus:outline-none ring-1 ring-inset ring-transparent focus:ring-rule-strong"
        />
      )}
    </div>
  );
}

export function CodeSection({
  primarySelected,
  doc,
  docRef,
  onMutate,
  onCommitSnapshot,
  onDragStart,
  onDragEnd
}: CodeSectionProps) {
  const allErrors = useSignalValue(codeErrorsSignal);
  const [numberPicker, setNumberPicker] = useState<NumberPickerState | null>(null);
  if (primarySelected.type !== "code") return null;

  const el = primarySelected as CodeElement;
  const mod = findCodeModule(doc, el.codeId);
  const instanceCount = mod ? countCodeInstances(doc, mod.id) : 0;
  const errors = mod ? (allErrors[mod.id] ?? []) : [];
  const topError = errors[0];
  const resolvedTokens = resolveDocCodeTokens(doc, { theme: el.themeMode, numberMode: el.numberMode });

  const updateProp = (name: string, value: string | number | boolean, commit = false) => {
    onMutate((prev) => {
      if (prev.type !== "code") return prev;
      return {
        ...prev,
        props: { ...(prev.props ?? {}), [name]: value }
      };
    }, commit);
  };

  const commitTokenProp = (name: string, value: string) => {
    const base = docRef ? docRef.current : doc;
    onCommitSnapshot(updateCodeElementProps(base, el.id, { [name]: value }));
  };

  const toggleAlwaysLive = (checked: boolean) => {
    const apply = () =>
      onMutate((prev) => {
        const next = { ...prev } as CodeElement;
        if (checked) delete next.alwaysLive;
        else next.alwaysLive = false;
        return next;
      }, true);

    if (checked || !mod) {
      apply();
      return;
    }

    const sig = codeElementSnapshotSig(el, mod, doc.activeTheme, doc.activeNumberMode);
    const cached = getCodeDomSnapshot(el.id, sig);
    if (cached) {
      rasterizeCodeDomToPoster(el.id, cached, sig);
      apply();
      return;
    }

    void captureCodeElementHtml(el, doc).then((captured) => {
      if (captured?.html) rasterizeCodeDomToPoster(el.id, captured.html, sig);
      apply();
    });
  };

  const toggleAllowNetwork = (checked: boolean) => {
    if (!mod) return;
    const nextMod = { ...mod };
    if (checked) nextMod.allowNetwork = true;
    else delete nextMod.allowNetwork;
    onCommitSnapshot(upsertCodeModule(doc, nextMod));
  };

  return (
    <Section id="code-component" title={t("code.label")} data-inspector-section="code">
      <div className="flex items-center justify-between gap-2 p-1.5 bg-raised/50 rounded-ctl">
        <div className="flex items-center gap-1.5 text-ink text-meta font-medium min-w-0">
          <FileCode2 size={12} className="text-code-accent shrink-0" />
          <span className="truncate">{mod?.name || el.name || t("code.missingModule")}</span>
        </div>
        {mod && (
          <span className="text-micro font-mono text-ink-dim shrink-0 px-1.5 py-0.5 rounded-swatch bg-inset">
            {mod.lang.toUpperCase()}
          </span>
        )}
      </div>

      {mod && instanceCount > 1 && (
        <div className="flex items-center justify-between px-0.5">
          <span className="text-meta text-ink-muted">{t("code.instanceCount", { n: instanceCount })}</span>
          <Button
            variant="ghost"
            size="text"
            className="gap-1 px-1.5 text-meta"
            onClick={() => {
              const res = detachCodeElement(doc, el.id);
              if (res.codeId) onCommitSnapshot(res.doc);
            }}
          >
            <Unlink size={11} />
            <span>{t("code.detach")}</span>
          </Button>
        </div>
      )}

      {topError && (
        <div className="p-2 rounded-ctl bg-measure-coral/10 text-measure-coral space-y-1.5">
          <div className="flex items-center gap-1.5 text-meta font-medium">
            <AlertTriangle size={12} className="shrink-0" />
            <span>
              {topError.phase === "compile" ? t("code.compileError") : t("code.runtimeError")}
              {topError.line ? ` · L${topError.line}` : ""}
            </span>
          </div>
          <p className="text-code font-mono break-words opacity-90">{topError.message}</p>
          <Button
            variant="ghost"
            size="text"
            className="gap-1 px-1.5"
            onClick={() =>
              openCodeAgentPrompt({ doc, module: mod, elementId: el.id, errors, mode: "fix" })
            }
          >
            <Sparkles size={11} />
            <span>{t("code.fixWithAi")}</span>
          </Button>
        </div>
      )}

      {mod?.props && mod.props.length > 0 && (
        <div className="space-y-2 pt-0.5">
          {mod.props.map((def) =>
            renderPropControl(def, el.props?.[def.name], {
              doc,
              docRef,
              tokens: resolvedTokens.tokens,
              onChange: (val, commit) => updateProp(def.name, val, commit),
              onBindToken: (ref) => commitTokenProp(def.name, ref),
              onOpenNumberPicker: (state) => setNumberPicker(state),
              onDragStart,
              onDragEnd
            })
          )}
        </div>
      )}

      <div className={`space-y-1.5 ${mod?.props && mod.props.length > 0 ? "pt-2 border-t border-rule" : "pt-0.5"}`}>
        <CheckRow
          testId="code-always-live"
          checked={el.alwaysLive !== false}
          onChange={toggleAlwaysLive}
          label={t("code.alwaysLive")}
        />
        {mod && (
          <CheckRow
            testId="code-allow-network"
            checked={mod.allowNetwork === true}
            onChange={toggleAllowNetwork}
            label={t("code.allowNetwork")}
          />
        )}
      </div>

      {mod && (
        <div className="space-y-1.5 pt-1">
          <div className="grid grid-cols-2 gap-1.5">
            <Button
              variant="boxed"
              size="field"
              onClick={() => openCodeEditor(mod.id, el.id)}
            >
              <Code2 size={12} />
              <span>{t("code.editCode")}</span>
            </Button>
            <Button
              variant="boxed"
              size="field"
              onClick={() =>
                openCodeAgentPrompt({
                  doc,
                  module: mod,
                  elementId: el.id,
                  errors,
                  mode: errors.length > 0 ? "fix" : "edit"
                })
              }
            >
              <Sparkles size={12} />
              <span>{errors.length > 0 ? t("code.fixWithAi") : t("code.askAi")}</span>
            </Button>
          </div>
          <Button
            variant="boxed"
            block
            disabled={!mod.source.trim()}
            onClick={() => runEditorCommand("convertCodeToEditable", el.id)}
          >
            <Layers size={12} />
            <span>{t("code.convertToEditable")}</span>
          </Button>
        </div>
      )}

      {numberPicker && (
        <NumberTokenPicker
          doc={doc}
          docRef={docRef}
          anchor={numberPicker.anchor}
          boundTokenId={numberPicker.boundId}
          currentValue={numberPicker.value}
          onSelect={(tok) => {
            ensureDocToken(docRef, tok);
            commitTokenProp(numberPicker.name, codePropTokenRef(tok.name));
            setNumberPicker(null);
          }}
          onDetach={() => {
            updateProp(numberPicker.name, numberPicker.value, true);
            setNumberPicker(null);
          }}
          onCommitSnapshot={onCommitSnapshot}
          onClose={() => setNumberPicker(null)}
        />
      )}
    </Section>
  );
}
