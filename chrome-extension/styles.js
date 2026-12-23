(function () {
  const EXT = (globalThis.FishExt = globalThis.FishExt || {});
  const { absolutizeCssUrls, extractLeadingImports, fetchRemoteTexts, SHADOW_HOST_ATTRIBUTE } = EXT;

  function translateShadowCss(css, hostId) {
    const host = `[${SHADOW_HOST_ATTRIBUTE}="${hostId}"]`;
    return String(css)
      .replace(/:host-context\([^)]*\)/g, host)
      .replace(/:host\(([^)]*)\)/g, (_match, selector) => host + selector.trim())
      .replace(/:host\b/g, host)
      .replace(/::slotted\(([^)]*)\)/g, (_match, selector) => `${host} ${selector.trim()}`);
  }

  function readableSheet(sheet) {
    try {
      const rules = sheet.cssRules;
      return rules || null;
    } catch {
      return null;
    }
  }

  function serializeRules(rules, base, imports) {
    const chunks = [];
    for (const rule of Array.from(rules)) {
      if (!rule) continue;
      if (rule.type === 3) {
        imports.push(absolutizeCssUrls(rule.cssText, base).trim());
        continue;
      }
      const text = rule.cssText;
      if (!text) continue;
      chunks.push(absolutizeCssUrls(text, base));
    }
    return chunks.join("\n");
  }

  function mediaOf(sheet) {
    const media = sheet && sheet.media && sheet.media.mediaText ? sheet.media.mediaText.trim() : "";
    return media && media.toLowerCase() !== "all" ? media : "";
  }

  function withMedia(line, media) {
    if (!media || !line.startsWith("@import")) return line;
    return line.replace(/;\s*$/, ` ${media};`);
  }

  async function processSheets(sheets, fallbackBase, transformCss) {
    const entries = [];
    for (const sheet of sheets) {
      if (!sheet || sheet.disabled) continue;
      const base = sheet.href || fallbackBase;
      entries.push({ sheet, base, media: mediaOf(sheet), rules: readableSheet(sheet) });
    }

    const remoteHrefs = entries
      .filter((entry) => !entry.rules && /^https?:\/\//i.test(entry.base || ""))
      .map((entry) => entry.base);
    const remoteTexts = remoteHrefs.length > 0 ? await fetchRemoteTexts(remoteHrefs) : {};

    const imports = [];
    const blocks = [];
    const applyTransform = (css) => (transformCss ? transformCss(css) : css);

    for (const entry of entries) {
      let css = "";
      if (entry.rules) {
        css = serializeRules(entry.rules, entry.base, imports);
      } else if (entry.sheet.href) {
        const href = entry.base;
        const text = remoteTexts[href];
        if (typeof text === "string") {
          const split = extractLeadingImports(absolutizeCssUrls(text, entry.base));
          for (const line of split.imports) {
            imports.push(withMedia(line, entry.media));
          }
          css = split.rest;
        } else {
          imports.push(`@import url("${href}")${entry.media ? ` ${entry.media}` : ""};`);
        }
      }
      if (!css) continue;
      if (transformCss) css = applyTransform(css);
      if (entry.media) css = `@media ${entry.media} {\n${css}\n}`;
      blocks.push(css);
    }

    return { imports, blocks };
  }

  function documentSheets(doc) {
    const sheets = [];
    for (const sheet of Array.from(doc.styleSheets || [])) sheets.push(sheet);
    for (const sheet of Array.from(doc.adoptedStyleSheets || [])) sheets.push(sheet);
    return sheets;
  }

  function shadowSheets(root) {
    const sheets = [];
    for (const style of Array.from(root.querySelectorAll("style"))) {
      if (style.sheet) sheets.push(style.sheet);
    }
    for (const sheet of Array.from(root.adoptedStyleSheets || [])) sheets.push(sheet);
    return sheets;
  }

  async function collectStylesheets(doc, shadowScopes) {
    const base = doc.baseURI || window.location.href;
    const imports = [];
    const blocks = [];

    const main = await processSheets(documentSheets(doc), base, null);
    imports.push(...main.imports);
    blocks.push(...main.blocks);

    for (const scope of shadowScopes || []) {
      if (!scope || !scope.root) continue;
      const scoped = await processSheets(shadowSheets(scope.root), base, (css) =>
        translateShadowCss(css, scope.hostId)
      );
      imports.push(...scoped.imports);
      blocks.push(...scoped.blocks);
    }

    return [...imports, ...blocks].filter(Boolean).join("\n");
  }

  EXT.collectStylesheets = collectStylesheets;
  EXT.translateShadowCss = translateShadowCss;
})();
