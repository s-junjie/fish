import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { h, render, options } from "preact";

function serializeNode(node: any): string {
  if (!node) return "";
  if (node.nodeType === 3) return String(node.data ?? "");
  const tag = String(node.nodeName || "div").toLowerCase();
  const attrs = Object.entries(node.attributes || {})
    .map(([k, v]) => ` ${k}="${String(v)}"`)
    .join("");
  const inner = (node.childNodes || []).map(serializeNode).join("");
  return `<${tag}${attrs}>${inner}</${tag}>`;
}

function renderToString(vnode: any): string {
  const root = makeDomNode(1, "div");
  render(vnode, root as any);
  return (root.childNodes || []).map(serializeNode).join("");
}
import { BOOLEAN_OPS } from "../src/core/dsl/schema-enums";
import { LATEST_DOCUMENT_VERSION } from "../src/core/dsl/version";
import type { BooleanElement, BooleanOp, DesignDocument, DesignElement, RectElement } from "../src/core/dsl/types";
import { dissolveFrame, findElementById } from "../src/core/geometry/tree-ops";
import { performBooleanOperation } from "../src/core/geometry/boolean-ops";
import { elementPivot, elementTransformMatrix } from "../src/core/geometry/transforms";
import { multiply, transformPoint, translation } from "../src/core/geometry/matrix";
import { applyLayerDrop } from "../src/ui/layers/layer-reorder";
import { BooleanMark } from "../src/ui/BooleanMark";
import { getElementIcon } from "../src/ui/layers/layer-icons";
import { BooleanSection } from "../src/ui/inspector/BooleanSection";
import { CornerControls } from "../src/ui/inspector/CornerControls";
import { AutoLayoutSection } from "../src/ui/inspector/AutoLayoutSection";
import { MutateContext } from "../src/ui/inspector/mutate-channel";

function rect(id: string, x: number, y: number, w: number, h: number, color = "#FF0000"): RectElement {
  return {
    id,
    type: "rect",
    name: id,
    x,
    y,
    width: w,
    height: h,
    fills: [{ type: "solid", color }]
  };
}

function makeDoc(children: DesignElement[]): DesignDocument {
  const canvas = { width: 800, height: 600, background: { type: "solid" as const, color: "#FFFFFF" }, unit: "px" as const };
  return {
    id: "doc_1",
    name: "Boolean UI",
    version: LATEST_DOCUMENT_VERSION,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    canvas,
    pages: [{ id: "p1", name: "Page 1", canvas, children }],
    activePageId: "p1"
  };
}

function makeDomNode(nodeType: number, nodeName: string) {
  const children: any[] = [];
  const attributes: Record<string, string> = {};
  const listeners: Record<string, Array<(e: any) => void>> = {};
  return {
    nodeType,
    nodeName: nodeName.toUpperCase(),
    childNodes: children,
    children,
    parentNode: null as any,
    attributes,
    className: "",
    title: "",
    disabled: false,
    onclick: null as any,
    style: {} as Record<string, string>,
    appendChild(c: any) {
      c.parentNode = this;
      children.push(c);
      return c;
    },
    removeChild(c: any) {
      const i = children.indexOf(c);
      if (i !== -1) children.splice(i, 1);
      c.parentNode = null;
      return c;
    },
    insertBefore(c: any, ref: any) {
      c.parentNode = this;
      const i = children.indexOf(ref);
      if (i !== -1) children.splice(i, 0, c);
      else children.push(c);
      return c;
    },
    remove() {
      if (this.parentNode) this.parentNode.removeChild(this);
    },
    setAttribute(name: string, value: any) {
      attributes[name] = String(value);
      if (name === "class" || name === "className") this.className = String(value);
      if (name === "title") this.title = String(value);
      if (name === "disabled") this.disabled = value !== false && value !== "false";
    },
    removeAttribute(name: string) {
      delete attributes[name];
      if (name === "disabled") this.disabled = false;
    },
    getAttribute(name: string) {
      return attributes[name];
    },
    addEventListener(type: string, fn: (e: any) => void) {
      (listeners[type.toLowerCase()] ||= []).push(fn);
    },
    removeEventListener(type: string, fn: (e: any) => void) {
      const list = listeners[type.toLowerCase()];
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx !== -1) list.splice(idx, 1);
    },
    click() {
      const ev = { type: "click", target: this, currentTarget: this, preventDefault() {}, stopPropagation() {} };
      for (const fn of listeners.click ?? []) fn.call(this, ev);
    },
    querySelectorAll(pred: (node: any) => boolean): any[] {
      const out: any[] = [];
      for (const c of children) {
        if (c.nodeType !== 1) continue;
        if (pred(c)) out.push(c);
        if (typeof c.querySelectorAll === "function") out.push(...c.querySelectorAll(pred));
      }
      return out;
    }
  };
}

let origDebounce: any;
let origDocument: any;

beforeAll(() => {
  origDebounce = options.debounceRendering;
  options.debounceRendering = (cb: () => void) => cb();
  origDocument = (globalThis as any).document;
  (globalThis as any).document = {
    createElement: (tag: string) => makeDomNode(1, tag),
    createElementNS: (_ns: string, tag: string) => makeDomNode(1, tag),
    createTextNode: (text: string) => ({ nodeType: 3, nodeValue: text, data: text, parentNode: null as any }),
    addEventListener() {},
    removeEventListener() {},
    contains: () => false
  };
});

afterAll(() => {
  options.debounceRendering = origDebounce;
  (globalThis as any).document = origDocument;
});

function buildBooleanPair(op: BooleanOp = "union"): { doc: DesignDocument; boolEl: BooleanElement } {
  const base = makeDoc([rect("a", 0, 0, 100, 100), rect("b", 50, 0, 100, 100)]);
  const res = performBooleanOperation(base, new Set(["a", "b"]), op);
  const boolEl = res.doc.pages[0].children[0] as BooleanElement;
  return { doc: res.doc, boolEl };
}

describe("WP-4 Boolean UI, icons, inspector, ungroup & layers", () => {
  it("renders distinct BooleanMark icons for all 4 boolean ops and layer-icons delegates to them", () => {
    const markOutputs = new Set(BOOLEAN_OPS.map((op) => renderToString(<BooleanMark op={op} size={13} />)));
    expect(markOutputs.size).toBe(4);

    const { boolEl } = buildBooleanPair("subtract");
    const layerIconHtml = renderToString(getElementIcon(boolEl, 13));
    expect(layerIconHtml).toBe(renderToString(<BooleanMark op="subtract" size={13} className="shrink-0 text-ink-dim" />));
  });

  it("BooleanSection switches booleanOp in-place preserving children and flattens cleanly", () => {
    const { doc, boolEl } = buildBooleanPair("union");
    expect(boolEl.width).toBeCloseTo(150, 3);

    const docRef = { current: doc };
    const commits: DesignDocument[] = [];
    const root = makeDomNode(1, "div");

    render(
      <BooleanSection
        elements={[boolEl]}
        docRef={docRef}
        onCommitSnapshot={(next) => {
          docRef.current = next;
          commits.push(next);
        }}
      />,
      root as any
    );

    const subBtn = root.querySelectorAll((n) => n.attributes["data-testid"] === "boolean-op-subtract")[0];
    expect(subBtn).toBeTruthy();
    subBtn.click();

    expect(commits).toHaveLength(1);
    const afterSub = commits[0].pages[0].children[0] as BooleanElement;
    expect(afterSub.type).toBe("boolean");
    expect(afterSub.booleanOp).toBe("subtract");
    expect(afterSub.children).toHaveLength(2);
    expect(afterSub.width).toBeCloseTo(50, 2);

    render(
      <BooleanSection
        elements={[afterSub]}
        docRef={docRef}
        onCommitSnapshot={(next) => {
          docRef.current = next;
          commits.push(next);
        }}
      />,
      root as any
    );

    const flattenBtn = root.querySelectorAll((n) => n.attributes["data-testid"] === "boolean-flatten")[0];
    expect(flattenBtn).toBeTruthy();
    flattenBtn.click();

    expect(commits).toHaveLength(2);
    const flattened = commits[1].pages[0].children[0];
    expect(flattened.type).toBe("path");
    expect(flattened.id).toBe(boolEl.id);
    expect((flattened as any).children).toBeUndefined();
  });

  it("BooleanSection hides on non-boolean selection and supports mixed op state", () => {
    const doc = makeDoc([rect("r1", 0, 0, 20, 20)]);
    expect(
      renderToString(
        <BooleanSection
          elements={doc.pages[0].children}
          docRef={{ current: doc }}
          onCommitSnapshot={() => {}}
        />
      )
    ).toBe("");

    const b1: BooleanElement = { ...buildBooleanPair("union").boolEl, id: "b1" };
    const b2: BooleanElement = { ...buildBooleanPair("exclude").boolEl, id: "b2" };
    const html = renderToString(
      <BooleanSection
        elements={[b1, b2]}
        docRef={{ current: makeDoc([b1, b2]) }}
        onCommitSnapshot={() => {}}
      />
    );
    expect(html).toContain("boolean-op-control");
    expect(html).not.toMatch(/(?<!:)bg-field-active\b/);
  });

  it("CornerControls renders uniform radius for BooleanElement and hides AutoLayout/Scroll/Fit controls", () => {
    const { doc, boolEl } = buildBooleanPair("union");
    const cornerHtml = renderToString(
      <CornerControls
        elements={[boolEl]}
        doc={doc}
        docRef={{ current: doc }}
        is4Corners={false}
        onToggle4Corners={() => {}}
        onMutate={() => {}}
        onDragStart={() => {}}
        onDragEnd={() => {}}
      />
    );
    expect(cornerHtml).not.toBe("");
    expect(cornerHtml).toContain("<input");

    const layoutHtml = renderToString(
      <MutateContext.Provider value={() => {}}>
        <AutoLayoutSection
          primarySelected={boolEl}
          selectedElements={[boolEl]}
          doc={doc}
          docRef={{ current: doc }}
          showSize={true}
          multiBounds={null}
          onMutate={() => {}}
          onCommitSnapshot={() => {}}
          onDragStart={() => {}}
          onDragEnd={() => {}}
        />
      </MutateContext.Provider>
    );
    expect(layoutHtml).not.toContain("data-testid=\"overflow\"");
    expect(layoutHtml).not.toContain("data-resize-to-fit");
    expect(layoutHtml).not.toContain("padding");
  });

  it("dissolveFrame (ungroup) preserves world positions & rotations of children under rotated/flipped boolean parent", () => {
    const c1 = rect("c1", 0, 0, 40, 20);
    const c2: RectElement = { ...rect("c2", 30, 10, 40, 20), rotation: 15 };
    const parent: BooleanElement = {
      id: "b1",
      type: "boolean",
      name: "Boolean",
      booleanOp: "union",
      x: 100,
      y: 200,
      width: 70,
      height: 30,
      rotation: 90,
      flipX: true,
      children: [c1, c2]
    };

    const parentPivot = elementPivot(parent);
    const parentWorldM = multiply(
      elementTransformMatrix(parent, parentPivot.x, parentPivot.y),
      translation(parent.x, parent.y)
    );
    const expectedCenter1 = transformPoint(parentWorldM, elementPivot(c1));
    const expectedCenter2 = transformPoint(parentWorldM, elementPivot(c2));

    const { elements, releasedIds } = dissolveFrame([parent], "b1");
    expect(releasedIds).toEqual(["c1", "c2"]);
    expect(elements).toHaveLength(2);

    const out1 = findElementById(elements, "c1")!;
    const out2 = findElementById(elements, "c2")!;
    const outCenter1 = elementPivot(out1);
    const outCenter2 = elementPivot(out2);

    expect(outCenter1.x).toBeCloseTo(expectedCenter1.x, 4);
    expect(outCenter1.y).toBeCloseTo(expectedCenter1.y, 4);
    expect(out1.flipX).toBe(true);

    expect(outCenter2.x).toBeCloseTo(expectedCenter2.x, 4);
    expect(outCenter2.y).toBeCloseTo(expectedCenter2.y, 4);
    expect(out2.flipX).toBe(true);
    expect(out2.rotation).toBeCloseTo(75, 4);
  });

  it("applyLayerDrop reorders boolean operands and tolerates dragging a child out down to zero children", () => {
    const { doc, boolEl } = buildBooleanPair("subtract");
    const [childA, childB] = boolEl.children;
    expect(boolEl.x).toBeCloseTo(0, 3);
    expect(boolEl.width).toBeCloseTo(50, 3);

    const reordered = applyLayerDrop(doc.pages[0].children, [childB.id], childA.id, "before");
    expect("elements" in reordered).toBe(true);
    if ("elements" in reordered) {
      const updatedBool = reordered.elements[0] as BooleanElement;
      expect(updatedBool.children.map((c) => c.id)).toEqual([childB.id, childA.id]);
      expect(updatedBool.x).toBeCloseTo(100, 3);
      expect(updatedBool.width).toBeCloseTo(50, 3);

      const movedOut1 = applyLayerDrop(reordered.elements, [childB.id], updatedBool.id, "after");
      expect("elements" in movedOut1).toBe(true);
      if ("elements" in movedOut1) {
        const movedOut2 = applyLayerDrop(movedOut1.elements, [childA.id], updatedBool.id, "after");
        expect("elements" in movedOut2).toBe(true);
        if ("elements" in movedOut2) {
          const emptyBool = findElementById(movedOut2.elements, updatedBool.id) as BooleanElement;
          expect(emptyBool).toBeTruthy();
          expect(emptyBool.children).toEqual([]);
        }
      }
    }
  });
});
