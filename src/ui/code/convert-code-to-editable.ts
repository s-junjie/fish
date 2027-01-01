import { useCallback, useRef } from "preact/hooks";
import type { CodeElement, DesignDocument, DesignElement } from "../../core/dsl/types";
import { codeElementSnapshotSig, getCodeDomSnapshot, setCodeDomSnapshot } from "../../core/code/dom-snapshot-registry";
import { captureCodeSnapshotHeadless } from "../../core/code/headless-snapshot";
import { computeEditableFramePlacement, pinSnapshotViewport } from "../../core/code/convert-to-editable";
import { findCodeModule } from "../../core/interactions/code-loader";
import { findNodeById } from "../../core/interactions/component-swap";
import type { PluginHandoff } from "../../core/plugins/plugin-contract";
import { pluginList } from "../../core/plugins/store";
import { t } from "../../i18n";
import { useEditorCommandSpecs } from "../commands/editor-commands";
import type { HintAction } from "../hooks/useHint";
import { IMPORTER_PLUGIN_ID, promptInstallImporter } from "../plugins/install-importer";
const LIVE_CAPTURE_TIMEOUT_MS = 450;
let captureSeq = 1;

function requestLiveIframeDom(
  elementId: string,
  containerEl?: HTMLElement | null
): Promise<string | undefined> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return Promise.resolve(undefined);
  }
  const root = containerEl ?? document;
  const escaped = typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(elementId) : elementId;
  const iframe = root.querySelector<HTMLIFrameElement>(`iframe[data-code-embed-id="${escaped}"]`);
  const contentWin = iframe?.contentWindow;
  if (!contentWin) return Promise.resolve(undefined);

  const requestId = `conv_${captureSeq++}`;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (html?: string) => {
      if (settled) return;
      settled = true;
      window.removeEventListener("message", onMessage);
      clearTimeout(timer);
      resolve(html);
    };
    const onMessage = (ev: MessageEvent) => {
      if (ev.source !== contentWin) return;
      const data = ev.data as { type?: string; id?: string; requestId?: string; html?: string } | null;
      if (!data || data.type !== "fish:code-dom-snapshot" || data.id !== elementId) return;
      if (data.requestId !== requestId) return;
      if (typeof data.html === "string" && data.html.trim()) finish(data.html);
    };
    const timer = setTimeout(() => finish(undefined), LIVE_CAPTURE_TIMEOUT_MS);
    window.addEventListener("message", onMessage);
    try {
      contentWin.postMessage({ type: "fish:code-capture-dom", id: elementId, requestId }, "*");
    } catch {
      finish(undefined);
    }
  });
}

function sanitizeFileName(name: string): string {
  const cleaned = name.replace(/[\\/:*?"<>|]+/g, " ").trim();
  return `${cleaned || "Code Component"}.html`;
}

export async function captureCodeElementHtml(
  el: CodeElement,
  doc: DesignDocument,
  containerEl?: HTMLElement | null
): Promise<{ html: string; name: string } | null> {
  const mod = findCodeModule(doc, el.codeId);
  if (!mod || !mod.source.trim()) return null;

  const sig = codeElementSnapshotSig(el, mod, doc.activeTheme, doc.activeNumberMode);
  const name = el.name || mod.name || "Code Component";
  const pin = (html: string) => ({ html: pinSnapshotViewport(html, el.width, el.height), name });
  const liveHtml = await requestLiveIframeDom(el.id, containerEl);
  if (liveHtml) {
    setCodeDomSnapshot(el.id, liveHtml, sig);
    return pin(liveHtml);
  }

  const cached = getCodeDomSnapshot(el.id, sig);
  if (cached) {
    return pin(cached);
  }

  const captured = await captureCodeSnapshotHeadless(el, mod, doc);
  if (captured.domHtml?.trim()) {
    return pin(captured.domHtml);
  }

  if (mod.lang === "html" && mod.source.trim()) {
    return pin(mod.source);
  }

  return null;
}

export function useConvertCodeToEditable(options: {
  docRef: { current: DesignDocument };
  selectedIds: ReadonlySet<string>;
  canvasContainerRef: { current: HTMLDivElement | null };
  handoffToImporter: (payload: Omit<PluginHandoff, "id">) => void;
  showHint: (message: string, action?: HintAction) => void;
  setBusy: (message: string | null) => void;
}): (elementId?: string) => void {
  const { docRef, selectedIds, canvasContainerRef, handoffToImporter, showHint, setBusy } = options;
  const busyRef = useRef(false);

  const resolveTarget = useCallback(
    (explicitId?: string): CodeElement | null => {
      const id = explicitId ?? (selectedIds.size === 1 ? [...selectedIds][0] : undefined);
      if (!id) return null;
      const found: DesignElement | null = findNodeById(docRef.current, id);
      return found && found.type === "code" ? (found as CodeElement) : null;
    },
    [docRef, selectedIds]
  );

  const convert = useCallback(
    (explicitId?: string) => {
      const el = resolveTarget(explicitId);
      if (!el) return;
      const installed = pluginList.peek().items.some((m) => m.id === IMPORTER_PLUGIN_ID);
      if (!installed) {
        promptInstallImporter({ showHint, setBusy, onInstalled: () => convert(el.id) });
        return;
      }
      const mod = findCodeModule(docRef.current, el.codeId);
      if (!mod || !mod.source.trim()) {
        showHint(t("code.convertEmpty"));
        return;
      }
      if (busyRef.current) return;
      busyRef.current = true;

      const snapshotDoc = docRef.current;
      const placement = computeEditableFramePlacement(snapshotDoc, el);
      void captureCodeElementHtml(el, snapshotDoc, canvasContainerRef.current)
        .then((captured) => {
          if (!captured) {
            showHint(t("code.convertFailed"));
            return;
          }
          const file = new File([captured.html], sanitizeFileName(captured.name), {
            type: "text/html;charset=utf-8"
          });
          handoffToImporter({ kind: "file", file, source: "html", placement });
        })
        .catch(() => {
          showHint(t("code.convertFailed"));
        })
        .finally(() => {
          busyRef.current = false;
        });
    },
    [docRef, canvasContainerRef, handoffToImporter, resolveTarget, showHint, setBusy]
  );

  useEditorCommandSpecs(() => [
    [
      "convertCodeToEditable",
      {
        run: (arg?: unknown) => convert(typeof arg === "string" ? arg : undefined),
        enabled: () => {
          const el = resolveTarget();
          if (!el) return false;
          const mod = findCodeModule(docRef.current, el.codeId);
          return Boolean(mod && mod.source.trim());
        }
      }
    ]
  ]);

  return convert;
}
