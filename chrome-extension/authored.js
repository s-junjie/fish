(function () {
  const EXT = (globalThis.FishExt = globalThis.FishExt || {});
  const { splitSelectors, selectorSpecificity, rightmostCompoundKey, AUTHORED_ATTRIBUTE } = EXT;

  const ALWAYS_AUTHORED = new Set([
    "line-height",
    "grid-template-columns",
    "grid-template-rows",
    "grid-auto-rows"
  ]);

  function isRelevant(property, value) {
    if (!value) return false;
    return ALWAYS_AUTHORED.has(property) || property.startsWith("--") || value.includes("var(");
  }

  function conditionMatches(rule) {
    const type = rule.type;
    if (type !== 4 && type !== 12) return true;
    const condition = rule.conditionText;
    if (typeof condition !== "string") return true;
    try {
      if (type === 4) return window.matchMedia(condition).matches;
      return typeof CSS !== "undefined" && CSS.supports(condition);
    } catch {
      return false;
    }
  }

  function buildAuthoredIndex() {
    const byKey = new Map();
    let order = 0;

    const addRule = (rule) => {
      const decls = [];
      const style = rule.style;
      if (!style || typeof style.length !== "number") return;
      for (let i = 0; i < style.length; i++) {
        const property = style[i];
        const value = style.getPropertyValue(property);
        if (!isRelevant(property, value)) continue;
        decls.push({ property, value: value.trim(), important: style.getPropertyPriority(property) === "important" });
      }
      if (decls.length === 0) return;
      order += 1;
      for (const selector of splitSelectors(rule.selectorText || "")) {
        if (!selector || selector.includes("::")) continue;
        const entry = {
          selector,
          decls,
          specificity: selectorSpecificity(selector),
          order
        };
        for (const key of rightmostCompoundKey(selector)) {
          const list = byKey.get(key);
          if (list) list.push(entry);
          else byKey.set(key, [entry]);
        }
      }
    };

    const visit = (rules) => {
      for (const rule of Array.from(rules || [])) {
        if (!rule) continue;
        if (typeof rule.selectorText === "string") {
          addRule(rule);
          continue;
        }
        if (!rule.cssRules) continue;
        if (!conditionMatches(rule)) continue;
        visit(rule.cssRules);
      }
    };

    const sheets = [];
    for (const sheet of Array.from(document.styleSheets || [])) sheets.push(sheet);
    for (const sheet of Array.from(document.adoptedStyleSheets || [])) sheets.push(sheet);
    for (const sheet of sheets) {
      if (!sheet || sheet.disabled) continue;
      try {
        visit(sheet.cssRules);
      } catch {}
    }
    return { byKey };
  }

  function candidatesFor(el, index) {
    const keys = ["*"];
    const tag = el.tagName ? el.tagName.toLowerCase() : "";
    if (tag) keys.push(tag);
    if (el.id) keys.push(`#${el.id}`);
    if (el.classList) {
      for (const cls of Array.from(el.classList)) keys.push(`.${cls}`);
    } else if (typeof el.className === "string" && el.className) {
      for (const cls of el.className.split(/\s+/)) if (cls) keys.push(`.${cls}`);
    }
    const rules = [];
    const seen = new Set();
    for (const key of keys) {
      const list = index.byKey.get(key);
      if (!list) continue;
      for (const rule of list) {
        if (seen.has(rule)) continue;
        seen.add(rule);
        rules.push(rule);
      }
    }
    return rules;
  }

  function collectAuthored(el, index) {
    const winners = new Map();
    const consider = (property, value, important, score) => {
      if (!isRelevant(property, value)) return;
      const finalScore = score + (important ? 5e12 : 0);
      const prev = winners.get(property);
      if (prev && prev.score > finalScore) return;
      winners.set(property, { value: value.trim(), score: finalScore });
    };

    if (el.style && typeof el.style.length === "number") {
      for (let i = 0; i < el.style.length; i++) {
        const property = el.style[i];
        const value = el.style.getPropertyValue(property);
        consider(property, value, el.style.getPropertyPriority(property) === "important", 1e12 + i);
      }
    }

    for (const rule of candidatesFor(el, index)) {
      let matches = false;
      try {
        matches = el.matches(rule.selector);
      } catch {
        matches = false;
      }
      if (!matches) continue;
      const score = rule.specificity * 100000 + rule.order;
      for (const decl of rule.decls) {
        consider(decl.property, decl.value, decl.important, score);
      }
    }

    if (winners.size === 0) return null;
    const out = {};
    for (const [property, entry] of winners) out[property] = entry.value;
    return out;
  }

  function attachAuthored(el, cloneEl, index) {
    if (!index) return;
    const authored = collectAuthored(el, index);
    if (!authored) return;
    cloneEl.setAttribute(AUTHORED_ATTRIBUTE, JSON.stringify(authored));
  }

  EXT.buildAuthoredIndex = buildAuthoredIndex;
  EXT.collectAuthored = collectAuthored;
  EXT.attachAuthored = attachAuthored;
})();
