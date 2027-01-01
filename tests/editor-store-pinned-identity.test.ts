import { describe, expect, it } from "vitest";
import { EditorStore } from "../src/core/store/editor-store";
import type { AssetRef, DesignDocument } from "../src/core/dsl/types";

const canvas = { width: 100, height: 100, unit: "px", background: { type: "solid", color: "#000" } } as const;

function makeDoc(assets?: AssetRef[], codeModules?: DesignDocument["codeModules"]): DesignDocument {
  return {
    id: "history_budget",
    version: "0.1",
    name: "Doc",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    canvas,
    pages: [{ id: "page_1", name: "Page 1", canvas, children: [] }],
    activePageId: "page_1",
    ...(assets ? { assets } : {}),
    ...(codeModules ? { codeModules } : {})
  } as unknown as DesignDocument;
}

function sameContentCopy(text: string): string {
  return (" " + text).slice(1);
}

function push(store: EditorStore, count: number, next: (i: number, doc: DesignDocument) => DesignDocument) {
  for (let i = 0; i < count; i += 1) store.commit(next(i, store.getDoc()));
}

const BUDGET = 1000;

describe("what a history step is charged", () => {
  it("charges a copy of a payload whose bytes never changed", () => {
    const text = "x".repeat(400);
    const store = new EditorStore(makeDoc([{ id: "a0", name: "photo", uri: sameContentCopy(text) }]), 100, BUDGET);

    push(store, 12, (i) => ({ ...store.getDoc(), name: `Doc ${i}`, assets: [{ id: "a0", name: "photo", uri: sameContentCopy(text) }] }) as DesignDocument);

    expect(store.getPastCount()).toBe(8);
  });

  it("charges code modules by identity too", () => {
    const text = "<p>" + "y".repeat(400) + "</p>";
    const store = new EditorStore(makeDoc(undefined, [{ id: "cm1", name: "C", lang: "html", source: sameContentCopy(text) }]), 100, BUDGET);

    push(store, 12, (i) => ({ ...store.getDoc(), name: `Doc ${i}`, codeModules: [{ id: "cm1", name: "C", lang: "html", source: sameContentCopy(text) }] }) as DesignDocument);

    expect(store.getPastCount()).toBe(8);
  });

  it("keeps every step while they share one payload", () => {
    const assets = [{ id: "a0", name: "photo", uri: sameContentCopy("x".repeat(400)) }];
    const store = new EditorStore(makeDoc([...assets]), 100, BUDGET);

    push(store, 12, (i) => ({ ...store.getDoc(), name: `Doc ${i}`, assets }) as DesignDocument);

    expect(store.getPastCount()).toBe(12);
  });

  it("falls to two steps when one step alone pins more than the budget", () => {
    const big = "x".repeat(2000);
    const store = new EditorStore(makeDoc(), 100, BUDGET);

    push(store, 10, (i) => ({ ...store.getDoc(), name: `Doc ${i}`, assets: [{ id: `a${i}`, name: "photo", uri: big + i }] }) as DesignDocument);

    expect(store.getPastCount()).toBe(2);
  });

  it("keeps the eight-step floor for steps that each fit the budget", () => {
    const store = new EditorStore(makeDoc(), 100, BUDGET);

    push(store, 20, (i) => ({ ...store.getDoc(), name: `Doc ${i}`, assets: [{ id: `a${i}`, name: "photo", uri: "x".repeat(200) + i }] }) as DesignDocument);

    expect(store.getPastCount()).toBe(8);
  });

  it("still honours the step limit", () => {
    const assets = [{ id: "a0", name: "photo", uri: "x".repeat(10) }];
    const store = new EditorStore(makeDoc([...assets]), 5, BUDGET);

    push(store, 12, (i) => ({ ...store.getDoc(), name: `Doc ${i}`, assets }) as DesignDocument);

    expect(store.getPastCount()).toBe(5);
  });
});
