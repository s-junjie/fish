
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
