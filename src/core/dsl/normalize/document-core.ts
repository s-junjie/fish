import type { DesignDocument, DesignStyle, FontSpec, AssetRef, Page, CanvasSpec, DesignElement, Stroke, ShaderDef, ShaderInput, CodeModuleDef, CodePropDef } from "../types";
import { SHADER_CHOICE_MAX, SHADER_SOURCE_MAX_BYTES } from "../../shader/presets";
import { CODE_CHOICE_MAX, CODE_SOURCE_MAX_BYTES } from "../../code/types";
import versions from "../versions.json";
import { normalizePageViewport } from "../../geometry/viewport";
import { asNumber, isPlainObject, NormalizeContext, NormalizeResult, NormalizationRepair, type RawComponentBoxes } from "./shared";
import type { AuthoredNormalizeHooks } from "./authored-hooks";
import { normalizePaint, normalizePaintStackEntries } from "./paint";
import { normalizeEffects } from "./effects";
import { textStyleRefusal, toTextStyleDeclaration } from "../text-style-declarations";
import { normalizeTextStyle } from "./text-sizing";
import { normalizeStrokes } from "./stroke";
import { normalizeLayoutGuides } from "./layout-guides";
import { normalizeElement } from "./element";
import { normalizeTokens } from "./tokens";

export function normalizeFontSpecs(raw: unknown): FontSpec[] {
  if (!Array.isArray(raw)) return [];
  const out: FontSpec[] = [];
  for (const item of raw) {
    if (!isPlainObject(item)) continue;
    const family = typeof item.family === "string" ? item.family.trim() : "";
    if (!family) continue;
    out.push({
      family,
      ...(typeof item.src === "string" && item.src ? { src: item.src } : {}),
      ...(typeof item.weight === "number" || item.weight === "normal" || item.weight === "bold"
        ? { weight: item.weight }
        : {}),
      ...(item.style === "normal" || item.style === "italic" ? { style: item.style } : {})
    });
  }
  return out;
}

export function normalizeCodeModules(raw: unknown): CodeModuleDef[] {
  if (!Array.isArray(raw)) return [];
  const out: CodeModuleDef[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!isPlainObject(item)) continue;
    const id = typeof item.id === "string" ? item.id.trim() : "";
    const source = typeof item.source === "string" ? item.source : "";
    if (!id || seen.has(id) || source.length > CODE_SOURCE_MAX_BYTES) continue;
    const lang = item.lang === "tsx" || item.lang === "html" ? item.lang : undefined;
    if (!lang) continue;
    seen.add(id);
    const name = typeof item.name === "string" && item.name.trim() ? item.name.trim() : id;
    const props: CodePropDef[] = [];
    if (Array.isArray(item.props)) {
      for (const prop of item.props) {
        if (!isPlainObject(prop)) continue;
        const pName = typeof prop.name === "string" ? prop.name.trim() : "";
        if (!pName || !/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(pName)) continue;
        const label = typeof prop.label === "string" && prop.label.trim() ? prop.label.trim() : undefined;
        if (prop.kind === "string") {
          const def = typeof prop.default === "string" ? prop.default : "";
          props.push({
            name: pName,
            ...(label ? { label } : {}),
            kind: "string",
            default: def,
            ...(prop.multiline === true ? { multiline: true } : {})
          });
        } else if (prop.kind === "number") {
          const def = asNumber(prop.default);
          if (def === undefined) continue;
          const min = asNumber(prop.min);
          const max = asNumber(prop.max);
          const step = asNumber(prop.step);
          props.push({
            name: pName,
            ...(label ? { label } : {}),
            kind: "number",
            default: def,
            ...(min !== undefined ? { min } : {}),
            ...(max !== undefined ? { max } : {}),
            ...(step !== undefined && step > 0 ? { step } : {})
          });
        } else if (prop.kind === "boolean") {
          if (typeof prop.default !== "boolean") continue;
          props.push({ name: pName, ...(label ? { label } : {}), kind: "boolean", default: prop.default });
        } else if (prop.kind === "color") {
          if (typeof prop.default !== "string" || !prop.default.trim()) continue;
          props.push({ name: pName, ...(label ? { label } : {}), kind: "color", default: prop.default.trim() });
        } else if (prop.kind === "choice") {
          const opts = Array.isArray(prop.options)
            ? prop.options.filter((o): o is string => typeof o === "string" && o.length > 0).slice(0, CODE_CHOICE_MAX)
            : [];
          if (opts.length === 0) continue;
          const def = typeof prop.default === "string" && opts.includes(prop.default) ? prop.default : opts[0];
          props.push({ name: pName, ...(label ? { label } : {}), kind: "choice", options: opts, default: def });
        }
      }
    }
    const mod: CodeModuleDef = {
      id,
      name,
      lang,
      source,
      ...(typeof item.compiledJs === "string" && item.compiledJs ? { compiledJs: item.compiledJs } : {}),
      ...(typeof item.compiledCss === "string" && item.compiledCss ? { compiledCss: item.compiledCss } : {}),
      ...(props.length > 0 ? { props } : {}),
      ...(item.allowNetwork === true ? { allowNetwork: true } : {})
    };
    out.push(mod);
  }
  return out;
}

export function normalizeShaderDefs(raw: unknown): ShaderDef[] {
  if (!Array.isArray(raw)) return [];
  const out: ShaderDef[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!isPlainObject(item)) continue;
    const id = typeof item.id === "string" ? item.id.trim() : "";
    const source = typeof item.source === "string" ? item.source : "";
    if (!id || seen.has(id) || !source || source.length > SHADER_SOURCE_MAX_BYTES) continue;
    seen.add(id);
    const name = typeof item.name === "string" && item.name.trim() ? item.name.trim() : id;
    const inputs: ShaderInput[] = [];
    if (Array.isArray(item.inputs)) {
      for (const inp of item.inputs) {
        if (!isPlainObject(inp)) continue;
        const inName = typeof inp.name === "string" ? inp.name.trim() : "";
        if (!inName || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(inName)) continue;
        const label = typeof inp.label === "string" && inp.label.trim() ? inp.label.trim() : undefined;
        if (inp.kind === "number") {
          const def = asNumber(inp.default);
          if (def === undefined) continue;
          const min = asNumber(inp.min);
          const max = asNumber(inp.max);
          const step = asNumber(inp.step);
          inputs.push({
            name: inName,
            ...(label ? { label } : {}),
            kind: "number",
            default: def,
            ...(min !== undefined ? { min } : {}),
            ...(max !== undefined ? { max } : {}),
            ...(step !== undefined && step > 0 ? { step } : {})
          });
        } else if (inp.kind === "color") {
          if (typeof inp.default !== "string" || !inp.default.trim()) continue;
          inputs.push({ name: inName, ...(label ? { label } : {}), kind: "color", default: inp.default.trim() });
        } else if (inp.kind === "point") {
          if (!Array.isArray(inp.default) || inp.default.length !== 2) continue;
          const x = asNumber(inp.default[0]);
          const y = asNumber(inp.default[1]);
          if (x === undefined || y === undefined) continue;
          inputs.push({ name: inName, ...(label ? { label } : {}), kind: "point", default: [x, y] });
        } else if (inp.kind === "choice") {
          const opts = Array.isArray(inp.options)
            ? inp.options.filter((o): o is string => typeof o === "string" && o.length > 0).slice(0, SHADER_CHOICE_MAX)
            : [];
          if (opts.length === 0) continue;
          const def = typeof inp.default === "string" && opts.includes(inp.default) ? inp.default : opts[0];
          inputs.push({ name: inName, ...(label ? { label } : {}), kind: "choice", options: opts, default: def });
        }
      }
    }
    out.push({
      id,
      name,
      kind: "fill",
      lang: "glsl",
      source,
      ...(inputs.length > 0 ? { inputs } : {})
    });
  }
  return out;
}

const ASSET_REF_KEYS = new Set(["id", "name", "uri", "width", "height", "duration", "credit"]);

function isCanonicalAssetRef(item: Record<string, unknown>): boolean {
  for (const key of Object.keys(item)) {
    if (!ASSET_REF_KEYS.has(key)) return false;
  }
  if (typeof item.id !== "string" || !item.id) return false;
  if (typeof item.name !== "string" || !item.name) return false;
  if (typeof item.uri !== "string") return false;
  for (const key of ["width", "height", "duration"]) {
    const value = item[key];
    if (value !== undefined && !(typeof value === "number" && Number.isFinite(value))) return false;
  }
  return item.credit === undefined || isPlainObject(item.credit);
}

export function normalizeAssetRefs(raw: unknown): AssetRef[] {
  if (!Array.isArray(raw)) return [];
  const out: AssetRef[] = [];
  for (const item of raw) {
    if (!isPlainObject(item)) continue;
    if (isCanonicalAssetRef(item)) {
      out.push(item as unknown as AssetRef);
      continue;
    }
    const uri = typeof item.uri === "string" ? item.uri : typeof item.src === "string" ? item.src : typeof item.file === "string" ? item.file : typeof item.path === "string" ? item.path : "";
    const credit = isPlainObject(item.credit) ? (item.credit as AssetRef["credit"]) : undefined;
    out.push({
      id: (typeof item.id === "string" && item.id) || `asset_${out.length + 1}`,
      name: (typeof item.name === "string" && item.name) || "Untitled asset",
      uri,
      ...(asNumber(item.width) !== undefined ? { width: asNumber(item.width) } : {}),
      ...(asNumber(item.height) !== undefined ? { height: asNumber(item.height) } : {}),
      ...(asNumber(item.duration) !== undefined ? { duration: asNumber(item.duration) } : {}),
      ...(credit ? { credit } : {})
    });
  }
  return out;
}

export function normalizeDocumentModes(raw: unknown): Array<{ id: string; name: string }> {
  if (!Array.isArray(raw)) return [];
  const out: Array<{ id: string; name: string }> = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!isPlainObject(item)) continue;
    const id = typeof item.id === "string" ? item.id.trim() : "";
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const name = typeof item.name === "string" && item.name.trim() ? item.name.trim() : id;
    out.push({ id, name });
  }
  return out;
}

function authoredInk(item: Record<string, unknown>): boolean {
  const style = isPlainObject(item.style) ? (item.style as Record<string, unknown>) : {};
  return ["color", "fill", "textColor"].some(
    (key) => typeof style[key] === "string" && Boolean((style[key] as string).trim())
  ) || ["color", "textColor"].some(
    (key) => typeof item[key] === "string" && Boolean((item[key] as string).trim())
  );
}

export function normalizeStyles(
  raw: unknown,
  repairs?: NormalizationRepair[],
  authoredHooks?: AuthoredNormalizeHooks
): DesignStyle[] {
  if (!Array.isArray(raw)) return [];
  const out: DesignStyle[] = [];
  for (const item of raw) {
    if (!isPlainObject(item)) continue;
    const id = typeof item.id === "string" && item.id.trim() ? item.id.trim() : `style_${Date.now()}_${out.length}`;
    const name = typeof item.name === "string" && item.name.trim() ? item.name.trim() : "Untitled Style";
    const description = typeof item.description === "string" && item.description.trim() ? item.description.trim() : undefined;
    const styleType = item.styleType ?? item.type;
    if (styleType === "paint") {
      const rawPaints = (item as Record<string, unknown>).paints ?? (item as Record<string, unknown>).fills;
      const paints = normalizePaintStackEntries(rawPaints, "/styles", [], authoredHooks);
      out.push({
        id,
        name,
        ...(description ? { description } : {}),
        styleType: "paint",
        paints: paints && paints.length > 0 ? paints : [{ type: "solid", color: "#000000" }]
      });
    } else if (styleType === "text") {
      const path = `/styles[${out.length}]`;
      const normalizedStyle = normalizeTextStyle(item.style, item, path, repairs);
      const { declaration, dropped } = toTextStyleDeclaration(normalizedStyle);
      const normalized = normalizedStyle as unknown as Record<string, unknown>;
      for (const key of dropped) {
        const written = key === "color" ? authoredInk(item) : normalized[key] !== undefined;
        if (!written) continue;
        const value = normalized[key];
        const shown = typeof value === "string" ? value : JSON.stringify(value);
        repairs?.push({
          kind: "text",
          path: `${path}/style/${key}`,
          message: `a text style declares type only: "${key}" (${shown}) dropped — ${textStyleRefusal(key)}`
        });
      }
      if (Array.isArray(item.effects) && item.effects.length > 0) {
        repairs?.push({
          kind: "effect",
          path: `${path}/effects`,
          severity: "info",
          message: `a text style declares type only: "effects" (${item.effects.length}) dropped — ${textStyleRefusal("textShadow")}`
        });
      }
      out.push({
        id,
        name,
        ...(description ? { description } : {}),
        styleType: "text",
        style: declaration
      });
    } else if (styleType === "effect") {
      const effects = normalizeEffects(item.effects, `/styles/${out.length}/effects`, repairs);
      out.push({
        id,
        name,
        ...(description ? { description } : {}),
        styleType: "effect",
        effects
      });
    } else if (styleType === "stroke") {
      const strokes = normalizeStrokes(item as Record<string, unknown>, "/styles");
      const rows: Stroke[] = strokes && strokes.length > 0
        ? strokes
        : [{ color: "#000000", width: 1, align: "inside", enabled: true }];

      out.push({
        id,
        name,
        ...(description ? { description } : {}),
        styleType: "stroke",
        strokes: rows
      });
    } else if (styleType === "layoutGuide" || styleType === "layout-guide") {
      const guides =
        normalizeLayoutGuides({ layoutGuides: (item as Record<string, unknown>).guides ?? (item as Record<string, unknown>).grids }, "/styles", repairs ?? []) ?? [];
      if (guides.length > 0) {
        out.push({
          id,
          name,
          ...(description ? { description } : {}),
          styleType: "layoutGuide",
          guides
        });
      } else {
        repairs?.push({
          kind: "dropped-property",
          path: `/styles[${out.length}]/guides`,
          message: "a layout guide style with no drawable guide was dropped"
        });
      }
    }
  }
  return out;
}

export const KNOWN_TOP_LEVEL_KEYS = new Set([
  "$schema",
  "docId",
  "version",
  "id",
  "name",
  "createdAt",
  "updatedAt",
  "canvas",
  "pages",
  "activePageId",
  "styles",
  "tokens",
  "elements",
  "assets",
  "codeModules",
  "shaders",
  "fonts",
  "metadata",
  "variables",
  "modes",
  "activeTheme",
  "numberModes",
  "activeNumberMode",
  "thumbnailNodeId"
]);

const KNOWN_PAGE_KEYS = new Set([
  "id",
  "name",
  "background",
  "backgroundColor",
  "presentBackground",
  "presentBackdrop",
  "canvas",
  "startFrameId",
  "children",
  "metadata"
]);

function collectRawComponentBoxes(source: Record<string, unknown>): RawComponentBoxes {
  const out = new Map<string, { width?: unknown; height?: unknown }>();
  const visit = (raw: unknown) => {
    if (!isPlainObject(raw)) return;
    const declaredType = typeof raw.type === "string" ? raw.type.toLowerCase() : "";
    if (declaredType === "component" && typeof raw.id === "string" && raw.id && !out.has(raw.id)) {
      out.set(raw.id, { width: raw.width, height: raw.height });
    }
    if (Array.isArray(raw.children)) raw.children.forEach(visit);
  };

  if (Array.isArray(source.pages)) {
    for (const page of source.pages) {
      if (isPlainObject(page) && Array.isArray(page.children)) page.children.forEach(visit);
    }
  }
  return out;
}

export function normalizeDocumentCore(
  source: Record<string, unknown>,
  isObjectInput: boolean,
  repairs: NormalizationRepair[],
  context?: NormalizeContext,
  authoredHooks?: AuthoredNormalizeHooks
): NormalizeResult {
  if (!isObjectInput) {
    repairs.push({ kind: "document", path: "/", severity: "info", message: "document is not an object; built a new one" });
  }

  const rawVersion = typeof source.version === "string" ? source.version.trim() : undefined;
  if (source.version !== undefined && !rawVersion) {
    repairs.push({
      kind: "document",
      path: "/version",
      message: `invalid version "${String(source.version)}" defaulted to "${versions.current}"`
    });
  }

  const rawCanvas = isPlainObject(source.canvas) ? source.canvas : undefined;
  const hasRootW = context?.canvas?.width !== undefined || rawCanvas?.width !== undefined;
  const hasRootH = context?.canvas?.height !== undefined || rawCanvas?.height !== undefined;
  const rootW = context?.canvas?.width ?? asNumber(rawCanvas?.width);
  const rootH = context?.canvas?.height ?? asNumber(rawCanvas?.height);
  const validRootSize =
    rootW !== undefined &&
    Number.isFinite(rootW) &&
    rootW > 0 &&
    rootH !== undefined &&
    Number.isFinite(rootH) &&
    rootH > 0;
  if ((hasRootW || hasRootH) && !validRootSize) {
    repairs.push({
      kind: "canvas",
      path: "/canvas",
      message: "incomplete or non-positive canvas dimensions ignored; using infinite canvas"
    });
  }
  const rootSize = validRootSize ? { width: rootW!, height: rootH! } : undefined;
  const rootBackground =
    normalizePaint(rawCanvas?.background, "/canvas/background", repairs, authoredHooks) ??
    normalizePaint(rawCanvas?.backgroundColor, "/canvas/backgroundColor", repairs, authoredHooks) ?? { type: "solid", color: "#FFFFFF" };
  const rootPresentBackground =
    typeof rawCanvas?.presentBackground === "boolean" ? rawCanvas.presentBackground : undefined;
  const rootPresentBackdrop = normalizePaint(rawCanvas?.presentBackdrop, "/canvas/presentBackdrop", repairs, authoredHooks);

  const rawComponentBoxes = collectRawComponentBoxes(source);

  const seenIds = new Set<string>();
  const pages: Page[] = [];
  if (Array.isArray(source.pages) && source.pages.length > 0) {
    source.pages.forEach((rawPage, pIndex) => {
      if (!isPlainObject(rawPage)) return;
      const pId = typeof rawPage.id === "string" && rawPage.id ? rawPage.id : `page_${pIndex + 1}`;
      const pName = typeof rawPage.name === "string" && rawPage.name ? rawPage.name : `Page ${pIndex + 1}`;
      const rawPageCanvas = isPlainObject(rawPage.canvas) ? rawPage.canvas : undefined;
      const hasPageW = rawPageCanvas?.width !== undefined;
      const hasPageH = rawPageCanvas?.height !== undefined;
      let pageSize: { width: number; height: number } | undefined = rootSize ? { ...rootSize } : undefined;
      if (hasPageW || hasPageH) {
        const parsedPageW = asNumber(rawPageCanvas?.width);
        const parsedPageH = asNumber(rawPageCanvas?.height);
        if (
          hasPageW &&
          hasPageH &&
          parsedPageW !== undefined &&
          Number.isFinite(parsedPageW) &&
          parsedPageW > 0 &&
          parsedPageH !== undefined &&
          Number.isFinite(parsedPageH) &&
          parsedPageH > 0
        ) {
          pageSize = { width: parsedPageW, height: parsedPageH };
        } else {
          repairs.push({
            kind: "canvas",
            path: `/pages/${pIndex}/canvas`,
            message: `incomplete or non-positive page canvas dimensions ignored; falling back to ${pageSize ? "document canvas" : "infinite canvas"}`
          });
        }
      }
      const pageBackground =
        normalizePaint(rawPage.background, `/pages/${pIndex}/background`, repairs, authoredHooks) ??
        normalizePaint(rawPage.backgroundColor, `/pages/${pIndex}/backgroundColor`, repairs, authoredHooks) ??
        normalizePaint(rawPageCanvas?.background, `/pages/${pIndex}/canvas/background`, repairs, authoredHooks) ??
        normalizePaint(rawPageCanvas?.backgroundColor, `/pages/${pIndex}/canvas/backgroundColor`, repairs, authoredHooks) ??
        rootBackground;
      const pagePresentBackground =
        typeof rawPage.presentBackground === "boolean"
          ? rawPage.presentBackground
          : typeof rawPageCanvas?.presentBackground === "boolean"
            ? rawPageCanvas.presentBackground
            : rootPresentBackground === true
              ? true
              : undefined;
      const pagePresentBackdrop =
        normalizePaint(rawPage.presentBackdrop, `/pages/${pIndex}/presentBackdrop`, repairs, authoredHooks) ??
        normalizePaint(rawPageCanvas?.presentBackdrop, `/pages/${pIndex}/canvas/presentBackdrop`, repairs, authoredHooks) ??
        rootPresentBackdrop;
      const rawPageEls = Array.isArray(rawPage.children) ? rawPage.children : [];
      const pElements: DesignElement[] = [];
      rawPageEls.forEach((el, index) => {
        const normalized = normalizeElement(
          el,
          `/pages/${pIndex}/children/${index}`,
          index,
          repairs,
          "el_",
          null,
          context?.preserveUnknown,
          seenIds,
          rawComponentBoxes,
          undefined,
          undefined,
          authoredHooks
        );
        if (normalized) pElements.push(normalized);
      });
      const pMetadata = isPlainObject(rawPage.metadata)
        ? { ...(rawPage.metadata as Record<string, unknown>) }
        : undefined;
      if (pMetadata) {
        const viewport = normalizePageViewport(pMetadata.viewport);
        if (viewport) pMetadata.viewport = viewport;
        else delete pMetadata.viewport;
      }

      for (const key of Object.keys(rawPage)) {
        if (KNOWN_PAGE_KEYS.has(key)) continue;
        repairs.push({
          kind: "dropped-property",
          path: `/pages/${pIndex}/${key}`,
          message: `unknown page property "${key}" is unsupported`
        });
      }
      const startFrameId =
        typeof rawPage.startFrameId === "string" && rawPage.startFrameId.trim()
          ? rawPage.startFrameId.trim()
          : undefined;
      pages.push({
        id: pId,
        name: pName,
        background: pageBackground,
        ...(pagePresentBackground !== undefined ? { presentBackground: pagePresentBackground } : {}),
        ...(pagePresentBackdrop ? { presentBackdrop: pagePresentBackdrop } : {}),
        ...(pageSize ? { canvas: pageSize } : {}),
        ...(startFrameId ? { startFrameId } : {}),
        children: pElements,
        ...(pMetadata ? { metadata: pMetadata } : {})
      });
    });
  }

  if (pages.length === 0) {
    pages.push({
      id: "page_1",
      name: "Page 1",
      background: rootBackground,
      ...(rootPresentBackground !== undefined ? { presentBackground: rootPresentBackground } : {}),
      ...(rootPresentBackdrop ? { presentBackdrop: rootPresentBackdrop } : {}),
      ...(rootSize ? { canvas: { ...rootSize } } : {}),
      children: []
    });
  }

  let activePageId = typeof source.activePageId === "string" ? source.activePageId : pages[0].id;
  if (!pages.some((p) => p.id === activePageId)) {
    activePageId = pages[0].id;
  }

  const metadata: Record<string, unknown> | undefined = isPlainObject(source.metadata)
    ? { ...source.metadata }
    : undefined;

  const now = new Date().toISOString();
  const document: Record<string, unknown> = {
    version: rawVersion || versions.current,
    ...(typeof source.$schema === "string" ? { $schema: source.$schema } : {}),
    ...(typeof source.docId === "string" ? { docId: source.docId } : {}),
    id: (typeof source.id === "string" && source.id) || (typeof source.docId === "string" && source.docId) || `doc_${Date.now()}`,
    name: (typeof source.name === "string" && source.name) || "Untitled",
    createdAt: (typeof source.createdAt === "string" && source.createdAt) || now,
    updatedAt: (typeof source.updatedAt === "string" && source.updatedAt) || now,
    pages,
    activePageId,
    assets: normalizeAssetRefs(source.assets)
  };

  const codeModules = normalizeCodeModules(source.codeModules);
  if (codeModules.length > 0) document.codeModules = codeModules;

  const shaders = normalizeShaderDefs(source.shaders);
  if (shaders.length > 0) document.shaders = shaders;

  const fonts = normalizeFontSpecs(source.fonts);
  if (fonts.length > 0) document.fonts = fonts;

  const styles = normalizeStyles(source.styles, repairs, authoredHooks);
  if (styles.length > 0) document.styles = styles;

  const tokens = normalizeTokens(source.tokens, repairs);
  if (tokens.length > 0) document.tokens = tokens;

  const modes = normalizeDocumentModes(source.modes);
  if (modes.length > 0) document.modes = modes;
  if (typeof source.activeTheme === "string" && source.activeTheme) {
    document.activeTheme = source.activeTheme;
  }

  const numberModes = normalizeDocumentModes(source.numberModes);
  if (numberModes.length > 0) {
    document.numberModes = numberModes;
    if (typeof source.activeNumberMode === "string" && source.activeNumberMode) {
      document.activeNumberMode = source.activeNumberMode;
    }
  }

  if (typeof source.thumbnailNodeId === "string" && source.thumbnailNodeId) {
    document.thumbnailNodeId = source.thumbnailNodeId;
  }

  if (metadata) document.metadata = metadata;

  if (isPlainObject(source.variables) && Object.keys(source.variables).length > 0) {
    document.variables = source.variables;
  }

  if (context?.preserveUnknown) {
    for (const key of Object.keys(source)) {
      if (!KNOWN_TOP_LEVEL_KEYS.has(key) && document[key] === undefined) {
        document[key] = source[key];
      }
    }
  } else {
    for (const key of Object.keys(source)) {
      if (!KNOWN_TOP_LEVEL_KEYS.has(key)) {
        repairs.push({
          kind: "dropped-property",
          path: `/${key}`,
          message: `unknown top-level property "${key}" is unsupported`
        });
      }
    }
  }

  return { document: document as unknown as DesignDocument, repairs };
}
