(function () {
  document.getElementById("__fish_inspect_overlay__")?.remove();
  document.getElementById("__fish_inspect_badge__")?.remove();
  document.getElementById("__fish_inspect_banner__")?.remove();
  document.getElementById("__fish_toast_notification__")?.remove();

  const OVERLAY_ID = "__fish_inspect_overlay__";
  const BADGE_ID = "__fish_inspect_badge__";
  const BANNER_ID = "__fish_inspect_banner__";
  const TOAST_ID = "__fish_toast_notification__";
  const MAX_CLIPBOARD_CHARS = 64000000;
  const INLINE_IMAGE_BUDGET_CHARS = 30000000;

  let isInspectMode = false;
  let hoveredElement = null;

  function showToast(message, isError = false, duration = 3500) {
    let toast = document.getElementById(TOAST_ID);
    if (!toast) {
      toast = document.createElement("div");
      toast.id = TOAST_ID;
      toast.style.cssText = `
        position: fixed;
        bottom: 24px;
        left: 50%;
        transform: translateX(-50%) translateY(0);
        background: #181818;
        color: #F3F4F6;
        padding: 10px 18px;
        border-radius: 8px;
        border: 1px solid #3F3F46;
        box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.5), 0 0 0 1px rgba(245, 158, 11, 0.4);
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        font-size: 13px;
        font-weight: 500;
        z-index: 2147483647;
        pointer-events: none;
        display: flex;
        align-items: center;
        gap: 8px;
        transition: opacity 0.2s, transform 0.2s;
      `;
      (document.body || document.documentElement).appendChild(toast);
    }
    const icon = document.createElement("span");
    icon.style.cssText = isError ? "color: #EF4444; font-weight: 700;" : "color: #F59E0B; font-weight: 700;";
    icon.textContent = isError ? "✕" : "✓";
    const text = document.createElement("span");
    text.textContent = message;
    toast.replaceChildren(icon, text);
    toast.style.opacity = "1";
    setTimeout(() => {
      if (toast) {
        toast.style.opacity = "0";
        setTimeout(() => toast.remove(), 250);
      }
    }, duration);
  }

  function createInspectUI() {
    const root = document.body || document.documentElement;

    let banner = document.getElementById(BANNER_ID);
    if (!banner) {
      banner = document.createElement("div");
      banner.id = BANNER_ID;
      banner.style.cssText = `
        position: fixed;
        top: 14px;
        left: 50%;
        transform: translateX(-50%);
        background: #121212;
        color: #E5E7EB;
        padding: 8px 18px;
        border-radius: 20px;
        border: 1px solid #F59E0B;
        box-shadow: 0 4px 20px rgba(0,0,0,0.6);
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        font-size: 12.5px;
        font-weight: 500;
        z-index: 2147483647;
        pointer-events: none;
        display: flex;
        align-items: center;
        gap: 8px;
      `;
      banner.innerHTML = `<span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:#F59E0B;"></span> <b>FISH Inspect</b>: Hover & click any element to copy · Esc to cancel`;
      root.appendChild(banner);
    }

    let overlay = document.getElementById(OVERLAY_ID);
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.id = OVERLAY_ID;
      overlay.style.cssText = `
        position: fixed;
        pointer-events: none;
        border: 2px solid #F59E0B;
        background: rgba(245, 158, 11, 0.08);
        border-radius: 2px;
        z-index: 2147483646;
        display: none;
        box-sizing: border-box;
      `;
      root.appendChild(overlay);
    }

    let badge = document.getElementById(BADGE_ID);
    if (!badge) {
      badge = document.createElement("div");
      badge.id = BADGE_ID;
      badge.style.cssText = `
        position: fixed;
        pointer-events: none;
        background: #181818;
        color: #FBBF24;
        padding: 3px 8px;
        border-radius: 4px;
        border: 1px solid #F59E0B;
        font-family: ui-monospace, SFMono-Regular, monospace;
        font-size: 11px;
        font-weight: 600;
        z-index: 2147483647;
        display: none;
        white-space: nowrap;
        box-shadow: 0 2px 8px rgba(0,0,0,0.4);
      `;
      root.appendChild(badge);
    }
  }

  function removeInspectUI() {
    document.getElementById(OVERLAY_ID)?.remove();
    document.getElementById(BADGE_ID)?.remove();
    document.getElementById(BANNER_ID)?.remove();
  }

  function onPointerMove(e) {
    if (!isInspectMode) return;
    const target = document.elementFromPoint(e.clientX, e.clientY);
    if (!target || target.id === OVERLAY_ID || target.id === BADGE_ID || target.id === BANNER_ID) return;

    hoveredElement = target;
    const rect = target.getBoundingClientRect();
    const overlay = document.getElementById(OVERLAY_ID);
    const badge = document.getElementById(BADGE_ID);

    if (overlay && badge) {
      overlay.style.display = "block";
      overlay.style.left = `${rect.left}px`;
      overlay.style.top = `${rect.top}px`;
      overlay.style.width = `${rect.width}px`;
      overlay.style.height = `${rect.height}px`;

      const tag = target.tagName.toLowerCase();
      let cls = "";
      if (target.className && typeof target.className === "string") {
        const parts = target.className.trim().split(/\s+/).filter(Boolean);
        if (parts.length > 0) cls = "." + parts.slice(0, 2).join(".");
      }
      badge.textContent = `${tag}${cls} (${Math.round(rect.width)} × ${Math.round(rect.height)})`;
      badge.style.display = "block";

      const badgeTop = rect.top - 28 < 10 ? rect.bottom + 6 : rect.top - 28;
      badge.style.left = `${Math.max(8, rect.left)}px`;
      badge.style.top = `${badgeTop}px`;
    }
  }

  async function onPointerClick(e) {
    if (!isInspectMode || !hoveredElement) return;
    e.preventDefault();
    e.stopPropagation();

    const target = hoveredElement;
    stopInspect();
    showToast("Extracting element and styles...", false, 2000);
    await serializeAndCopy(target, "element");
  }

  function onKeyDown(e) {
    if (e.key === "Escape" && isInspectMode) {
      e.preventDefault();
      stopInspect();
    }
  }

  function startInspect() {
    isInspectMode = true;
    createInspectUI();
    document.addEventListener("mousemove", onPointerMove, true);
    document.addEventListener("click", onPointerClick, true);
    document.addEventListener("keydown", onKeyDown, true);
  }

  function stopInspect() {
    isInspectMode = false;
    hoveredElement = null;
    document.removeEventListener("mousemove", onPointerMove, true);
    document.removeEventListener("click", onPointerClick, true);
    document.removeEventListener("keydown", onKeyDown, true);
    removeInspectUI();
  }

  async function triggerLazyLoad() {
    try {
      const lazyImgs = document.querySelectorAll('img[loading="lazy"]');
      for (const img of lazyImgs) {
        img.loading = "eager";
      }
    } catch {}

    const origWindowX = window.scrollX;
    const origWindowY = window.scrollY;
    const docHeight = Math.max(
      document.body?.scrollHeight || 0,
      document.documentElement?.scrollHeight || 0
    );
    const vh = window.innerHeight || 800;

    if (docHeight > vh * 1.2) {
      const step = Math.max(Math.round(vh * 0.75), 400);
      for (let y = 0; y < docHeight; y += step) {
        window.scrollTo(0, y);
        await new Promise((r) => setTimeout(r, 40));
      }
      window.scrollTo(0, docHeight);
      await new Promise((r) => setTimeout(r, 100));
      window.scrollTo(origWindowX, origWindowY);
      await new Promise((r) => setTimeout(r, 50));
    }

    try {
      const containers = Array.from(
        document.querySelectorAll("main, [role='main'], #root, #__next, .main-content")
      ).filter((el) => el.scrollHeight > el.clientHeight + 200);
      for (const container of containers) {
        const origTop = container.scrollTop;
        const sh = container.scrollHeight;
        const ch = container.clientHeight;
        const step = Math.max(Math.round(ch * 0.75), 300);
        for (let y = 0; y < sh; y += step) {
          container.scrollTop = y;
          await new Promise((r) => setTimeout(r, 30));
        }
        container.scrollTop = origTop;
      }
    } catch {}

    try {
      const images = Array.from(document.querySelectorAll("img"));
      const pendingImages = images.filter((img) => !img.complete && img.src);
      if (pendingImages.length > 0) {
        await Promise.race([
          Promise.all(
            pendingImages.slice(0, 30).map((img) =>
              img.decode
                ? img.decode().catch(() => {})
                : new Promise((r) => {
                    img.onload = img.onerror = r;
                  })
            )
          ),
          new Promise((r) => setTimeout(r, 600))
        ]);
      }
    } catch {}
  }

  function escapeHtmlText(value) {
    return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  function escapeStyleText(value) {
    return String(value).replace(/<\/(style)/gi, "<\\/$1");
  }

  async function buildHtmlEnvelope(bodyHtml, title, options = {}) {
    const styles = await globalThis.FishExt.collectStylesheets(document, options.shadowScopes || []);
    const bodyAttrs =
      options.bodyAttrs === undefined
        ? ' style="margin:0;padding:0;background:transparent;"'
        : options.bodyAttrs
          ? ` ${options.bodyAttrs}`
          : "";
    return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>${escapeHtmlText(title)}</title>
  <style>
    ${escapeStyleText(styles)}
  </style>
</head>
<body${bodyAttrs}>${bodyHtml}
</body>
</html>`;
  }

  async function captureEnvelope(targetNode, mode, title, maxChars) {
    const EXT = globalThis.FishExt;
    const run = async (inlineImages, budget) => {
      const captured = await EXT.serializeCapture(targetNode, {
        inlineStyles: mode === "element",
        inlineImages,
        budget
      });
      if (mode === "page") {
        const bodyAttrs = EXT.serializeElementAttributes(captured.clone);
        return buildHtmlEnvelope(captured.clone.innerHTML, title, {
          bodyAttrs,
          shadowScopes: captured.shadowScopes
        });
      }
      return buildHtmlEnvelope(captured.clone.outerHTML || captured.clone.innerHTML, title, {
        shadowScopes: captured.shadowScopes
      });
    };

    let html = await run(true, { remaining: INLINE_IMAGE_BUDGET_CHARS });
    if (html.length > maxChars) {
      html = await run(false, { remaining: 0 });
    }
    if (html.length > maxChars) {
      throw new Error(`Captured content exceeds FISH's import limit (${MAX_CLIPBOARD_CHARS} characters)`);
    }
    return html;
  }

  async function writeClipboardText(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (e) {
        console.warn("FISH: navigator.clipboard.writeText threw, falling back to execCommand:", e);
      }
    }

    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.style.cssText =
      "position:fixed;left:10px;top:10px;width:10px;height:10px;opacity:0.01;z-index:2147483647;";
    (document.body || document.documentElement).appendChild(textarea);
    textarea.focus();
    textarea.select();
    try {
      const ok = document.execCommand("copy");
      textarea.remove();
      if (ok) return true;
    } catch (e) {
      textarea.remove();
      throw e;
    }

    throw new Error("Clipboard copy was blocked by the browser. Please check tab focus or permissions.");
  }

  async function serializeAndCopy(targetNode, mode = "element") {
    try {
      const title = document.title || "Captured Webpage";
      const html = await captureEnvelope(targetNode, mode, title, MAX_CLIPBOARD_CHARS - 512);
      const payload = {
        format: "fish-html-clip",
        version: "0.1",
        mode,
        title: mode === "element" ? `${targetNode.tagName.toLowerCase()} · ${title}` : title,
        url: window.location.href,
        html
      };

      const text = JSON.stringify(payload);
      if (text.length > MAX_CLIPBOARD_CHARS) {
        throw new Error(`Captured page exceeds FISH's import limit (${MAX_CLIPBOARD_CHARS} characters)`);
      }
      await writeClipboardText(text);
      showToast(`Copied! Switch to FISH and press ⌘V to paste.`, false);
    } catch (err) {
      console.error("FISH Capture error:", err);
      showToast(`Capture failed: ${err.message || String(err)}`, true);
    }
  }

  globalThis.FishCapture = {
    serializeAndCopy,
    captureEnvelope,
    buildHtmlEnvelope
  };

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.action === "ping") {
      sendResponse({ status: "pong" });
      return true;
    }

    if (msg.action === "start-inspect") {
      startInspect();
      sendResponse({ status: "started" });
      return true;
    }

    if (msg.action === "capture-page") {
      (async () => {
        try {
          await triggerLazyLoad();
          const title = document.title || "Captured Page";
          const root = document.body || document.documentElement;
          const html = await captureEnvelope(root, "page", title, MAX_CLIPBOARD_CHARS - 1024);
          sendResponse({
            success: true,
            html,
            title,
            url: window.location.href
          });
        } catch (err) {
          console.error("FISH: Failed to capture page:", err);
          sendResponse({
            success: false,
            error: err.message || String(err)
          });
        }
      })();
      return true;
    }

    return false;
  });
})();
