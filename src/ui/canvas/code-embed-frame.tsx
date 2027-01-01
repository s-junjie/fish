import { useMemo, useRef } from "preact/hooks";
import type { CodeElement, CodeModuleDef, DesignDocument } from "../../core/dsl/types";
import {
  buildCodeSrcdoc,
  extractBareImports,
  extractUrlImports,
  resolveCodeProps,
  resolveDocCodeAssets,
  resolveDocCodeTokens,
  type CodeHostStatePayload
} from "../../core/code";
import { useLiveRef, useRefEffect } from "../hooks/lifecycle";
import { clearCodeErrors, touchCodeFrame } from "../code/code-runtime-store";
import { t } from "../../i18n";

export const CODE_EMBED_SANDBOX = "allow-scripts allow-forms allow-popups";

export interface CodeEmbedFrameProps {
  el: CodeElement;
  module: CodeModuleDef | undefined;
  doc: DesignDocument;
  radiusStyle?: string;
  pointerEvents: "auto" | "none";
}

function stableModuleKey(elId: string, mod: CodeModuleDef): string {
  return [
    elId,
    mod.id,
    mod.lang,
    mod.allowNetwork ? "1" : "0",
    mod.lang === "html" ? mod.source : `${mod.compiledJs ?? ""}\0${mod.compiledCss ?? ""}`
  ].join("\u0000");
}

export function CodeEmbedFrame({ el, module, doc, radiusStyle, pointerEvents }: CodeEmbedFrameProps) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const lastKeyRef = useRef<string>("");
  const lastSrcdocRef = useRef<string>("");
  const clearedKeyRef = useRef<string>("");

  const resolvedTokens = useMemo(
    () =>
      resolveDocCodeTokens(doc, {
        theme: el.themeMode,
        numberMode: el.numberMode
      }),
    [doc.tokens, doc.activeTheme, doc.activeNumberMode, el.themeMode, el.numberMode]
  );

  const resolvedProps = useMemo(
    () => resolveCodeProps(module, el.props, resolvedTokens.tokens),
    [module?.props, el.props, resolvedTokens.tokens]
  );

  const resolvedAssets = useMemo(
    () => resolveDocCodeAssets(doc, module, resolvedProps),
    [doc.assets, module?.source, resolvedProps]
  );

  const payload: CodeHostStatePayload = useMemo(
    () => ({
      id: el.id,
      props: resolvedProps,
      tokens: resolvedTokens.tokens,
      ...(Object.keys(resolvedAssets).length > 0 ? { assets: resolvedAssets } : {}),
      theme: resolvedTokens.theme,
      numberMode: resolvedTokens.numberMode,
      size: { width: el.width, height: el.height }
    }),
    [el.id, resolvedProps, resolvedTokens, resolvedAssets, el.width, el.height]
  );
  const payloadRef = useLiveRef(payload);

  const srcdocKey = module ? stableModuleKey(el.id, module) : "";
  if (module && srcdocKey !== lastKeyRef.current) {
    lastKeyRef.current = srcdocKey;
    const bareImports = module.lang === "tsx" ? extractBareImports(module.source) : [];
    const urlImports = module.lang === "tsx" ? extractUrlImports(module.source) : [];
    lastSrcdocRef.current = buildCodeSrcdoc({
      elementId: el.id,
      module,
      initialState: payload,
      cssVars: resolvedTokens.cssVars,
      bareImports,
      urlImports
    });
  }

  const pushUpdate = () => {
    const frame = iframeRef.current;
    if (!frame || !frame.contentWindow) return;
    try {
      frame.contentWindow.postMessage({ type: "fish:code-update", ...payloadRef.current }, "*");
    } catch {
    }
  };

  const payloadSig = useMemo(() => JSON.stringify(payload), [payload]);
  const lastPushedSigRef = useRef<string>(payloadSig);

  const attachRef = useRefEffect<HTMLIFrameElement>(
    (node) => {
      iframeRef.current = node;
      touchCodeFrame(el.id);
      if (module && clearedKeyRef.current !== srcdocKey) {
        clearedKeyRef.current = srcdocKey;
        clearCodeErrors(module.id, "runtime");
      }
      if (lastPushedSigRef.current !== payloadSig) {
        lastPushedSigRef.current = payloadSig;
        pushUpdate();
      }
      const onLoad = () => {
        lastPushedSigRef.current = payloadSig;
        pushUpdate();
      };
      node.addEventListener("load", onLoad);
      return () => {
        node.removeEventListener("load", onLoad);
        if (iframeRef.current === node) iframeRef.current = null;
      };
    },
    [el.id, module?.id, srcdocKey, payloadSig]
  );

  if (!module) {
    return (
      <div
        className="w-full h-full flex items-center justify-center bg-inset text-ink-muted text-row px-3 text-center"
        style={{ borderRadius: radiusStyle, pointerEvents }}
      >
        {t("code.missingModule")}
      </div>
    );
  }

  if (!module.source.trim()) {
    return (
      <div
        className="w-full h-full flex items-center justify-center bg-inset text-ink-muted text-row px-3 text-center"
        style={{ borderRadius: radiusStyle, pointerEvents }}
      >
        {t("code.emptyHint")}
      </div>
    );
  }

  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        backgroundColor: "transparent",
        overflow: "hidden",
        borderRadius: radiusStyle,
        pointerEvents
      }}
    >
      <iframe
        key={srcdocKey}
        ref={attachRef}
        data-code-embed-id={el.id}
        srcdoc={lastSrcdocRef.current}
        title={el.name || module.name || t("code.label")}
        sandbox={CODE_EMBED_SANDBOX}
        style={{
          width: "100%",
          height: "100%",
          border: "none",
          display: "block",
          borderRadius: radiusStyle,
          pointerEvents
        }}
      />
    </div>
  );
}
