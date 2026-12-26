import { parseCssColor } from "../../../_host";
import { AGENT_AUTHORED_HOOKS } from "../authored-hooks";
import { parseFlatDsl } from "./parser";
import { buildPropsFromDeclarations, extractFishDslFences, extractStyleBindingOps } from "./values";
import { flushNodeSegment, positionToOpValue } from "./compile-nodes";
import type {
  CompileFlatDslResult,
  CompiledBlock,
  DeclaredParentMap,
  DslDeclaration,
  DslDiagnostic,
  NodeBlock
} from "./types";

export { extractFishDslFences };

const STATE_STYLE_ALLOWED_KEYS = new Set([
  "fills",
  "background",
  "background-color",
  "backgroundcolor",
  "fill",
  "fillenabled",
  "fill-enabled",
  "strokes",
  "stroke",
  "stroke-width",
  "strokewidth",
  "border",
  "border-color",
  "bordercolor",
  "border-width",
  "borderwidth",
  "border-style",
  "borderstyle",
  "border-top",
  "border-right",
  "border-bottom",
  "border-left",
  "effects",
  "filter",
  "box-shadow",
  "boxshadow",
  "text-shadow",
  "textshadow",
  "backdrop-filter",
  "backdropfilter",
  "tear",
  "opacity",
  "mix-blend-mode",
  "blendmode",
  "border-radius",
  "borderradius",
  "border-radius-y",
  "borderradiusy",
  "border-top-left-radius",
  "border-top-right-radius",
  "border-bottom-right-radius",
  "border-bottom-left-radius",
  "cornersmoothing",
  "corner-smoothing",
  "rotate",
  "rotation",
  "rotatex",
  "rotatey",
  "skewx",
  "skewy",
  "skew-x",
  "skew-y",
  "offsetx",
  "offsety",
  "scale",
  "scalex",
  "scaley",
  "flipx",
  "flipy",
  "transform",
  "perspective",
  "sweep",
  "startangle",
  "start-angle",
  "innerradius",
  "inner-radius",
  "gap",
  "sides",
  "points",
  "color",
  "style",
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "line-height",
  "letter-spacing",
  "text-decoration",
  "text-transform",
  "fillstyleid",
  "strokestyleid",
  "textstyleid",
  "effectstyleid"
]);

function compileVariantBody(
  declarations: DslDeclaration[],
  diagnostics: DslDiagnostic[],
  blockId: string,
  line: number
): { props: Record<string, unknown>; childOverrides: Array<{ target: string; props: Record<string, unknown> }> } {
  const ownDecls = declarations.filter((d) => !d.overrideTarget);
  const overrideDecls = declarations.filter((d) => Boolean(d.overrideTarget));
  const builtOwn = ownDecls.length > 0 ? buildPropsFromDeclarations(ownDecls, diagnostics, blockId) : { props: {}, childrenIds: [], parentId: undefined, index: undefined };
  if (builtOwn.childrenIds.length > 0 || builtOwn.parentId || builtOwn.index !== undefined) {
    const badKey = builtOwn.childrenIds.length > 0 ? '"children"' : builtOwn.parentId ? '"parent"' : '"index"';
    diagnostics.push({
      line,
      blockId,
      severity: "error",
      message: `${badKey} cannot be changed inside a variant block`,
      hint: "Variant blocks only patch container props or child overrides"
    });
  }
  const byTarget = new Map<string, DslDeclaration[]>();
  for (const decl of overrideDecls) {
    const target = decl.overrideTarget!
      .split("/")
      .map((s) => s.trim())
      .filter(Boolean)
      .join("/");
    if (!target) continue;
    const list = byTarget.get(target) ?? [];
    list.push(decl);
    byTarget.set(target, list);
  }
  const childOverrides: Array<{ target: string; props: Record<string, unknown> }> = [];
  for (const [target, decls] of byTarget.entries()) {
    const builtOv = buildPropsFromDeclarations(decls, diagnostics, blockId);
    if (builtOv.childrenIds.length > 0 || builtOv.parentId || builtOv.index !== undefined) {
      const badKey = builtOv.childrenIds.length > 0 ? '"children"' : builtOv.parentId ? '"parent"' : '"index"';
      diagnostics.push({
        line: decls[0]?.line ?? line,
        blockId,
        severity: "error",
        message: `${badKey} cannot be changed inside a variant override block`,
        hint: "Variant overrides only patch visual/text properties on cloned children"
      });
    }
    if (Object.keys(builtOv.props).length > 0) {
      childOverrides.push({ target, props: builtOv.props });
    }
  }
  return { props: builtOwn.props, childOverrides };
}

export function compileFlatDsl(
  source: string,
  opts?: { initialPage?: string; declaredParents?: DeclaredParentMap }
): CompileFlatDslResult {
  const doc = parseFlatDsl(source, opts?.initialPage);
  const diagnostics: DslDiagnostic[] = [...doc.diagnostics];
  const blocks: CompiledBlock[] = [];
  let pageScope: string | undefined = opts?.initialPage;
  const pendingNodes: NodeBlock[] = [];
  const seenTokenTypes = new Map<string, "color" | "number">();
  const declaredParentsByPage: DeclaredParentMap = new Map();
  if (opts?.declaredParents) {
    for (const [pageKey, childMap] of opts.declaredParents.entries()) {
      declaredParentsByPage.set(pageKey, new Map(childMap));
    }
  }

  for (const stmt of doc.statements) {
    if (stmt.kind === "node") {
      pendingNodes.push(stmt);
      continue;
    }
    flushNodeSegment(pendingNodes, diagnostics, blocks, declaredParentsByPage);

    if (stmt.kind === "page") {
      pageScope = stmt.page;
      continue;
    }
    if (stmt.kind === "add-page") {
      blocks.push({
        blockId: stmt.id ? `page:${stmt.id}` : `page:${stmt.name}`,
        kind: "add-page",
        line: stmt.line,
        ops: [{ op: "add-page", ...(stmt.id ? { id: stmt.id } : {}), ...(stmt.name ? { name: stmt.name } : {}) }],
        createsIds: [],
        dependsOnIds: []
      });
      pageScope = stmt.name || stmt.id;
      continue;
    }
    if (stmt.kind === "remove-page") {
      blocks.push({
        blockId: stmt.id ? `page:${stmt.id}` : `page:${stmt.page}`,
        kind: "remove-page",
        line: stmt.line,
        ops: [
          {
            op: "remove-page",
            ...(stmt.id ? { id: stmt.id } : {}),
            ...(stmt.page ? { name: stmt.page } : {}),
            ...(stmt.force ? { force: true } : {})
          }
        ],
        createsIds: [],
        dependsOnIds: []
      });
      if (pageScope && (pageScope === stmt.id || pageScope === stmt.page)) {
        pageScope = undefined;
      }
      continue;
    }
    if (stmt.kind === "update-page") {
      const diagStart = diagnostics.length;
      const { props, index } = buildPropsFromDeclarations(stmt.declarations, diagnostics, stmt.id ?? stmt.page ?? "page");
      if (!diagnostics.slice(diagStart).some((d) => d.severity === "error")) {
        blocks.push({
          blockId: stmt.id ? `page:${stmt.id}` : `page:${stmt.page ?? "active"}`,
          kind: "update-page",
          line: stmt.line,
          ops: [
            {
              op: "update-page",
              ...(stmt.id ? { id: stmt.id } : {}),
              ...(stmt.page ? { page: stmt.page } : {}),
              ...props,
              ...(index !== undefined ? { index } : {})
            }
          ],
          createsIds: [],
          dependsOnIds: []
        });
      }
      continue;
    }
    if (stmt.kind === "switch-mode") {
      blocks.push({
        blockId: stmt.targetId ? `${stmt.targetId}:${stmt.axis}` : `mode:${stmt.axis}:${stmt.mode}`,
        kind: "switch-mode",
        ...(stmt.page ? { page: stmt.page } : {}),
        line: stmt.line,
        ops: [
          {
            op: "switch-mode",
            axis: stmt.axis,
            mode: stmt.mode,
            ...(stmt.targetId ? { targetId: stmt.targetId } : {})
          }
        ],
        createsIds: [],
        dependsOnIds: stmt.targetId ? [stmt.targetId] : []
      });
      continue;
    }
    if (stmt.kind === "tokens") {
      const ops: Array<Record<string, unknown>> = [];
      const axis = stmt.axis === "mode" ? "theme" : stmt.axis;
      const blockId = stmt.mode ? `:root[${axis ?? "theme"}="${stmt.mode}"]` : ":root";
      for (const decl of stmt.declarations) {
        const name = decl.name.startsWith("--") ? decl.name.slice(2) : decl.name;
        const pxMatch = /^(-?\d+(?:\.\d+)?)px$/i.exec(decl.value);
        const isNum = /^-?\d+(?:\.\d+)?$/.test(decl.value) || Boolean(pxMatch);
        if (!isNum && decl.value.trim().toLowerCase() !== "transparent" && !parseCssColor(decl.value)) {
          const isFontHint = /,|\b(?:sans-serif|serif|monospace|inter|helvetica|arial|system-ui)\b/i.test(decl.value);
          diagnostics.push({
            line: decl.line,
            blockId,
            severity: "error",
            message: `token "--${name}" value "${decl.value}" is neither a colour nor a number${isFontHint ? " (font-family stacks cannot be tokens — set font-family on text nodes or use a text style)" : ""}`,
            hint: isFontHint
              ? 'Set font-family directly on text nodes or create a text style via @style text "name" { ... }'
              : 'Tokens only store colours (#hex, rgb/rgba/hsl, named colour) or numbers (12px, 8)'
          });
          continue;
        }
        const tokenType: "color" | "number" = isNum ? "number" : "color";
        if ((axis === "number-mode" || axis === "density") && tokenType !== "number") {
          diagnostics.push({
            line: decl.line,
            blockId,
            severity: "error",
            message: `token "--${name}" in :root[${axis}="${stmt.mode}"] must be a number token (got "${decl.value}")`,
            hint: `Use :root[theme="..."] for color tokens`
          });
          continue;
        }
        if (axis === "theme" && tokenType !== "color") {
          diagnostics.push({
            line: decl.line,
            blockId,
            severity: "error",
            message: `token "--${name}" in :root[theme="${stmt.mode}"] must be a color token (got "${decl.value}")`,
            hint: `Use :root[number-mode="..."] or :root[density="..."] for number tokens`
          });
          continue;
        }
        const prevType = seenTokenTypes.get(name.toLowerCase());
        if (prevType && prevType !== tokenType) {
          diagnostics.push({
            line: decl.line,
            blockId,
            severity: "error",
            message: `token "--${name}" was declared as ${prevType} and cannot be overridden as ${tokenType}`,
            hint: `Keep color tokens and number tokens on separate token names and axes`
          });
          continue;
        }
        seenTokenTypes.set(name.toLowerCase(), tokenType);
        ops.push({
          op: "create-token",
          name,
          type: tokenType,
          value: isNum ? Number(pxMatch ? pxMatch[1] : decl.value) : decl.value,
          ...(stmt.mode ? { mode: stmt.mode } : {}),
          ...(axis ? { axis } : {})
        });
      }
      if (ops.length > 0) {
        blocks.push({
          blockId,
          kind: "tokens",
          line: stmt.line,
          ops,
          createsIds: [],
          dependsOnIds: []
        });
      }
      continue;
    }
    if (stmt.kind === "patch") {
      if (stmt.pseudoState) {
        const diagStart = diagnostics.length;
        const { props, childrenIds, parentId, index } = buildPropsFromDeclarations(stmt.declarations, diagnostics, stmt.ids[0]);
        const pseudoLabel = stmt.pseudoState === "hover" ? ":hover" : ":active";
        if (parentId || childrenIds.length > 0 || index !== undefined) {
          const badKey = childrenIds.length > 0 ? '"children"' : parentId ? '"parent"' : '"index"';
          diagnostics.push({
            line: stmt.line,
            blockId: stmt.ids[0],
            severity: "error",
            message: `${badKey} is not allowed inside a ${pseudoLabel} block`,
            hint: `Only visual state properties (background, color, border, box-shadow, opacity, transform, border-radius, etc.) are allowed in ${pseudoLabel} blocks`
          });
        }
        const stateProps: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(props)) {
          if (!STATE_STYLE_ALLOWED_KEYS.has(k.toLowerCase())) {
            diagnostics.push({
              line: stmt.line,
              blockId: stmt.ids[0],
              severity: "error",
              message: `property "${k}" is not supported inside a ${pseudoLabel} block`,
              hint: `Only visual state properties (background, color, border, box-shadow, backdrop-filter, opacity, transform, border-radius, etc.) are allowed in ${pseudoLabel} blocks`
            });
            continue;
          }
          stateProps[k] = v;
        }
        const hasError = diagnostics.slice(diagStart).some((d) => d.severity === "error");
        if (!hasError && Object.keys(stateProps).length > 0) {
          const wrapped = { [stmt.pseudoState]: stateProps };
          blocks.push({
            blockId: `${stmt.ids[0]}${pseudoLabel}`,
            kind: "patch",
            page: stmt.page,
            line: stmt.line,
            ops: [
              stmt.ids.length === 1
                ? { op: "patch", targetId: stmt.ids[0], props: wrapped }
                : { op: "batch-patch", targetIds: stmt.ids, props: wrapped }
            ],
            createsIds: [],
            dependsOnIds: stmt.ids
          });
        }
        continue;
      }
      const diagStart = diagnostics.length;
      const ownDecls = stmt.declarations.filter((d) => !d.overrideTarget);
      const overrideDecls = stmt.declarations.filter((d) => Boolean(d.overrideTarget));
      const { props, childrenIds, parentId } = buildPropsFromDeclarations(ownDecls, diagnostics, stmt.ids[0]);
      if ("overrides" in props) {
        diagnostics.push({
          line: stmt.line,
          blockId: stmt.ids[0],
          severity: "error",
          message: '"overrides" cannot be set as a raw JSON property in Flat DSL',
          hint: 'Use Flat DSL override blocks inside the instance: #inst { override "<child>" { prop: value; } }'
        });
      }
      const styleOps = extractStyleBindingOps(props, stmt.ids);
      if (parentId || (childrenIds.length > 0 && (stmt.ids.length > 1 || (Object.keys(props).length === 0 && overrideDecls.length === 0 && styleOps.length === 0)))) {
        diagnostics.push({
          line: stmt.line,
          blockId: stmt.ids[0],
          severity: "error",
          message: `${childrenIds.length > 0 ? '"children"' : '"parent"'} cannot be changed inside a patch block`,
          hint: "Use @move #child in #parent [at N]; to reparent or reorder existing elements"
        });
      }
      const ops: Array<Record<string, unknown>> = [];
      if (Object.keys(props).length > 0 || childrenIds.length > 0 || (overrideDecls.length === 0 && styleOps.length === 0)) {
        ops.push(
          stmt.ids.length === 1
            ? {
                op: "patch",
                targetId: stmt.ids[0],
                props,
                ...(childrenIds.length > 0 ? { expectedChildren: childrenIds } : {})
              }
            : { op: "batch-patch", targetIds: stmt.ids, props }
        );
      }
      ops.push(...styleOps);
      if (overrideDecls.length > 0) {
        for (const instId of stmt.ids) {
          const byTarget = new Map<string, DslDeclaration[]>();
          for (const decl of overrideDecls) {
            const suffix = decl.overrideTarget!
              .split("/")
              .map((s) => s.trim())
              .filter(Boolean)
              .join("/");
            const target = suffix ? `${instId}_${suffix}` : instId;
            const list = byTarget.get(target) ?? [];
            list.push(decl);
            byTarget.set(target, list);
          }
          for (const [targetId, decls] of byTarget.entries()) {
            const builtOv = buildPropsFromDeclarations(decls, diagnostics, instId);
            if (builtOv.childrenIds.length > 0 || builtOv.parentId || builtOv.index !== undefined) {
              const badKey = builtOv.childrenIds.length > 0 ? '"children"' : builtOv.parentId ? '"parent"' : '"index"';
              diagnostics.push({
                line: decls[0]?.line ?? stmt.line,
                blockId: instId,
                severity: "error",
                message: `${badKey} cannot be changed inside an override block`,
                hint: "Overrides only patch visual/text properties on derived nodes"
              });
            }
            if (Object.keys(builtOv.props).length > 0) {
              ops.push({
                op: "patch",
                targetId,
                props: builtOv.props,
                allowNoop: true
              });
            }
          }
        }
      }
      const hasError = diagnostics.slice(diagStart).some((d) => d.severity === "error");
      if (!hasError) {
        blocks.push({
          blockId: stmt.ids[0],
          kind: "patch",
          page: stmt.page,
          line: stmt.line,
          ops,
          createsIds: [],
          dependsOnIds: stmt.ids
        });
      }
      continue;
    }
    if (stmt.kind === "style") {
      const diagStart = diagnostics.length;
      const blockId = stmt.id ? `style:${stmt.id}` : `style:${stmt.name}`;
      const { props } = buildPropsFromDeclarations(stmt.declarations, diagnostics, blockId);
      if (!diagnostics.slice(diagStart).some((d) => d.severity === "error")) {
        const op: Record<string, unknown> = {
          op: "upsert-style",
          styleType: stmt.styleType,
          name: stmt.name,
          ...(stmt.id ? { id: stmt.id } : {})
        };
        if (stmt.styleType === "text") {
          const TEXT_KEY_MAP: Record<string, string> = {
            "font-family": "fontFamily",
            "font-size": "fontSize",
            "font-weight": "fontWeight",
            "font-style": "fontStyle",
            "line-height": "lineHeight",
            "letter-spacing": "letterSpacing",
            "text-decoration": "textDecoration",
            "text-transform": "textTransform",
            "token-bindings": "tokenBindings"
          };
          const styleObj: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(props)) {
            styleObj[TEXT_KEY_MAP[k.toLowerCase()] ?? k] = v;
          }
          op.style = styleObj;
        } else if (stmt.styleType === "paint") {
          if (props.paints !== undefined) op.paints = props.paints;
          else if (props.fills !== undefined) op.fills = props.fills;
          else if (props.background !== undefined) op.background = props.background;
          else if (props["background-color"] !== undefined) op.background = props["background-color"];
        } else if (stmt.styleType === "stroke") {
          for (const [k, v] of Object.entries(props)) {
            if (k !== "op" && k !== "styleType" && k !== "name" && k !== "id") op[k] = v;
          }
        } else if (stmt.styleType === "effect") {
          const effectsList: unknown[] = [];
          const boxShadowRaw = props["box-shadow"] ?? props.boxShadow;
          if (boxShadowRaw !== undefined) {
            const parsed = AGENT_AUTHORED_HOOKS.normalizeBoxShadow(boxShadowRaw);
            if (parsed) effectsList.push(...parsed);
          }
          if (Array.isArray(props.effects)) effectsList.push(...props.effects);
          op.effects = effectsList;
        }
        blocks.push({
          blockId,
          kind: "style",
          line: stmt.line,
          ops: [op],
          createsIds: stmt.id ? [stmt.id] : [],
          dependsOnIds: []
        });
      }
      continue;
    }
    if (stmt.kind === "remove-style") {
      blocks.push({
        blockId: stmt.id ? `style:${stmt.id}` : `style:${stmt.name}`,
        kind: "remove-style",
        line: stmt.line,
        ops: [{ op: "remove-style", ...(stmt.id ? { id: stmt.id } : {}), ...(stmt.name ? { name: stmt.name } : {}) }],
        createsIds: [],
        dependsOnIds: []
      });
      continue;
    }
    if (stmt.kind === "remove-token") {
      blocks.push({
        blockId: stmt.id ? `token:${stmt.id}` : `token:${stmt.name}`,
        kind: "remove-token",
        line: stmt.line,
        ops: [{ op: "remove-token", ...(stmt.id ? { id: stmt.id } : {}), ...(stmt.name ? { name: stmt.name } : {}) }],
        createsIds: [],
        dependsOnIds: []
      });
      continue;
    }
    if (stmt.kind === "recolor") {
      blocks.push({
        blockId: stmt.targetId ? `recolor:${stmt.targetId}` : `recolor_${stmt.line}`,
        kind: "recolor",
        page: stmt.page,
        line: stmt.line,
        ops: [
          {
            op: "recolor",
            ...(stmt.targetId ? { targetId: stmt.targetId } : {}),
            ...(stmt.includeBound ? { includeBound: true } : {}),
            map: stmt.map
          }
        ],
        createsIds: [],
        dependsOnIds: stmt.targetId ? [stmt.targetId] : []
      });
      continue;
    }
    if (stmt.kind === "shader") {
      const diagStart = diagnostics.length;
      const blockId = `shader:${stmt.id}`;
      const { props } = buildPropsFromDeclarations(stmt.declarations, diagnostics, blockId);
      const sourceVal = props.source ?? props.code;
      if (typeof sourceVal !== "string" || !sourceVal.trim()) {
        diagnostics.push({
          line: stmt.line,
          blockId,
          severity: "error",
          message: `@shader "${stmt.id}" requires a source string`,
          hint: 'Use: @shader "custom-id" "Name" { source: "vec4 shade(vec2 uv) { ... }"; inputs: [...]; }'
        });
      }
      if (!diagnostics.slice(diagStart).some((d) => d.severity === "error")) {
        const shaderName = stmt.name ?? (typeof props.name === "string" ? props.name : undefined);
        blocks.push({
          blockId,
          kind: "shader",
          line: stmt.line,
          ops: [
            {
              op: "upsert-shader",
              id: stmt.id,
              ...(shaderName ? { name: shaderName } : {}),
              source: sourceVal,
              ...(props.inputs !== undefined ? { inputs: props.inputs } : {})
            }
          ],
          createsIds: [],
          dependsOnIds: []
        });
      }
      continue;
    }
    if (stmt.kind === "reset" || stmt.kind === "detach") {
      blocks.push({
        blockId: stmt.id,
        kind: stmt.kind,
        page: stmt.page,
        line: stmt.line,
        ops: [{ op: stmt.kind === "reset" ? "reset-instance" : "detach-instance", targetId: stmt.id }],
        createsIds: [],
        dependsOnIds: [stmt.id]
      });
      continue;
    }
    if (stmt.kind === "add-variant") {
      const diagStart = diagnostics.length;
      const blockId = stmt.newId ?? stmt.id;
      const bodyPatch = stmt.declarations?.length
        ? compileVariantBody(stmt.declarations, diagnostics, blockId, stmt.line)
        : null;
      if (!diagnostics.slice(diagStart).some((d) => d.severity === "error")) {
        blocks.push({
          blockId,
          kind: "add-variant",
          page: stmt.page,
          line: stmt.line,
          ops: [
            {
              op: "add-variant",
              targetId: stmt.id,
              property: stmt.property,
              ...(stmt.newId ? { id: stmt.newId } : {}),
              ...(stmt.value !== undefined ? { value: stmt.value } : {}),
              ...(bodyPatch && Object.keys(bodyPatch.props).length > 0 ? { props: bodyPatch.props } : {}),
              ...(bodyPatch && bodyPatch.childOverrides.length > 0 ? { childOverrides: bodyPatch.childOverrides } : {})
            }
          ],
          createsIds: stmt.newId ? [stmt.newId] : [],
          dependsOnIds: [stmt.id]
        });
      }
      continue;
    }
    if (stmt.kind === "replace") {
      const { props, childrenIds } = buildPropsFromDeclarations(stmt.declarations, diagnostics, stmt.id);
      if (childrenIds.length > 0) {
        diagnostics.push({
          line: stmt.line,
          blockId: stmt.id,
          severity: "error",
          message: "@replace cannot declare children",
          hint: "Attach children in following blocks using 'in #parent' in the header or 'parent' in the body"
        });
      }
      blocks.push({
        blockId: stmt.id,
        kind: "replace",
        page: stmt.page,
        line: stmt.line,
        ops: [
          {
            op: "replace",
            targetId: stmt.id,
            ...(stmt.parentId ? { parentId: stmt.parentId } : {}),
            ...(stmt.index !== undefined ? { index: stmt.index } : {}),
            ...(stmt.position ? { position: positionToOpValue(stmt.position) } : {}),
            element: { id: stmt.id, type: stmt.type, ...(stmt.name ? { name: stmt.name } : {}), ...props }
          }
        ],
        createsIds: [],
        dependsOnIds: stmt.parentId ? [stmt.parentId] : []
      });
      continue;
    }
    if (stmt.kind === "wrap") {
      blocks.push({
        blockId: `wrap_${stmt.line}`,
        kind: "wrap",
        page: stmt.page,
        line: stmt.line,
        ops: [
          {
            op: "intent",
            intent: stmt.intent,
            targetIds: stmt.targetIds,
            ...(Object.keys(stmt.params).length > 0 ? { params: stmt.params } : {})
          }
        ],
        createsIds: [],
        dependsOnIds: stmt.targetIds
      });
      continue;
    }
    if (stmt.kind === "repeat") {
      blocks.push({
        blockId: `repeat_${stmt.line}`,
        kind: "repeat",
        page: stmt.page,
        line: stmt.line,
        ops: [
          {
            op: "repeat",
            ...(stmt.parentId ? { parentId: stmt.parentId } : {}),
            template: stmt.template,
            ...(stmt.count !== undefined ? { count: stmt.count } : { over: stmt.over }),
            as: stmt.as
          }
        ],
        createsIds: [],
        dependsOnIds: stmt.parentId ? [stmt.parentId] : []
      });
      continue;
    }
    if (stmt.kind === "remove") {
      const removed = new Set(stmt.ids);
      const pageParents = declaredParentsByPage.get(stmt.page ?? "");
      if (pageParents) {
        for (const [childId, entry] of [...pageParents.entries()]) {
          if (removed.has(childId) || removed.has(entry.parentId)) pageParents.delete(childId);
        }
      }
      blocks.push({
        blockId: stmt.ids[0],
        kind: "remove",
        page: stmt.page,
        line: stmt.line,
        ops: [{ op: "remove", targetIds: stmt.ids }],
        createsIds: [],
        dependsOnIds: stmt.ids
      });
      continue;
    }
    if (stmt.kind === "move") {
      blocks.push({
        blockId: stmt.id,
        kind: "move",
        page: stmt.page,
        line: stmt.line,
        ops: [
          {
            op: "move",
            targetId: stmt.id,
            ...(stmt.toPage ? { toPage: stmt.toPage } : {}),
            ...(stmt.parentId ? { parentId: stmt.parentId } : {}),
            ...(stmt.index !== undefined ? { index: stmt.index } : {}),
            ...(stmt.position ? { position: positionToOpValue(stmt.position) } : {})
          }
        ],
        createsIds: [],
        dependsOnIds: [stmt.id, ...(!stmt.toPage && stmt.parentId ? [stmt.parentId] : [])]
      });
      continue;
    }
    if (stmt.kind === "duplicate") {
      blocks.push({
        blockId: stmt.id,
        kind: "duplicate",
        page: stmt.page,
        line: stmt.line,
        ops: [
          {
            op: "duplicate",
            targetId: stmt.id,
            count: stmt.count,
            ...(stmt.toPage ? { toPage: stmt.toPage } : {}),
            ...(stmt.parentId ? { parentId: stmt.parentId } : {}),
            ...(stmt.index !== undefined ? { index: stmt.index } : {}),
            ...(stmt.position ? { position: positionToOpValue(stmt.position) } : {})
          }
        ],
        createsIds: [],
        dependsOnIds: [stmt.id, ...(!stmt.toPage && stmt.parentId ? [stmt.parentId] : [])]
      });
      continue;
    }
    if (stmt.kind === "component") {
      blocks.push({
        blockId: stmt.id,
        kind: "component",
        page: stmt.page,
        line: stmt.line,
        ops: [{ op: "make-component", targetId: stmt.id }],
        createsIds: [],
        dependsOnIds: [stmt.id]
      });
      continue;
    }
    if (stmt.kind === "extract") {
      blocks.push({
        blockId: stmt.masterId,
        kind: "extract",
        page: stmt.page,
        line: stmt.line,
        ops: [
          {
            op: "extract-component",
            targetId: stmt.sourceId,
            componentId: stmt.masterId,
            ...(stmt.toPage ? { page: stmt.toPage } : {})
          }
        ],
        createsIds: [stmt.masterId],
        dependsOnIds: [stmt.sourceId]
      });
      continue;
    }
    if (stmt.kind === "swap") {
      const diagStart = diagnostics.length;
      const instId = stmt.newId ?? stmt.targetId;
      const ops: Array<Record<string, unknown>> = [
        {
          op: "swap-instance",
          targetId: stmt.targetId,
          ...(stmt.newId ? { id: stmt.newId } : {}),
          componentId: stmt.componentId
        }
      ];
      const byTarget = new Map<string, DslDeclaration[]>();
      for (const decl of stmt.declarations) {
        const suffix = decl.overrideTarget
          ? decl.overrideTarget.split("/").map((s) => s.trim()).filter(Boolean).join("/")
          : "";
        const target = suffix ? `${instId}_${suffix}` : instId;
        const list = byTarget.get(target) ?? [];
        list.push(decl);
        byTarget.set(target, list);
      }
      for (const [targetId, decls] of byTarget.entries()) {
        const builtOv = buildPropsFromDeclarations(decls, diagnostics, instId);
        if (builtOv.childrenIds.length > 0 || builtOv.parentId || builtOv.index !== undefined) {
          const badKey = builtOv.childrenIds.length > 0 ? '"children"' : builtOv.parentId ? '"parent"' : '"index"';
          diagnostics.push({
            line: decls[0]?.line ?? stmt.line,
            blockId: instId,
            severity: "error",
            message: `${badKey} cannot be changed inside a @swap override block`,
            hint: "Overrides only patch visual/text properties on derived nodes"
          });
        }
        if (Object.keys(builtOv.props).length > 0) {
          ops.push({ op: "patch", targetId, props: builtOv.props });
        }
      }
      if (!diagnostics.slice(diagStart).some((d) => d.severity === "error")) {
        blocks.push({
          blockId: instId,
          kind: "swap",
          page: stmt.page,
          line: stmt.line,
          ops,
          createsIds: stmt.newId && stmt.newId !== stmt.targetId ? [stmt.newId] : [],
          dependsOnIds: [stmt.targetId, stmt.componentId]
        });
      }
      continue;
    }
    if (stmt.kind === "variant") {
      const diagStart = diagnostics.length;
      const blockId = stmt.newId ?? stmt.id;
      const bodyPatch = stmt.declarations?.length
        ? compileVariantBody(stmt.declarations, diagnostics, blockId, stmt.line)
        : null;
      if (!diagnostics.slice(diagStart).some((d) => d.severity === "error")) {
        blocks.push({
          blockId,
          kind: "variant",
          page: stmt.page,
          line: stmt.line,
          ops: [
            {
              op: "make-variant",
              targetId: stmt.id,
              ...(stmt.newId ? { id: stmt.newId } : {}),
              property: stmt.property,
              value: stmt.value,
              ...(bodyPatch && Object.keys(bodyPatch.props).length > 0 ? { props: bodyPatch.props } : {}),
              ...(bodyPatch && bodyPatch.childOverrides.length > 0 ? { childOverrides: bodyPatch.childOverrides } : {})
            }
          ],
          createsIds: stmt.newId ? [stmt.newId] : [],
          dependsOnIds: [stmt.id]
        });
      }
      continue;
    }
    if (stmt.kind === "boolean") {
      blocks.push({
        blockId: stmt.id,
        kind: "boolean",
        page: stmt.page,
        line: stmt.line,
        ops: [
          {
            op: "boolean",
            intent: stmt.operation,
            targetIds: stmt.sources,
            id: stmt.id,
            ...(stmt.name ? { name: stmt.name } : {})
          }
        ],
        createsIds: [stmt.id],
        dependsOnIds: stmt.sources
      });
      continue;
    }
    if (stmt.kind === "instance") {
      const diagStart = diagnostics.length;
      const prior = !stmt.parentId ? declaredParentsByPage.get(stmt.page ?? "")?.get(stmt.id) : undefined;
      const instParentId = stmt.parentId ?? prior?.parentId;
      const instIndex = stmt.index ?? prior?.index;
      const ops: Array<Record<string, unknown>> = [
        {
          op: "instantiate",
          id: stmt.id,
          componentId: stmt.componentId,
          ...(instParentId ? { parentId: instParentId } : {}),
          ...(instIndex !== undefined ? { index: instIndex } : {}),
          ...(stmt.position ? { position: positionToOpValue(stmt.position) } : {})
        }
      ];
      const byTarget = new Map<string, DslDeclaration[]>();
      for (const decl of stmt.declarations) {
        const suffix = decl.overrideTarget
          ? decl.overrideTarget.split("/").map((s) => s.trim()).filter(Boolean).join("/")
          : "";
        const target = suffix ? `${stmt.id}_${suffix}` : stmt.id;
        const list = byTarget.get(target) ?? [];
        list.push(decl);
        byTarget.set(target, list);
      }
      for (const [targetId, decls] of byTarget.entries()) {
        const builtOv = buildPropsFromDeclarations(decls, diagnostics, stmt.id);
        if (builtOv.childrenIds.length > 0 || builtOv.parentId || builtOv.index !== undefined) {
          const badKey = builtOv.childrenIds.length > 0 ? '"children"' : builtOv.parentId ? '"parent"' : '"index"';
          diagnostics.push({
            line: decls[0]?.line ?? stmt.line,
            blockId: stmt.id,
            severity: "error",
            message: `${badKey} cannot be changed inside an @instance override block`,
            hint: "Overrides only patch visual/text properties on derived nodes"
          });
        }
        if (Object.keys(builtOv.props).length > 0) {
          ops.push({
            op: "patch",
            targetId,
            props: builtOv.props,
            ...(targetId !== stmt.id ? { allowNoop: true } : {})
          });
        }
      }
      if (!diagnostics.slice(diagStart).some((d) => d.severity === "error")) {
        blocks.push({
          blockId: stmt.id,
          kind: "instance",
          page: stmt.page,
          line: stmt.line,
          ops,
          createsIds: [stmt.id],
          dependsOnIds: [stmt.componentId, ...(instParentId ? [instParentId] : [])]
        });
      }
    }
  }

  flushNodeSegment(pendingNodes, diagnostics, blocks, declaredParentsByPage);
  return { blocks, diagnostics, pageScope, declaredParents: declaredParentsByPage };
}
