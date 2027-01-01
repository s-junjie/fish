import type { CodeElement, CodeModuleDef, DesignDocument } from "../dsl/types";
import { buildCodeSrcdoc } from "./runtime-shim";
import { extractBareImports } from "./props-extract";
import { resolveCodeProps, resolveDocCodeAssets, resolveDocCodeTokens } from "./tokens-bridge";
import { codeElementSnapshotSig, setCodeDomSnapshot } from "./dom-snapshot-registry";

export function captureCodeSnapshotHeadless(
  el: CodeElement,
  mod: CodeModuleDef,
  doc: DesignDocument,
  timeoutMs = 1500
): Promise<{ domHtml?: string; canvasDataUrl?: string }> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return Promise.resolve({});
  }
  const w = Math.max(16, Math.round(el.width));
  const h = Math.max(16, Math.round(el.height));
  const resolvedTokens = resolveDocCodeTokens(doc, {
    theme: el.themeMode,
    numberMode: el.numberMode
  });
  const resolvedProps = resolveCodeProps(mod, el.props, resolvedTokens.tokens);
  const resolvedAssets = resolveDocCodeAssets(doc, mod, resolvedProps);
  const bareImports = mod.lang === "tsx" ? extractBareImports(mod.source) : [];
  const srcdoc = buildCodeSrcdoc({
    elementId: el.id,
    module: mod,
    initialState: {
      id: el.id,
      props: resolvedProps,
      tokens: resolvedTokens.tokens,
      ...(Object.keys(resolvedAssets).length > 0 ? { assets: resolvedAssets } : {}),
      theme: resolvedTokens.theme,
      numberMode: resolvedTokens.numberMode,
      size: { width: w, height: h }
    },
    cssVars: resolvedTokens.cssVars,
    bareImports
  });

  return new Promise((resolve) => {
    let settled = false;
    let domHtml: string | undefined;
    let canvasDataUrl: string | undefined;
    const iframe = document.createElement("iframe");
    iframe.style.position = "fixed";
    iframe.style.top = "-99999px";
    iframe.style.left = "-99999px";
    iframe.style.width = `${w}px`;
    iframe.style.height = `${h}px`;
    iframe.style.border = "none";
    iframe.style.opacity = "0";
    iframe.style.pointerEvents = "none";
    iframe.setAttribute("sandbox", "allow-scripts");

    const finish = () => {
      if (settled) return;
      settled = true;
      window.removeEventListener("message", onMessage);
      clearTimeout(timer);
      if (domHtml) {
        setCodeDomSnapshot(
          el.id,
          domHtml,
          codeElementSnapshotSig(el, mod, doc.activeTheme, doc.activeNumberMode)
        );
      }
      iframe.remove();
      resolve({ domHtml, canvasDataUrl });
    };

    const onMessage = (ev: MessageEvent) => {
      if (ev.source !== iframe.contentWindow) return;
      const data = ev.data as { type?: string; id?: string; html?: string; dataUrl?: string } | null;
      if (!data || data.id !== el.id) return;
      if (data.type === "fish:snapshot-ready" && typeof data.dataUrl === "string" && data.dataUrl.startsWith("data:image/")) {
        canvasDataUrl = data.dataUrl;
        if (domHtml) finish();
      } else if (data.type === "fish:code-dom-snapshot" && typeof data.html === "string" && data.html.trim()) {
        domHtml = data.html;
        if (canvasDataUrl || !/<canvas\b/i.test(domHtml)) {
          finish();
        } else {
          setTimeout(finish, 80);
        }
      }
    };

    const timer = setTimeout(finish, timeoutMs);
    window.addEventListener("message", onMessage);
    iframe.srcdoc = srcdoc;
    document.body.appendChild(iframe);
  });
}
