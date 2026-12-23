(function () {
  const EXT = (globalThis.FishExt = globalThis.FishExt || {});
  const { absoluteUrl, fetchRemoteTexts } = EXT;

  const URL_FN_RE = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"'\s]+))\s*\)/gi;

  function parseRef(raw, base) {
    const value = typeof raw === "string" ? raw.trim() : "";
    if (!value) return null;
    if (value.startsWith("#")) {
      const id = value.slice(1);
      return id ? { kind: "internal", id } : null;
    }
    const hash = value.indexOf("#");
    if (hash <= 0) return null;
    const refBase = value.slice(0, hash);
    const id = value.slice(hash + 1);
    if (!id || /^data:/i.test(refBase)) return null;
    const url = absoluteUrl(refBase, base);
    if (!/^https?:\/\//i.test(url)) return null;
    return { kind: "external", url, id };
  }

  function pushRef(refs, ref) {
    if (ref.kind === "internal") refs.internal.add(ref.id);
    else refs.external.set(`${ref.url}#${ref.id}`, ref);
  }

  function scanElement(el, base, refs) {
    if (!el || el.nodeType !== 1) return;
    for (const attr of Array.from(el.attributes || [])) {
      if (/^on/i.test(attr.name)) continue;
      const name = attr.name.toLowerCase();
      if (name === "href" || name === "xlink:href") {
        const ref = parseRef(attr.value, base);
        if (ref) pushRef(refs, ref);
        continue;
      }
      if (!attr.value || !attr.value.includes("url(")) continue;
      for (const match of attr.value.matchAll(URL_FN_RE)) {
        const ref = parseRef(match[1] ?? match[2] ?? match[3], base);
        if (ref) pushRef(refs, ref);
      }
    }
  }

  function scanTree(root, base, refs) {
    const elements = [root];
    if (root && root.querySelectorAll) elements.push(...Array.from(root.querySelectorAll("*")));
    for (const el of elements) scanElement(el, base, refs);
  }

  function sanitizeNode(node) {
    if (!node || node.nodeType !== 1) return;
    if (node.tagName && node.tagName.toLowerCase() === "script") {
      node.remove();
      return;
    }
    for (const attr of Array.from(node.attributes || [])) {
      if (/^on/i.test(attr.name)) node.removeAttribute(attr.name);
    }
    for (const child of Array.from(node.children || [])) sanitizeNode(child);
  }

  function payloadIds(root) {
    const ids = new Set();
    if (root.id) ids.add(root.id);
    if (root.querySelectorAll) {
      for (const el of Array.from(root.querySelectorAll("[id]"))) ids.add(el.id);
    }
    return ids;
  }

  function uniqueId(baseId, ids) {
    let candidate = baseId;
    let n = 1;
    while (ids.has(candidate)) {
      candidate = `${baseId}__fish${n}`;
      n += 1;
    }
    ids.add(candidate);
    return candidate;
  }

  function serializeNode(node) {
    if (!node) return "";
    return node.outerHTML || new XMLSerializer().serializeToString(node);
  }

  async function collectSvgDefs(cloneRoot) {
    const refs = { internal: new Set(), external: new Map() };
    scanTree(cloneRoot, document.baseURI, refs);

    const ids = payloadIds(cloneRoot);
    const defs = [];
    const externalTargets = new Map();
    const seenInternal = new Set();

    const addMainInternal = (id) => {
      if (!id || seenInternal.has(id)) return;
      seenInternal.add(id);
      const target = document.getElementById(id);
      if (!target) return;
      if (cloneRoot.contains && cloneRoot.contains(target)) return;
      const node = target.cloneNode(true);
      sanitizeNode(node);
      ids.add(id);
      const html = serializeNode(node);
      if (html) defs.push(html);
      const nested = { internal: new Set(), external: new Map() };
      scanTree(node, document.baseURI, nested);
      for (const nestedId of nested.internal) addMainInternal(nestedId);
      for (const [key, ref] of nested.external) {
        if (!refs.external.has(key)) refs.external.set(key, ref);
      }
    };

    for (const id of Array.from(refs.internal)) addMainInternal(id);

    const xmlDocs = new Map();
    const visitedExternal = new Set();

    const resolveExternal = async (ref) => {
      const key = `${ref.url}#${ref.id}`;
      if (visitedExternal.has(key)) return;
      visitedExternal.add(key);

      let xmlDoc = xmlDocs.get(ref.url);
      if (xmlDoc === undefined) {
        const texts = await fetchRemoteTexts([ref.url]);
        const text = texts[ref.url];
        xmlDoc = null;
        if (typeof text === "string") {
          const parsed = new DOMParser().parseFromString(text, "image/svg+xml");
          if (!parsed.querySelector("parsererror")) xmlDoc = parsed;
        }
        xmlDocs.set(ref.url, xmlDoc);
      }
      if (!xmlDoc) return;

      const target = xmlDoc.getElementById ? xmlDoc.getElementById(ref.id) : null;
      if (!target) return;
      const node = document.importNode(target, true);
      sanitizeNode(node);
      const mapped = ids.has(ref.id) ? uniqueId(ref.id, ids) : (ids.add(ref.id), ref.id);
      node.setAttribute("id", mapped);
      const html = serializeNode(node);
      if (html) defs.push(html);
      externalTargets.set(key, `#${mapped}`);

      const nested = { internal: new Set(), external: new Map() };
      scanTree(node, ref.url, nested);
      for (const nestedId of nested.internal) {
        await resolveExternal({ kind: "external", url: ref.url, id: nestedId });
      }
      for (const nestedRef of nested.external.values()) {
        await resolveExternal(nestedRef);
      }
    };

    for (const ref of Array.from(refs.external.values())) await resolveExternal(ref);

    const uses = [];
    if (cloneRoot.tagName && cloneRoot.tagName.toLowerCase() === "use") uses.push(cloneRoot);
    if (cloneRoot.querySelectorAll) uses.push(...Array.from(cloneRoot.querySelectorAll("use")));
    for (const use of uses) {
      for (const attrName of ["href", "xlink:href"]) {
        const raw = use.getAttribute(attrName);
        if (!raw || raw.trim().startsWith("#")) continue;
        const ref = parseRef(raw, document.baseURI);
        if (!ref || ref.kind !== "external") continue;
        const target = externalTargets.get(`${ref.url}#${ref.id}`);
        if (target) use.setAttribute(attrName, target);
      }
    }

    if (defs.length > 0) {
      const markup = defs.join("");
      const svgs = [];
      if (cloneRoot.tagName && cloneRoot.tagName.toLowerCase() === "svg") svgs.push(cloneRoot);
      if (cloneRoot.querySelectorAll) {
        for (const svg of Array.from(cloneRoot.querySelectorAll("svg"))) {
          if (svg.parentElement && svg.parentElement.closest("svg")) continue;
          svgs.push(svg);
        }
      }
      for (const svg of svgs) {
        const refsInSvg = { internal: new Set(), external: new Map() };
        scanTree(svg, document.baseURI, refsInSvg);
        if (refsInSvg.internal.size === 0 && refsInSvg.external.size === 0) continue;
        const template = document.createElement("template");
        template.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg"><defs>${markup}</defs></svg>`;
        const defsEl = template.content.querySelector("defs");
        if (!defsEl) continue;
        svg.insertBefore(document.importNode(defsEl, true), svg.firstChild);
      }
    }

    return { externalTargets };
  }

  EXT.collectSvgDefs = collectSvgDefs;
  EXT.parseSvgRef = parseRef;
})();
