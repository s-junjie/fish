// The document surface `capturePristine` and the write path touch, without a DOM.
//
// The clone is the point, not a detail: `capturePristine` serialises a filtered
// clone so the shell's injected `<style>` and `<script>` never reach a saved file.
// A fake carrying only `outerHTML` would let that regress silently, so every stub
// in this file hands back a documentElement that can be cloned and swept.

const PAYLOAD_IDS = ["design-doc", "fish-assets", "fish-comments"];

interface ShellState {
  html: string;
}

function payloadNode(state: ShellState, id: string) {
  const pattern = new RegExp(`<script\\s+id=["']${id}["'][^>]*>[\\s\\S]*?<\\/script>`, "i");
  const match = pattern.exec(state.html);
  if (!match) return null;
  const at = match.index;
  const end = match.index + match[0].length;
  return {
    set outerHTML(value: string) {
      state.html = state.html.slice(0, at) + value + state.html.slice(end);
    },
    remove() {
      state.html = state.html.slice(0, at) + state.html.slice(end);
    }
  };
}

/** A documentElement whose clone can be swept and stripped, like a real filtered clone. */
export function fakeDocumentElement(outerHTML: string, transientCount = 0) {
  return {
    get outerHTML() {
      return outerHTML;
    },
    set outerHTML(value: string) {
      outerHTML = value;
    },
    cloneNode: () => {
      const state: ShellState = { html: outerHTML };
      return {
        get outerHTML() {
          return transientCount
            ? state.html.replace("<body>", `<body><!--${transientCount} transient-->`)
            : state.html;
        },
        querySelectorAll: () =>
          Array.from({ length: transientCount }, () => ({
            remove() {}
          })),
        querySelector: (selector: string) => {
          const id = selector.replace(/^#/, "");
          return PAYLOAD_IDS.includes(id) ? payloadNode(state, id) : null;
        }
      };
    }
  };
}

/** Installs `globalThis.document` for one test and returns a restore function. */
export function stubDocument(extra: Record<string, unknown> = {}, transientCount = 0, outerHTML = "<html></html>") {
  const previous = (globalThis as any).document;
  (globalThis as any).document = { documentElement: fakeDocumentElement(outerHTML, transientCount), ...extra };
  return () => {
    (globalThis as any).document = previous;
  };
}
