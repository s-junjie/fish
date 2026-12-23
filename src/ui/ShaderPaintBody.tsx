import { useRef, useState } from "preact/hooks";
import { Code2, Dices, Pause, Play, Sparkles } from "lucide-react";
import type {
  DesignDocument,
  Paint,
  ShaderDef,
  ShaderInput,
  ShaderPaint,
  ShaderParamValue
} from "../core/dsl/types";
import { SHADER_PRESETS, getShaderDef, isBuiltinShaderId } from "../core/shader/presets";
import { resolveShaderParams } from "../core/shader/params";
import { shaderFallbackColor } from "../core/shader/fallback";
import {
  isShaderPreviewPlaying,
  renderShaderThumbnail,
  setShaderPreviewPlaying,
  subscribeShaderPreview
} from "../core/engine/canvas2d-shader";
import { getShaderCompileError, isShaderWebGlAvailable } from "../core/engine/canvas2d-shader-gl";
import { t } from "../i18n";
import { Button } from "./Button";
import { ColorField } from "./ColorField";
import { ScrubInput } from "./ScrubInput";
import { SegmentedControl } from "./SegmentedControl";
import { Select } from "./Select";
import { SUB_LABEL_CLASS } from "./label-tier";
import { useRefEffect } from "./hooks/lifecycle";
import { openAgentPanel } from "./plugins/plugin-runtime";

function renderInputControl(
  input: ShaderInput,
  value: ShaderParamValue,
  onSetParam: (key: string, next: ShaderParamValue, discrete?: boolean) => void,
  onGestureStart?: () => void,
  onGestureEnd?: () => void
) {
  const label = input.label || input.name;
  if (input.kind === "color") {
    const color = typeof value === "string" ? value : input.default;
    return (
      <div key={input.name} className="shrink-0 space-y-1">
        <span className={SUB_LABEL_CLASS}>{label}</span>
        <ColorField
          panelTitle={label}
          value={color}
          onChange={(next, discrete) => onSetParam(input.name, next, discrete)}
          onGestureStart={onGestureStart}
          onGestureEnd={onGestureEnd}
        />
      </div>
    );
  }
  if (input.kind === "number") {
    const num = typeof value === "number" ? value : input.default;
    return (
      <ScrubInput
        key={input.name}
        label={label}
        title={label}
        value={num}
        min={input.min}
        max={input.max}
        step={input.step ?? 0.05}
        onDragStart={onGestureStart}
        onDragEnd={onGestureEnd}
        onChange={(next, discrete) => onSetParam(input.name, next, discrete)}
      />
    );
  }
  if (input.kind === "point") {
    const pt = Array.isArray(value) && value.length === 2 ? value : input.default;
    return (
      <div key={input.name} className="grid grid-cols-2 gap-1 shrink-0">
        <ScrubInput
          label={`${label} X`}
          title={`${label} X`}
          value={pt[0]}
          min={0}
          max={1}
          step={0.01}
          onDragStart={onGestureStart}
          onDragEnd={onGestureEnd}
          onChange={(x, discrete) => onSetParam(input.name, [x, pt[1]], discrete)}
        />
        <ScrubInput
          label={`${label} Y`}
          title={`${label} Y`}
          value={pt[1]}
          min={0}
          max={1}
          step={0.01}
          onDragStart={onGestureStart}
          onDragEnd={onGestureEnd}
          onChange={(y, discrete) => onSetParam(input.name, [pt[0], y], discrete)}
        />
      </div>
    );
  }
  if (input.kind === "choice") {
    const opts = input.options;
    const cur = typeof value === "string" ? value : input.default;
    if (opts.length > 0 && opts.length <= 3) {
      return (
        <div key={input.name} className="shrink-0 space-y-1">
          <span className={SUB_LABEL_CLASS}>{label}</span>
          <SegmentedControl<string>
            className="w-full"
            value={cur}
            onChange={(next) => onSetParam(input.name, next, true)}
            items={opts.map((opt) => ({ value: opt, label: opt, grow: true }))}
          />
        </div>
      );
    }
    return (
      <div key={input.name} className="shrink-0 space-y-1">
        <span className={SUB_LABEL_CLASS}>{label}</span>
        <Select
          className="w-full"
          value={cur}
          onChange={(next) => onSetParam(input.name, next, true)}
          title={label}
        >
          {opts.map((opt) => (
            <option key={opt} value={opt}>
              {opt}
            </option>
          ))}
        </Select>
      </div>
    );
  }
  return null;
}

export function ShaderPaintBody({
  paint,
  doc,
  targetElement,
  onChange,
  onUpdateShaders,
  onGestureStart,
  onGestureEnd
}: {
  paint: ShaderPaint;
  doc?: DesignDocument;
  targetElement?: { id: string; name?: string } | null;
  onChange: (paint: Paint, discrete?: boolean) => void;
  onUpdateShaders?: (nextShaders: ShaderDef[], nextPaint?: ShaderPaint) => void;
  onGestureStart?: () => void;
  onGestureEnd?: () => void;
}) {
  const [playing, setPlaying] = useState(() => isShaderPreviewPlaying());
  const [codeOpen, setCodeOpen] = useState(false);
  const [draftKey, setDraftKey] = useState<string | null>(null);
  const [draftSource, setDraftSource] = useState("");
  const composingRef = useRef(false);

  const hostRef = useRefEffect<HTMLDivElement>(() =>
    subscribeShaderPreview(() => setPlaying(isShaderPreviewPlaying()))
  );

  const docShaders = doc?.shaders;
  const activeDef = getShaderDef(paint.shader, docShaders);
  const resolved = activeDef ? resolveShaderParams(activeDef, paint.params) : {};
  const webglOk = isShaderWebGlAvailable();
  const compileError = activeDef ? getShaderCompileError(activeDef) : null;
  const isCustom = !isBuiltinShaderId(paint.shader);
  const customShaders = (docShaders ?? []).filter((s) => !isBuiltinShaderId(s.id));

  const set = (patch: Partial<ShaderPaint>, discrete = false) =>
    onChange({ ...paint, ...patch } as Paint, discrete);

  const setParam = (key: string, next: ShaderParamValue, discrete = false) => {
    set({ params: { ...(paint.params ?? {}), [key]: next } }, discrete);
  };

  const selectShader = (id: string) => {
    if (id === paint.shader) return;
    setDraftKey(null);
    onChange(
      {
        type: "shader",
        shader: id,
        ...(paint.seed !== undefined ? { seed: paint.seed } : {}),
        ...(paint.time !== undefined ? { time: paint.time } : {}),
        ...(paint.speed !== undefined ? { speed: paint.speed } : {}),
        ...(paint.opacity !== undefined ? { opacity: paint.opacity } : {}),
        ...(paint.blendMode !== undefined ? { blendMode: paint.blendMode } : {}),
        ...(paint.enabled !== undefined ? { enabled: paint.enabled } : {})
      },
      true
    );
  };

  const togglePreview = () => {
    if (playing && (paint.speed ?? 0) > 0) {
      setShaderPreviewPlaying(false);
      return;
    }
    if ((paint.speed ?? 0) <= 0) {
      set({ speed: 1 }, true);
    }
    setShaderPreviewPlaying(true);
  };

  const swatchStyle = (id: string): { background: string } => {
    const sample: ShaderPaint =
      id === paint.shader
        ? paint
        : { type: "shader", shader: id, ...(paint.seed !== undefined ? { seed: paint.seed } : {}) };
    const thumb = renderShaderThumbnail(sample, docShaders);
    if (thumb) return { background: `url("${thumb}") center / cover no-repeat` };
    return { background: shaderFallbackColor(sample, docShaders) };
  };

  const currentSource =
    draftKey === paint.shader ? draftSource : (activeDef?.source ?? "");

  const handleOpenCode = () => {
    if (!codeOpen && activeDef) {
      setDraftKey(paint.shader);
      setDraftSource(activeDef.source);
    }
    setCodeOpen((v) => !v);
  };

  const handleApplyCode = () => {
    if (!onUpdateShaders || !activeDef) return;
    const trimmed = currentSource.trim();
    if (!trimmed) return;
    const existing = docShaders ? [...docShaders] : [];
    if (isCustom) {
      const idx = existing.findIndex((s) => s.id === paint.shader);
      const updated: ShaderDef = { ...activeDef, source: trimmed };
      if (idx >= 0) existing[idx] = updated;
      else existing.push(updated);
      onUpdateShaders(existing);
    } else {
      const baseSlug = activeDef.id.replace(/^fish:/, "");
      let customId = `custom-${baseSlug}`;
      let n = 2;
      while (existing.some((s) => s.id === customId)) {
        customId = `custom-${baseSlug}-${n++}`;
      }
      const forked: ShaderDef = {
        id: customId,
        name: `${activeDef.name} (${t("shader.custom")})`,
        kind: "fill",
        lang: "glsl",
        source: trimmed,
        inputs: activeDef.inputs ? [...activeDef.inputs] : undefined
      };
      existing.push(forked);
      setDraftKey(customId);
      setDraftSource(trimmed);
      onUpdateShaders(existing, { ...paint, shader: customId });
    }
  };

  const isPlaying = playing && (paint.speed ?? 0) > 0;

  return (
    <div ref={hostRef} data-shader-tab="1" className="space-y-2">
      {!webglOk && (
        <p data-shader-fallback-notice="1" className="text-meta text-measure-coral leading-snug">
          {t("shader.webglUnavailable")}
        </p>
      )}

      <div className="shrink-0 space-y-1.5">
        <span className={SUB_LABEL_CLASS}>{t("shader.preset")}</span>
        <div data-shader-presets="1" className="grid grid-cols-3 gap-1.5">
          {SHADER_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              data-shader-preset={preset.id}
              title={preset.name}
              aria-label={preset.name}
              onClick={() => selectShader(preset.id)}
              className={`h-9 rounded-ctl overflow-hidden cursor-default bg-inset relative ${
                preset.id === paint.shader
                  ? "ring-2 ring-inset ring-brand"
                  : "ring-1 ring-inset ring-rule-strong"
              }`}
              style={swatchStyle(preset.id)}
            />
          ))}
        </div>
      </div>

      {customShaders.length > 0 && (
        <div className="shrink-0 space-y-1">
          <span className={SUB_LABEL_CLASS}>{t("shader.custom")}</span>
          <Select
            className="w-full"
            value={isCustom ? paint.shader : ""}
            onChange={(id) => {
              if (id) selectShader(id);
            }}
            title={t("shader.custom")}
          >
            {!isCustom && <option value="">—</option>}
            {customShaders.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </div>
      )}

      {activeDef?.inputs && activeDef.inputs.length > 0 && (
        <div className="shrink-0 space-y-1.5 pt-1 border-t border-rule">
          {activeDef.inputs.map((input) =>
            renderInputControl(
              input,
              resolved[input.name] ?? input.default,
              setParam,
              onGestureStart,
              onGestureEnd
            )
          )}
        </div>
      )}

      <div className="shrink-0 space-y-1 pt-1 border-t border-rule">
        <div className="flex items-center gap-1">
          <div data-shader-seed="1" className="flex-1 min-w-0">
            <ScrubInput
              label={t("shader.seed")}
              title={t("shader.seed")}
              value={paint.seed ?? 0}
              min={0}
              step={1}
              onDragStart={onGestureStart}
              onDragEnd={onGestureEnd}
              onChange={(seed, discrete) => set({ seed: Math.max(0, Math.round(seed)) }, discrete)}
            />
          </div>
          <button
            type="button"
            data-shader-seed-random="1"
            className="shrink-0 h-[25px] w-[25px] flex items-center justify-center rounded-swatch bg-field ring-1 ring-inset ring-rule text-ink-dim"
            title={t("shader.rerollSeed")}
            aria-label={t("shader.rerollSeed")}
            onClick={() => set({ seed: Math.floor(Math.random() * 10000) + 1 }, true)}
          >
            <Dices size={13} strokeWidth={1.75} />
          </button>
        </div>

        <div className="flex items-center gap-1">
          <div data-shader-time="1" className="flex-1 min-w-0">
            <ScrubInput
              label={t("shader.time")}
              title={t("shader.time")}
              value={paint.time ?? 0}
              min={0}
              step={0.1}
              onDragStart={onGestureStart}
              onDragEnd={onGestureEnd}
              onChange={(time, discrete) => set({ time }, discrete)}
            />
          </div>
          <div data-shader-speed="1" className="flex-1 min-w-0">
            <ScrubInput
              label={t("shader.speed")}
              title={t("shader.speed")}
              value={paint.speed ?? 0}
              min={0}
              max={10}
              step={0.1}
              onDragStart={onGestureStart}
              onDragEnd={onGestureEnd}
              onChange={(speed, discrete) =>
                set({ speed: Math.max(0, Math.round(speed * 100) / 100) }, discrete)
              }
            />
          </div>
          <Button
            size="icon"
            variant={isPlaying ? "primary" : "ghost"}
            type="button"
            data-shader-preview-toggle="1"
            data-active={isPlaying ? "1" : "0"}
            aria-pressed={isPlaying}
            title={isPlaying ? t("shader.pause") : t("shader.play")}
            aria-label={isPlaying ? t("shader.pause") : t("shader.play")}
            onClick={togglePreview}
          >
            {isPlaying ? <Pause size={12} /> : <Play size={12} />}
          </Button>
        </div>
      </div>

      {onUpdateShaders && activeDef && (
        <div className="shrink-0 space-y-1.5 pt-1 border-t border-rule">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={handleOpenCode}
              className="flex items-center gap-1.5 text-meta text-ink-dim hover:text-ink transition-colors cursor-default"
            >
              <Code2 size={12} />
              <span>{isCustom ? t("shader.editGlsl") : t("shader.forkCustom")}</span>
            </button>
            <button
              type="button"
              data-shader-ai-edit="1"
              onClick={() => {
                const inputsJson = JSON.stringify(activeDef.inputs ?? []);
                const paramsJson = JSON.stringify(paint.params ?? {});
                const targetRef = targetElement
                  ? `#${targetElement.id}${targetElement.name ? ` ("${targetElement.name}")` : ""}`
                  : "the selected layer";
                const existingCustomIds = customShaders.map((s) => s.id);
                const idPlaceholder = isCustom ? activeDef.id : "custom-<descriptive-slug>";
                const idRule = isCustom
                  ? ""
                  : existingCustomIds.length > 0
                    ? ` Pick a descriptive id not in [${existingCustomIds.join(", ")}] and not starting with "fish:".`
                    : ` Pick a descriptive id (e.g. "custom-liquid-chrome", cannot start with "fish:").`;
                const editHint = `Use edit_canvas with @ops [{"op":"upsert-shader","id":"${idPlaceholder}","name":"...","source":"vec4 shade(vec2 uv) { ... }","inputs":[...]}]; and apply fills: [{"type":"shader","shader":"${idPlaceholder}","params":{...},"speed":${paint.speed ?? 1}}] to ${targetElement ? `#${targetElement.id}` : "the layer"}.${idRule}`;
                const prompt = compileError
                  ? `Fix the GLSL compile error in shader "${activeDef.id}" (${activeDef.name}) on ${targetRef}:\nError: ${compileError}\n${editHint}\n\nCurrent GLSL:\n\`\`\`glsl\n${currentSource}\n\`\`\``
                  : `Edit the fill shader "${activeDef.id}" (${activeDef.name}) on ${targetRef} (describe what visual effect you want): \n\n${editHint}\nCurrent inputs: ${inputsJson}\nCurrent params: ${paramsJson}\nCurrent GLSL:\n\`\`\`glsl\n${currentSource}\n\`\`\``;
                openAgentPanel({
                  id: Date.now(),
                  kind: "prompt",
                  prompt,
                  autoSend: false
                });
              }}
              className="flex items-center gap-1 text-meta text-brand-strong hover:opacity-80 transition-opacity cursor-default"
            >
              <Sparkles size={12} />
              <span>{compileError ? t("shader.fixWithAi") : t("shader.editWithAi")}</span>
            </button>
          </div>

          {codeOpen && (
            <div className="space-y-1.5">
              <textarea
                value={currentSource}
                rows={7}
                spellcheck={false}
                onCompositionStart={() => {
                  composingRef.current = true;
                }}
                onCompositionEnd={(e) => {
                  composingRef.current = false;
                  setDraftKey(paint.shader);
                  setDraftSource((e.currentTarget as HTMLTextAreaElement).value);
                }}
                onInput={(e) => {
                  setDraftKey(paint.shader);
                  setDraftSource((e.currentTarget as HTMLTextAreaElement).value);
                }}
                onKeyDown={(e) => {
                  if (e.isComposing || e.keyCode === 229 || composingRef.current) return;
                  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                    e.preventDefault();
                    handleApplyCode();
                  }
                }}
                className="w-full rounded-ctl bg-inset border border-rule p-1.5 font-mono text-meta text-ink focus:outline-none focus:border-brand resize-y"
              />
              {compileError && (
                <p className="text-meta text-measure-coral break-words leading-snug">
                  {compileError}
                </p>
              )}
              <div className="flex justify-end">
                <Button type="button" onClick={handleApplyCode}>
                  {t("shader.applyGlsl")}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
