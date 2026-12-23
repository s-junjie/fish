(function () {
  const EXT = (globalThis.FishExt = globalThis.FishExt || {});
  const {
    absoluteUrl,
    INLINE_IMAGE_BUDGET_CHARS,
    SHADOW_HOST_ATTRIBUTE,
    sendRuntimeMessage
  } = EXT;

  function isElement(node) {
    return Boolean(node) && node.nodeType === 1;
  }

  function cloneNodeExact(node, ctx, insideShadow = false) {
    if (!isElement(node)) return node.cloneNode(false);
    const tag = node.tagName.toLowerCase();
    if (insideShadow && (tag === "style" || tag === "link")) return null;
    const clone = node.cloneNode(false);
    ctx.pairs.push([node, clone]);
    const shadow = node.shadowRoot || null;
    if (shadow) {
      const hostId = `s${++ctx.shadowCounter}`;
      clone.setAttribute(SHADOW_HOST_ATTRIBUTE, hostId);
      ctx.shadowScopes.push({ root: shadow, hostId });
      for (const child of Array.from(shadow.childNodes)) {
        appendShadowChild(child, clone, node, ctx);
      }
      return clone;
    }
    for (const child of Array.from(node.childNodes)) {
      const childClone = cloneNodeExact(child, ctx, insideShadow);
      if (childClone) clone.appendChild(childClone);
    }
    return clone;
  }

  function appendShadowChild(node, parentClone, hostOrig, ctx) {
    if (isElement(node) && node.tagName.toLowerCase() === "slot") {
      let assigned = [];
      try {
        assigned = node.assignedNodes ? Array.from(node.assignedNodes({ flatten: true })) : [];
      } catch {
        assigned = [];
      }
      const source = assigned.length > 0 ? assigned : Array.from(node.childNodes);
      for (const child of source) {
        if (child === hostOrig) continue;
        const childClone = cloneNodeExact(child, ctx, true);
        if (childClone) parentClone.appendChild(childClone);
      }
      return;
    }
    const childClone = cloneNodeExact(node, ctx, true);
    if (childClone) parentClone.appendChild(childClone);
  }

  function inlineComputedStyles(origEl, cloneEl, isRoot) {
    if (!(origEl instanceof Element)) return;
    const cs = window.getComputedStyle(origEl);
    if (!cs) return;

    if (isRoot) {
      const rect = origEl.getBoundingClientRect();
      cloneEl.style.position = "relative";
      cloneEl.style.left = "0px";
      cloneEl.style.top = "0px";
      cloneEl.style.margin = "0px";
      cloneEl.style.width = `${Math.round(rect.width)}px`;
    }

    const styleMap = {};

    styleMap["color"] = cs.color;
    styleMap["font-family"] = cs.fontFamily;
    styleMap["font-size"] = cs.fontSize;
    styleMap["font-weight"] = cs.fontWeight;
    if (cs.fontStyle && cs.fontStyle !== "normal") styleMap["font-style"] = cs.fontStyle;
    if (cs.fontVariantNumeric && cs.fontVariantNumeric !== "normal") styleMap["font-variant-numeric"] = cs.fontVariantNumeric;
    if (cs.fontFeatureSettings && cs.fontFeatureSettings !== "normal") styleMap["font-feature-settings"] = cs.fontFeatureSettings;
    if (cs.fontVariationSettings && cs.fontVariationSettings !== "normal") styleMap["font-variation-settings"] = cs.fontVariationSettings;
    if (cs.lineHeight && cs.lineHeight !== "normal") styleMap["line-height"] = cs.lineHeight;
    if (cs.letterSpacing && cs.letterSpacing !== "normal") styleMap["letter-spacing"] = cs.letterSpacing;
    if (cs.wordSpacing && cs.wordSpacing !== "normal" && cs.wordSpacing !== "0px") styleMap["word-spacing"] = cs.wordSpacing;
    if (cs.textAlign) styleMap["text-align"] = cs.textAlign;
    if (cs.textTransform && cs.textTransform !== "none") styleMap["text-transform"] = cs.textTransform;
    if (cs.textIndent && cs.textIndent !== "0px") styleMap["text-indent"] = cs.textIndent;
    if (cs.textOverflow && cs.textOverflow !== "clip") styleMap["text-overflow"] = cs.textOverflow;
    if (cs.wordBreak && cs.wordBreak !== "normal") styleMap["word-break"] = cs.wordBreak;
    if (cs.overflowWrap && cs.overflowWrap !== "normal") styleMap["overflow-wrap"] = cs.overflowWrap;
    if (cs.direction && cs.direction !== "ltr") styleMap["direction"] = cs.direction;
    if (cs.textDecorationLine && cs.textDecorationLine !== "none") {
      styleMap["text-decoration-line"] = cs.textDecorationLine;
      styleMap["text-decoration-color"] = cs.textDecorationColor;
      styleMap["text-decoration-style"] = cs.textDecorationStyle;
      if (cs.textDecorationThickness && cs.textDecorationThickness !== "auto") {
        styleMap["text-decoration-thickness"] = cs.textDecorationThickness;
      }
      if (cs.textUnderlineOffset && cs.textUnderlineOffset !== "auto") {
        styleMap["text-underline-offset"] = cs.textUnderlineOffset;
      }
    }
    if (cs.whiteSpace && cs.whiteSpace !== "normal") styleMap["white-space"] = cs.whiteSpace;
    if (cs.textShadow && cs.textShadow !== "none") styleMap["text-shadow"] = cs.textShadow;
    if (cs.webkitTextStrokeWidth && cs.webkitTextStrokeWidth !== "0px") {
      styleMap["-webkit-text-stroke-width"] = cs.webkitTextStrokeWidth;
      styleMap["-webkit-text-stroke-color"] = cs.webkitTextStrokeColor;
    }
    if (cs.writingMode && cs.writingMode !== "horizontal-tb") styleMap["writing-mode"] = cs.writingMode;

    if (cs.backgroundColor && cs.backgroundColor !== "rgba(0, 0, 0, 0)" && cs.backgroundColor !== "transparent") {
      styleMap["background-color"] = cs.backgroundColor;
    }
    if (cs.backgroundImage && cs.backgroundImage !== "none") {
      styleMap["background-image"] = cs.backgroundImage;
      styleMap["background-size"] = cs.backgroundSize;
      styleMap["background-position"] = cs.backgroundPosition;
      styleMap["background-repeat"] = cs.backgroundRepeat;
      if (cs.backgroundClip && cs.backgroundClip !== "border-box") styleMap["background-clip"] = cs.backgroundClip;
      if (cs.webkitBackgroundClip && cs.webkitBackgroundClip !== "border-box" && cs.webkitBackgroundClip !== cs.backgroundClip) {
        styleMap["-webkit-background-clip"] = cs.webkitBackgroundClip;
      }
      if (cs.backgroundBlendMode && cs.backgroundBlendMode !== "normal") styleMap["background-blend-mode"] = cs.backgroundBlendMode;
      if (cs.backgroundOrigin && cs.backgroundOrigin !== "padding-box") styleMap["background-origin"] = cs.backgroundOrigin;
      if (cs.backgroundAttachment && cs.backgroundAttachment !== "scroll") styleMap["background-attachment"] = cs.backgroundAttachment;
    }
    if (cs.maskImage && cs.maskImage !== "none") {
      styleMap["mask-image"] = cs.maskImage;
      styleMap["mask-size"] = cs.maskSize;
      styleMap["mask-position"] = cs.maskPosition;
      styleMap["mask-repeat"] = cs.maskRepeat;
    }
    if (cs.clipPath && cs.clipPath !== "none") styleMap["clip-path"] = cs.clipPath;

    for (const side of ["top", "right", "bottom", "left"]) {
      const w = cs.getPropertyValue(`border-${side}-width`);
      const s = cs.getPropertyValue(`border-${side}-style`);
      const c = cs.getPropertyValue(`border-${side}-color`);
      if (parseFloat(w) > 0 && s !== "none" && s !== "hidden") {
        styleMap[`border-${side}-width`] = w;
        styleMap[`border-${side}-style`] = s;
        styleMap[`border-${side}-color`] = c;
      }
    }
    const hasRadius = (radius) => radius && radius !== "0px";
    if (hasRadius(cs.borderTopLeftRadius)) styleMap["border-top-left-radius"] = cs.borderTopLeftRadius;
    if (hasRadius(cs.borderTopRightRadius)) styleMap["border-top-right-radius"] = cs.borderTopRightRadius;
    if (hasRadius(cs.borderBottomRightRadius)) styleMap["border-bottom-right-radius"] = cs.borderBottomRightRadius;
    if (hasRadius(cs.borderBottomLeftRadius)) styleMap["border-bottom-left-radius"] = cs.borderBottomLeftRadius;
    if (cs.borderImageSource && cs.borderImageSource !== "none") {
      styleMap["border-image-source"] = cs.borderImageSource;
      styleMap["border-image-slice"] = cs.borderImageSlice;
      styleMap["border-image-width"] = cs.borderImageWidth;
      styleMap["border-image-outset"] = cs.borderImageOutset;
      styleMap["border-image-repeat"] = cs.borderImageRepeat;
    }
    if (cs.borderCollapse && cs.borderCollapse !== "separate") styleMap["border-collapse"] = cs.borderCollapse;
    if (cs.borderSpacing && cs.borderSpacing !== "0px 0px") styleMap["border-spacing"] = cs.borderSpacing;

    styleMap["box-sizing"] = cs.boxSizing || "border-box";
    styleMap["display"] = cs.display;
    if (cs.aspectRatio && cs.aspectRatio !== "auto") styleMap["aspect-ratio"] = cs.aspectRatio;

    for (const side of ["top", "right", "bottom", "left"]) {
      const padding = cs.getPropertyValue(`padding-${side}`);
      if (padding && padding !== "0px") styleMap[`padding-${side}`] = padding;
    }

    if (!isRoot) {
      for (const side of ["top", "right", "bottom", "left"]) {
        const margin = cs.getPropertyValue(`margin-${side}`);
        if (margin && margin !== "0px") styleMap[`margin-${side}`] = margin;
      }
    }

    const isFlex = cs.display.includes("flex");
    const isGrid = cs.display.includes("grid");
    if (isFlex || isGrid) {
      if (cs.gap && cs.gap !== "normal" && cs.gap !== "0px") styleMap["gap"] = cs.gap;
      if (cs.rowGap && cs.rowGap !== "normal" && cs.rowGap !== "0px") styleMap["row-gap"] = cs.rowGap;
      if (cs.columnGap && cs.columnGap !== "normal" && cs.columnGap !== "0px") styleMap["column-gap"] = cs.columnGap;
      if (cs.justifyContent && cs.justifyContent !== "normal") styleMap["justify-content"] = cs.justifyContent;
      if (cs.alignItems && cs.alignItems !== "normal") styleMap["align-items"] = cs.alignItems;
      if (cs.alignContent && cs.alignContent !== "normal") styleMap["align-content"] = cs.alignContent;
    }
    if (isFlex) {
      if (cs.flexDirection && cs.flexDirection !== "row") styleMap["flex-direction"] = cs.flexDirection;
      if (cs.flexWrap && cs.flexWrap !== "nowrap") styleMap["flex-wrap"] = cs.flexWrap;
    }
    if (isGrid) {
      if (cs.gridTemplateColumns && cs.gridTemplateColumns !== "none") styleMap["grid-template-columns"] = cs.gridTemplateColumns;
      if (cs.gridTemplateRows && cs.gridTemplateRows !== "none") styleMap["grid-template-rows"] = cs.gridTemplateRows;
      if (cs.gridAutoRows && cs.gridAutoRows !== "auto") styleMap["grid-auto-rows"] = cs.gridAutoRows;
    }

    if (cs.flexGrow && cs.flexGrow !== "0") styleMap["flex-grow"] = cs.flexGrow;
    if (cs.flexShrink && cs.flexShrink !== "1") styleMap["flex-shrink"] = cs.flexShrink;
    if (cs.flexBasis && cs.flexBasis !== "auto") styleMap["flex-basis"] = cs.flexBasis;
    if (cs.alignSelf && cs.alignSelf !== "auto") styleMap["align-self"] = cs.alignSelf;
    if (cs.objectFit && cs.objectFit !== "fill") styleMap["object-fit"] = cs.objectFit;
    if (cs.objectPosition && cs.objectPosition !== "50% 50%") styleMap["object-position"] = cs.objectPosition;

    if (cs.boxShadow && cs.boxShadow !== "none") styleMap["box-shadow"] = cs.boxShadow;
    if (cs.opacity && cs.opacity !== "1") styleMap["opacity"] = cs.opacity;
    if (cs.filter && cs.filter !== "none") styleMap["filter"] = cs.filter;
    if (cs.backdropFilter && cs.backdropFilter !== "none") styleMap["backdrop-filter"] = cs.backdropFilter;
    if (cs.mixBlendMode && cs.mixBlendMode !== "normal") styleMap["mix-blend-mode"] = cs.mixBlendMode;
    if (cs.overflow && cs.overflow !== "visible") styleMap["overflow"] = cs.overflow;
    if (cs.overflowX && cs.overflowX !== "visible") styleMap["overflow-x"] = cs.overflowX;
    if (cs.overflowY && cs.overflowY !== "visible") styleMap["overflow-y"] = cs.overflowY;

    if (cs.outlineStyle && cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0) {
      styleMap["outline-width"] = cs.outlineWidth;
      styleMap["outline-style"] = cs.outlineStyle;
      styleMap["outline-color"] = cs.outlineColor;
      if (cs.outlineOffset && cs.outlineOffset !== "0px") styleMap["outline-offset"] = cs.outlineOffset;
    }

    if (cs.transform && cs.transform !== "none") {
      styleMap["transform"] = cs.transform;
      styleMap["transform-origin"] = cs.transformOrigin;
    }

    if (origEl instanceof SVGElement) {
      if (cs.fill && cs.fill !== "none") styleMap["fill"] = cs.fill;
      if (cs.stroke && cs.stroke !== "none") styleMap["stroke"] = cs.stroke;
      if (cs.strokeWidth) styleMap["stroke-width"] = cs.strokeWidth;
    }

    for (const [prop, val] of Object.entries(styleMap)) {
      try {
        cloneEl.style.setProperty(prop, val);
      } catch {}
    }
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  }

  async function inlineImages(urls, budget) {
    const result = {};
    if (!Array.isArray(urls) || urls.length === 0) return result;
    const remainingBudget = budget || { remaining: INLINE_IMAGE_BUDGET_CHARS };

    const accept = (url, dataUrl) => {
      if (typeof dataUrl !== "string" || !dataUrl) return;
      if (dataUrl.length > remainingBudget.remaining) return;
      remainingBudget.remaining -= dataUrl.length;
      result[url] = dataUrl;
    };

    const needFetch = [];
    for (const raw of urls) {
      if (!raw || typeof raw !== "string") continue;
      const url = raw.trim();
      if (!url) continue;
      if (url.startsWith("data:")) {
        result[url] = url;
        continue;
      }
      if (url.startsWith("blob:")) {
        try {
          const resp = await fetch(url);
          if (resp.ok) accept(url, await blobToDataUrl(await resp.blob()));
        } catch {}
        continue;
      }
      if (/^https?:\/\//i.test(url)) needFetch.push(url);
    }

    if (needFetch.length === 0 || remainingBudget.remaining <= 0) return result;
    const uniqueHttp = Array.from(new Set(needFetch));

    const response = await sendRuntimeMessage(
      { action: "inline-images", urls: uniqueHttp },
      15000
    );
    if (response && response.success && response.results) {
      for (const url of uniqueHttp) {
        if (typeof response.results[url] === "string") accept(url, response.results[url]);
      }
    }

    const remaining = uniqueHttp.filter((url) => !result[url] && remainingBudget.remaining > 0);
    await Promise.all(
      remaining.map(async (url) => {
        try {
          const resp = await fetch(url, { cache: "force-cache" });
          if (!resp.ok) return;
          const dataUrl = await blobToDataUrl(await resp.blob());
          accept(url, dataUrl);
        } catch {}
      })
    );
    return result;
  }

  async function serializeCapture(node, options = {}) {
    const opts = {
      inlineStyles: Boolean(options.inlineStyles),
      inlineImages: options.inlineImages !== false,
      budget: options.budget || { remaining: INLINE_IMAGE_BUDGET_CHARS },
      collectSvgDefs: options.collectSvgDefs !== false,
      authoredIndex: options.authoredIndex
    };
    const ctx = { pairs: [], shadowScopes: [], shadowCounter: 0 };
    let clone = cloneNodeExact(node, ctx);
    const pairs = ctx.pairs;

    const canvasSwaps = [];
    for (const [origEl, cloneEl] of pairs) {
      if (origEl.tagName !== "CANVAS") continue;
      try {
        const dataUrl = origEl.toDataURL();
        if (dataUrl && dataUrl.length > 20) {
          const img = document.createElement("img");
          img.src = dataUrl;
          img.className = origEl.className;
          canvasSwaps.push({ from: cloneEl, to: img });
        }
      } catch {}
    }

    let authoredIndex = opts.authoredIndex;
    const inlinedEls = new Set();
    for (const [origEl, cloneEl] of pairs) {
      const rootNode = origEl.getRootNode ? origEl.getRootNode() : null;
      const inShadow = Boolean(rootNode && rootNode.host);
      const shouldInline = opts.inlineStyles || inShadow;
      if (!shouldInline) continue;
      inlineComputedStyles(origEl, cloneEl, origEl === node);
      inlinedEls.add(origEl);
      if (authoredIndex === undefined && EXT.buildAuthoredIndex) authoredIndex = EXT.buildAuthoredIndex();
      if (authoredIndex && EXT.attachAuthored) EXT.attachAuthored(origEl, cloneEl, authoredIndex);
    }

    const urlsToInline = new Set();
    const imageEntries = [];
    for (const [origEl, cloneEl] of pairs) {
      const tag = origEl.tagName;
      if (tag === "IMG") {
        const raw =
          origEl.currentSrc ||
          origEl.src ||
          origEl.getAttribute("src") ||
          origEl.getAttribute("data-src") ||
          origEl.getAttribute("data-original") ||
          "";
        const resolved = absoluteUrl(raw, document.baseURI);
        if (resolved) {
          urlsToInline.add(resolved);
          imageEntries.push({ cloneEl, type: "img", rawUrl: resolved });
        }
      }

      if (tag === "IMAGE" || tag === "image") {
        const raw =
          origEl.getAttribute("href") ||
          origEl.getAttribute("xlink:href") ||
          cloneEl.getAttribute("href") ||
          cloneEl.getAttribute("xlink:href") ||
          "";
        const resolved = absoluteUrl(raw, document.baseURI);
        if (resolved) {
          urlsToInline.add(resolved);
          imageEntries.push({ cloneEl, type: "svg-image", rawUrl: resolved });
        }
      }

      try {
        const csBg = window.getComputedStyle(origEl).backgroundImage;
        if (csBg && csBg !== "none" && csBg.includes("url(")) {
          for (const match of csBg.matchAll(/url\((["']?)([^"')]+)\1\)/g)) {
            const bgUrl = absoluteUrl(match[2], document.baseURI);
            if (bgUrl) urlsToInline.add(bgUrl);
          }
          imageEntries.push({ cloneEl, type: "bg", csBg });
        }
      } catch {}

      if (tag === "A") {
        try {
          const href = cloneEl.getAttribute("href");
          if (href && !href.startsWith("#") && !href.startsWith("javascript:")) {
            cloneEl.setAttribute("href", absoluteUrl(href, document.baseURI));
          }
        } catch {}
      }
    }

    const urlMap =
      opts.inlineImages && urlsToInline.size > 0 && opts.budget.remaining > 0
        ? await inlineImages(Array.from(urlsToInline), opts.budget)
        : {};

    for (const entry of imageEntries) {
      const { cloneEl, type, rawUrl, csBg } = entry;
      if (type === "img") {
        const inlined = urlMap[rawUrl];
        if (inlined) {
          cloneEl.src = inlined;
          cloneEl.setAttribute("src", inlined);
        } else if (rawUrl) {
          cloneEl.src = rawUrl;
          cloneEl.setAttribute("src", rawUrl);
        }
        cloneEl.removeAttribute("srcset");
        cloneEl.removeAttribute("loading");
        const picture = cloneEl.closest ? cloneEl.closest("picture") : null;
        if (picture) {
          for (const source of Array.from(picture.querySelectorAll("source"))) source.remove();
        }
      } else if (type === "svg-image") {
        const inlined = urlMap[rawUrl];
        if (inlined) {
          cloneEl.setAttribute("href", inlined);
          if (cloneEl.hasAttribute("xlink:href")) cloneEl.setAttribute("xlink:href", inlined);
        } else if (rawUrl) {
          cloneEl.setAttribute("href", rawUrl);
        }
      } else if (type === "bg" && csBg) {
        let nextBg = csBg;
        for (const match of csBg.matchAll(/url\((["']?)([^"')]+)\1\)/g)) {
          const bgUrl = absoluteUrl(match[2], document.baseURI);
          const inlined = urlMap[bgUrl];
          if (inlined) nextBg = nextBg.replaceAll(match[0], `url("${inlined}")`);
        }
        if (nextBg !== csBg) cloneEl.style.backgroundImage = nextBg;
      }
    }

    for (const swap of canvasSwaps) {
      const style = swap.from.getAttribute("style");
      if (style) swap.to.setAttribute("style", style);
      if (swap.from === clone) clone = swap.to;
      else if (swap.from.replaceWith) swap.from.replaceWith(swap.to);
    }

    if (opts.collectSvgDefs && EXT.collectSvgDefs) {
      try {
        await EXT.collectSvgDefs(clone);
      } catch {}
    }

    return { clone, shadowScopes: ctx.shadowScopes };
  }

  EXT.inlineComputedStyles = inlineComputedStyles;
  EXT.inlineImages = inlineImages;
  EXT.serializeCapture = serializeCapture;
  EXT.blobToDataUrl = blobToDataUrl;
})();
