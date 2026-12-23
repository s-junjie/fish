(function () {
  const EXT = (globalThis.FishExt = globalThis.FishExt || {});

  const SKIP_URL_RE = /^(?:data:|blob:|#|about:|javascript:|mailto:|tel:)/i;
  const MAX_CLIPBOARD_CHARS = 64000000;
  const INLINE_IMAGE_BUDGET_CHARS = 30000000;
  const MAX_REMOTE_TEXT_BYTES = 4 * 1024 * 1024;
  const AUTHORED_ATTRIBUTE = "data-fish-authored";
  const SHADOW_HOST_ATTRIBUTE = "data-fish-shadow";

  function trimUrl(raw) {
    return typeof raw === "string" ? raw.trim() : "";
  }

  function absoluteUrl(raw, base) {
    const value = trimUrl(raw);
    if (!value || SKIP_URL_RE.test(value)) return value;
    try {
      return new URL(value, base || document.baseURI || window.location.href).href;
    } catch {
      return value;
    }
  }

  function absolutizeCssUrls(css, base) {
    if (!css) return "";
    let out = String(css).replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^'")\s]+))\s*\)/gi, (match, dq, sq, bare) => {
      const raw = trimUrl(dq ?? sq ?? bare);
      if (!raw || raw.startsWith("#")) return match;
      const abs = absoluteUrl(raw, base);
      return `url("${abs.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}")`;
    });
    out = out.replace(/@import\s+(?:"([^"]+)"|'([^']+)')([^;]*);/gi, (match, dq, sq, rest) => {
      const abs = absoluteUrl(trimUrl(dq ?? sq), base);
      return `@import url("${abs}")${rest};`;
    });
    return out;
  }

  function extractLeadingImports(css) {
    const imports = [];
    let rest = String(css || "");
    for (;;) {
      rest = rest.replace(/^\s+/, "");
      if (rest.startsWith("/*")) {
        const end = rest.indexOf("*/");
        if (end < 0) break;
        rest = rest.slice(end + 2);
        continue;
      }
      const charset = /^@charset\s+[^;]+;/i.exec(rest);
      if (charset) {
        rest = rest.slice(charset[0].length);
        continue;
      }
      const layerStatement = /^@layer\s+[^;]+;/i.exec(rest);
      if (layerStatement) {
        imports.push(layerStatement[0].trim());
        rest = rest.slice(layerStatement[0].length);
        continue;
      }
      const imported =
        /^@import\s+(?:url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"\s]+))\s*\)|"([^"]*)"|'([^']*)')([^;]*);/i.exec(
          rest
        );
      if (!imported) break;
      imports.push(imported[0].trim());
      rest = rest.slice(imported[0].length);
    }
    return { imports, rest: rest.trim() };
  }

  function escapeHtmlText(value) {
    return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  function escapeStyleText(value) {
    return String(value).replace(/<\/(style)/gi, "<\\/$1");
  }

  function escapeAttributeValue(value) {
    return String(value).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  }

  function serializeElementAttributes(el, skipNames) {
    if (!el || !el.attributes) return "";
    const parts = [];
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name;
      if (/^on/i.test(name)) continue;
      if (skipNames && skipNames.has(name.toLowerCase())) continue;
      parts.push(`${name}="${escapeAttributeValue(attr.value)}"`);
    }
    return parts.join(" ");
  }

  function sendRuntimeMessage(message, timeoutMs) {
    return new Promise((resolve) => {
      let runtime = null;
      try {
        runtime = typeof chrome !== "undefined" && chrome.runtime ? chrome.runtime : null;
      } catch {
        runtime = null;
      }
      if (!runtime || typeof runtime.sendMessage !== "function") {
        resolve(null);
        return;
      }
      let settled = false;
      const done = (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      };
      const timer = setTimeout(() => done(null), timeoutMs || 12000);
      try {
        runtime.sendMessage(message, (response) => {
          let error = null;
          try {
            error = runtime.lastError || null;
          } catch {
            error = null;
          }
          done(error ? null : response);
        });
      } catch {
        done(null);
      }
    });
  }

  async function fetchRemoteTexts(urls) {
    const unique = Array.from(new Set((urls || []).filter((url) => /^https?:\/\//i.test(url))));
    const results = {};
    if (unique.length === 0) return results;
    const response = await sendRuntimeMessage({ action: "fetch-text", urls: unique }, 15000);
    if (response && response.results && typeof response.results === "object") {
      for (const url of unique) {
        if (typeof response.results[url] === "string") results[url] = response.results[url];
      }
    }
    const missing = unique.filter((url) => typeof results[url] !== "string");
    await Promise.all(
      missing.map(async (url) => {
        try {
          const resp = await fetch(url, { credentials: "omit", cache: "force-cache" });
          if (!resp.ok) return;
          const text = await resp.text();
          if (text && text.length <= MAX_REMOTE_TEXT_BYTES) results[url] = text;
        } catch {}
      })
    );
    return results;
  }

  function splitSelectors(selectorText) {
    const out = [];
    let current = "";
    let depth = 0;
    let quote = "";
    for (let i = 0; i < selectorText.length; i++) {
      const ch = selectorText[i];
      if (quote) {
        current += ch;
        if (ch === quote && selectorText[i - 1] !== "\\") quote = "";
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        current += ch;
        continue;
      }
      if (ch === "(" || ch === "[") depth += 1;
      else if (ch === ")" || ch === "]") depth = Math.max(0, depth - 1);
      if (ch === "," && depth === 0) {
        out.push(current.trim());
        current = "";
        continue;
      }
      current += ch;
    }
    if (current.trim()) out.push(current.trim());
    return out.filter(Boolean);
  }

  function selectorSpecificity(selector) {
    const plain = selector.replace(/:where\([^()]*\)/g, "");
    const ids = (plain.match(/#[\w-]+/g) ?? []).length;
    const classes = (plain.match(/\.[\w-]+|\[[^\]]+\]|(?<!:)::?[\w-]+(?!\()/g) ?? []).length;
    const types = (plain.match(/(?:^|[\s>+~,])[a-zA-Z][\w-]*/g) ?? []).length;
    return ids * 10000 + classes * 100 + types;
  }

  function rightmostCompoundKey(selector) {
    let depth = 0;
    let quote = "";
    let start = 0;
    for (let i = 0; i < selector.length; i++) {
      const ch = selector[i];
      if (quote) {
        if (ch === quote && selector[i - 1] !== "\\") quote = "";
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        continue;
      }
      if (ch === "(" || ch === "[") depth += 1;
      else if (ch === ")" || ch === "]") depth = Math.max(0, depth - 1);
      else if (depth === 0 && (ch === " " || ch === ">" || ch === "+" || ch === "~")) start = i + 1;
    }
    const compound = selector
      .slice(start)
      .replace(/:not\([^)]*\)|:is\([^)]*\)|:has\([^)]*\)/g, "")
      .replace(/::?[\w-]+(\([^)]*\))?/g, "");
    const keys = [];
    const id = /#([\w-]+)/.exec(compound);
    if (id) keys.push(`#${id[1]}`);
    for (const match of compound.matchAll(/\.([\w-]+)/g)) keys.push(`.${match[1]}`);
    const tag = /^([a-zA-Z][\w-]*)/.exec(compound);
    if (tag) keys.push(tag[1].toLowerCase());
    if (keys.length === 0) keys.push("*");
    return keys;
  }

  EXT.absoluteUrl = absoluteUrl;
  EXT.absolutizeCssUrls = absolutizeCssUrls;
  EXT.extractLeadingImports = extractLeadingImports;
  EXT.escapeHtmlText = escapeHtmlText;
  EXT.escapeStyleText = escapeStyleText;
  EXT.serializeElementAttributes = serializeElementAttributes;
  EXT.sendRuntimeMessage = sendRuntimeMessage;
  EXT.fetchRemoteTexts = fetchRemoteTexts;
  EXT.splitSelectors = splitSelectors;
  EXT.selectorSpecificity = selectorSpecificity;
  EXT.rightmostCompoundKey = rightmostCompoundKey;
  EXT.SKIP_URL_RE = SKIP_URL_RE;
  EXT.MAX_CLIPBOARD_CHARS = MAX_CLIPBOARD_CHARS;
  EXT.INLINE_IMAGE_BUDGET_CHARS = INLINE_IMAGE_BUDGET_CHARS;
  EXT.MAX_REMOTE_TEXT_BYTES = MAX_REMOTE_TEXT_BYTES;
  EXT.AUTHORED_ATTRIBUTE = AUTHORED_ATTRIBUTE;
  EXT.SHADOW_HOST_ATTRIBUTE = SHADOW_HOST_ATTRIBUTE;
})();
