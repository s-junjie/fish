const STYLE_ATTRIBUTE = "data-fish-plugin-styles";
const injected = new Set<string>();

export function injectPluginStyles(css: string, doc?: Document): void {
  const target = doc ?? (typeof document === "undefined" ? null : document);
  if (!target?.head || !css.trim() || injected.has(css)) return;

  const style = target.createElement("style");
  style.setAttribute(STYLE_ATTRIBUTE, "");
  style.textContent = css;
  target.head.appendChild(style);
  injected.add(css);
}
