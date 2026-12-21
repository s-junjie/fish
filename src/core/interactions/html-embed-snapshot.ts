
function snapshotHelperScript(elementId: string): string {
  return `
<script data-fish-helper="snapshot">
(function() {
  if (window.__fish_snap__) return;
  window.__fish_snap__ = true;
  var EID = ${JSON.stringify(elementId ?? "")};
  function grabCanvas() {
    try {
      var cs = document.querySelectorAll("canvas");
      var best = null;
      var max = 0;
      for (var i = 0; i < cs.length; i++) {
        var c = cs[i];
        var a = (c.width || 0) * (c.height || 0);
        if (a > max) { max = a; best = c; }
      }
      if (best) {
        return best.toDataURL("image/webp", 0.8) || best.toDataURL("image/png");
      }
    } catch(e) {}
    return null;
  }
  function onSettle() {
    requestAnimationFrame(function() {
      setTimeout(function() {
        var shot = grabCanvas();
        if (!shot) return;
        window.parent.postMessage({ type: "fish:snapshot-ready", id: EID, dataUrl: shot }, "*");
      }, 60);
    });
  }
  if (document.readyState === "complete") {
    onSettle();
  } else {
    window.addEventListener("load", onSettle);
  }
})();
</script>
`.trim();
}

export function injectSnapshotHelper(srcdoc: string, elementId = ""): string {
  if (!srcdoc || srcdoc.includes('data-fish-helper="snapshot"')) return srcdoc;
  const script = snapshotHelperScript(elementId);
  const idx = srcdoc.lastIndexOf("</body>");
  if (idx !== -1) {
    return srcdoc.slice(0, idx) + script + srcdoc.slice(idx);
  }
  return srcdoc + script;
}

function zoomGuardScript(elementId: string): string {
  return `
<script data-fish-helper="zoom-guard">
(function() {
  if (window.__fish_zoom_guard__) return;
  window.__fish_zoom_guard__ = true;
  var EID = ${JSON.stringify(elementId ?? "")};
  window.addEventListener("wheel", function(e) {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    try {
      window.parent.postMessage({
        type: "fish:embed-wheel",
        id: EID,
        deltaX: e.deltaX,
        deltaY: e.deltaY,
        deltaMode: e.deltaMode,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        clientX: e.clientX,
        clientY: e.clientY
      }, "*");
    } catch (_) {}
  }, { passive: false, capture: true });
  window.addEventListener("gesturestart", function(e) { e.preventDefault(); }, { passive: false, capture: true });
  window.addEventListener("gesturechange", function(e) { e.preventDefault(); }, { passive: false, capture: true });
  try {
    window.parent.postMessage({ type: "fish:embed-ready", id: EID }, "*");
  } catch (_) {}
})();
</script>
`.trim();
}

export function injectZoomGuard(srcdoc: string, elementId = ""): string {
  if (!srcdoc || srcdoc.includes('data-fish-helper="zoom-guard"')) return srcdoc;
  const script = zoomGuardScript(elementId);
  const headMatch = /<head\b[^>]*>/i.exec(srcdoc);
  if (headMatch) {
    const pos = headMatch.index + headMatch[0].length;
    return srcdoc.slice(0, pos) + script + srcdoc.slice(pos);
  }
  const htmlMatch = /<html\b[^>]*>/i.exec(srcdoc);
  if (htmlMatch) {
    const pos = htmlMatch.index + htmlMatch[0].length;
    return srcdoc.slice(0, pos) + script + srcdoc.slice(pos);
  }
  const doctypeMatch = /<!doctype\b[^>]*>/i.exec(srcdoc);
  if (doctypeMatch) {
    const pos = doctypeMatch.index + doctypeMatch[0].length;
    return srcdoc.slice(0, pos) + script + srcdoc.slice(pos);
  }
  return script + srcdoc;
}

export function captureHeadlessSnapshot(
  srcdoc: string,
  width: number,
  height: number,
  timeoutMs = 250
): Promise<string | null> {
  if (typeof window === "undefined" || typeof document === "undefined" || !srcdoc.trim()) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    let settled = false;
    const iframe = document.createElement("iframe");
    iframe.style.position = "fixed";
    iframe.style.top = "-9999px";
    iframe.style.left = "-9999px";
    iframe.style.width = `${Math.max(10, width)}px`;
    iframe.style.height = `${Math.max(10, height)}px`;
    iframe.style.visibility = "hidden";
    iframe.style.border = "none";
    iframe.style.pointerEvents = "none";
    iframe.sandbox = "allow-scripts";

    const cleanup = () => {
      window.removeEventListener("message", onMessage);
      clearTimeout(timer);
      if (iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
    };

    const onMessage = (e: MessageEvent) => {
      if (settled) return;
      if (e.data && e.data.type === "fish:snapshot-ready") {
        if (typeof e.data.dataUrl === "string" && e.data.dataUrl.startsWith("data:image/")) {
          settled = true;
          cleanup();
          resolve(e.data.dataUrl);
        }
      }
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(null);
    }, timeoutMs);

    window.addEventListener("message", onMessage);
    document.body.appendChild(iframe);
    iframe.srcdoc = injectSnapshotHelper(srcdoc);
  });
}
