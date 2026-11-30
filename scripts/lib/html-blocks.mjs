function indexOfClosingTag(html, name, from) {
  const needle = `</${name}`;
  const last = html.length - needle.length;
  for (let i = from; i <= last; i++) {
    if (html.charCodeAt(i) !== 60) continue;
    let match = true;
    for (let k = 1; k < needle.length; k++) {
      let code = html.charCodeAt(i + k);
      if (code >= 65 && code <= 90) code += 32;
      if (code !== needle.charCodeAt(k)) {
        match = false;
        break;
      }
    }
    if (match) return i;
  }
  return -1;
}

export function* scanElements(html) {
  let pos = 0;
  while (pos < html.length) {
    const open = html.indexOf("<", pos);
    if (open < 0) return;
    if (html.startsWith("<!--", open)) {
      const end = html.indexOf("-->", open + 4);
      pos = end < 0 ? html.length : end + 3;
      continue;
    }
    const name = /^<(script|style)\b/i.exec(html.slice(open, open + 8));
    if (!name) {
      pos = open + 1;
      continue;
    }
    let cursor = open + name[0].length;
    let quote = null;
    for (; cursor < html.length; cursor++) {
      const ch = html[cursor];
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") quote = ch;
      else if (ch === ">") break;
    }
    const attrText = html.slice(open + name[0].length, cursor);
    const close = indexOfClosingTag(html, name[1].toLowerCase(), cursor);
    if (close < 0) return;
    const bodyEnd = html.indexOf(">", close);
    if (bodyEnd < 0) return;
    yield {
      tag: name[1].toLowerCase(),
      attrs: attrText,
      attr: (key) => new RegExp(`\\b${key}\\s*=\\s*"([^"]*)"`).exec(attrText)?.[1] ?? "",
      id: /\bid\s*=\s*"([^"]*)"/.exec(attrText)?.[1] ?? "",
      start: open,
      end: bodyEnd + 1,
      text: html.slice(cursor + 1, close)
    };
    pos = bodyEnd + 1;
  }
}

export function blockById(html, id) {
  return [...scanElements(html)].find((el) => el.tag === "script" && el.id === id);
}
