import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { DesignDocument, DesignElement, FrameElement, InstanceElement, RectElement, TextElement } from "../src/core/dsl/types";
import { registerEditorCommand } from "../src/ui/commands/editor-commands";
import { handleShortcut } from "../src/ui/hooks/shortcuts/dispatch";
import { setPickerOpen } from "../src/ui/hooks/picker-focus";
import type { ShortcutContext } from "../src/ui/hooks/shortcuts/types";

const rect = (id: string, extra: Partial<RectElement> = {}): RectElement => ({
  id,
  type: "rect",
  name: id,
  x: 0,
  y: 0,
  width: 100,
  height: 40,
  ...extra
});

const textEl = (id: string, extra: Partial<TextElement> = {}): TextElement => ({
  id,
  type: "text",
  name: id,
  x: 0,
  y: 0,
  width: 80,
  height: 20,
  content: "hello",
  style: { fontFamily: "Inter", fontSize: 14 },
  ...extra
});

const frame = (id: string, children: DesignElement[] = [], extra: Partial<FrameElement> = {}): FrameElement => ({
  id,
  type: "frame",
  name: id,
  x: 0,
  y: 0,
  width: 200,
  height: 200,
  children,
  ...extra
});

const instance = (id: string): InstanceElement => ({
  id,
  type: "instance",
  name: id,
  componentId: "master",
  x: 0,
  y: 0,
  width: 100,
  height: 40
});

function makeDoc(children: DesignElement[]): DesignDocument {
  return { version: "0.1", pages: [{ id: "p1", name: "Page 1", children }], activePageId: "p1" } as DesignDocument;
}

type KeyInit = { key: string; code?: string; meta?: boolean; ctrl?: boolean; alt?: boolean; shift?: boolean; target?: unknown };

function key(init: KeyInit): KeyboardEvent {
  return {
    key: init.key,
    code: init.code ?? "",
    metaKey: Boolean(init.meta),
    ctrlKey: Boolean(init.ctrl),
    altKey: Boolean(init.alt),
    shiftKey: Boolean(init.shift),
    isComposing: false,
    target: (init.target ?? null) as EventTarget | null,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn()
  } as unknown as KeyboardEvent;
}

const COMMAND_IDS = [
  "group",
  "ungroup",
  "groupAsFrame",
  "groupAsSection",
  "wrapFlex",
  "wrapGrid",
  "toggleLockSelection",
  "createComponent",
  "detachInstance",
  "flatten",
  "outlineText",
  "copyAsPng",
  "copy",
  "cut",
  "duplicate",
  "delete",
  "copyStyle",
  "pasteStyle",
  "editPath"
];

let calls: Array<{ id: string; arg: unknown }> = [];
const offs: Array<() => void> = [];

beforeAll(() => {
  for (const id of COMMAND_IDS) {
    offs.push(registerEditorCommand(id, { run: (arg) => calls.push({ id, arg }) }));
  }
});

afterAll(() => {
  for (const off of offs) off();
});

beforeEach(() => {
  calls = [];
});

function makeCtx(children: DesignElement[], selected: string[], overrides: Partial<ShortcutContext> = {}): ShortcutContext {
  const doc = makeDoc(children);
  const docRef = { current: doc };
  const find = (id: string): DesignElement | null => children.find((c) => c.id === id) ?? null;
  const selectedIds = new Set(selected);
  return {
    selectedIds,
    setSelectedIds: vi.fn(),
    primarySelected: selected.length === 1 ? find(selected[0]) : null,
    docRef,
    commitSnapshot: (next: DesignDocument) => {
      docRef.current = next;
    },
    handleUndo: vi.fn(),
    handleRedo: vi.fn(),
    startRenaming: vi.fn(),
    startCanvasTextEdit: vi.fn(),
    isScaleToolActive: false,
    isSpacePressed: false,
    setIsSpacePressed: vi.fn(),
    setHintMessage: vi.fn(),
    setActiveTool: vi.fn(),
    activeTool: "select",
    setCurrentNavTool: vi.fn(),
    setCurrentShapeTool: vi.fn(),
    presentation: null,
    activeEls: () => docRef.current.pages[0].children,
    zoom: () => ({}),
    ...overrides
  };
}

const commanded = (id: string) => calls.filter((c) => c.id === id).length;

describe("shortcut bindings — structure", () => {
  it("commands the group family, with ⇧ ungrouping and ⌥ grouping into a frame", () => {
    const ctx = makeCtx([rect("a"), rect("b")], ["a", "b"]);

    expect(handleShortcut(key({ key: "g", code: "KeyG", meta: true }), ctx)).toBe(true);
    expect(commanded("group")).toBe(1);

    const ungroupCtx = makeCtx([frame("f", [rect("a")])], ["f"]);
    expect(handleShortcut(key({ key: "G", code: "KeyG", meta: true, shift: true }), ungroupCtx)).toBe(true);
    expect(commanded("ungroup")).toBe(1);

    const frameCtx = makeCtx([rect("a"), rect("b")], ["a", "b"]);
    expect(handleShortcut(key({ key: "g", code: "KeyG", meta: true, alt: true }), frameCtx)).toBe(true);
    expect(commanded("groupAsFrame")).toBe(1);
  });

  it("never triggers the group family while a field holds the keyboard", () => {
    calls = [];
    const ctx = makeCtx([rect("a"), rect("b")], ["a", "b"]);
    handleShortcut(key({ key: "g", code: "KeyG", meta: true, target: { tagName: "INPUT" } }), ctx);
    expect(commanded("group")).toBe(0);
  });

  it("toggles the lock on ⇧⌘L and creates a component on ⌥⌘K", () => {
    const ctx = makeCtx([rect("a")], ["a"]);
    handleShortcut(key({ key: "l", code: "KeyL", meta: true, shift: true }), ctx);
    expect(commanded("toggleLockSelection")).toBe(1);

    handleShortcut(key({ key: "k", code: "KeyK", meta: true, alt: true }), ctx);
    expect(commanded("createComponent")).toBe(1);
  });

  it("detaches an instance on ⌥⌘B", () => {
    const ctx = makeCtx([instance("i")], ["i"]);
    expect(handleShortcut(key({ key: "b", code: "KeyB", meta: true, alt: true }), ctx)).toBe(true);
    expect(commanded("detachInstance")).toBe(1);
  });

  it("saves on ⌘S and saves a copy on ⇧⌘S", () => {
    const triggerSave = vi.fn();
    const triggerSaveAs = vi.fn();
    const ctx = makeCtx([rect("a")], ["a"], { triggerSave, triggerSaveAs });

    const save = key({ key: "s", code: "KeyS", meta: true });
    expect(handleShortcut(save, ctx)).toBe(true);
    expect(triggerSave).toHaveBeenCalledTimes(1);
    expect(triggerSaveAs).not.toHaveBeenCalled();
    expect(save.preventDefault).toHaveBeenCalled();

    handleShortcut(key({ key: "S", code: "KeyS", meta: true, shift: true }), ctx);
    expect(triggerSaveAs).toHaveBeenCalledTimes(1);
  });

  it("leaves ⌘S to the browser when the document has nowhere to be written", () => {
    const ctx = makeCtx([rect("a")], ["a"]);
    const save = key({ key: "s", code: "KeyS", meta: true });
    expect(handleShortcut(save, ctx)).toBe(true);
    expect(save.preventDefault).not.toHaveBeenCalled();
  });

  it("undoes on ⌘Z and redoes on ⇧⌘Z, ⌘Y", () => {
    const ctx = makeCtx([rect("a")], ["a"]);
    handleShortcut(key({ key: "z", code: "KeyZ", meta: true }), ctx);
    expect(ctx.handleUndo).toHaveBeenCalledTimes(1);

    handleShortcut(key({ key: "z", code: "KeyZ", meta: true, shift: true }), ctx);
    expect(ctx.handleRedo).toHaveBeenCalledTimes(1);

    handleShortcut(key({ key: "y", code: "KeyY", meta: true }), ctx);
    expect(ctx.handleRedo).toHaveBeenCalledTimes(2);
  });

  it("flattens on ⌘E and outlines text on ⇧⌘O", () => {
    const ctx = makeCtx([rect("a")], ["a"]);
    handleShortcut(key({ key: "e", code: "KeyE", meta: true }), ctx);
    expect(commanded("flatten")).toBe(1);

    const textCtx = makeCtx([textEl("t")], ["t"]);
    handleShortcut(key({ key: "o", code: "KeyO", meta: true, shift: true }), textCtx);
    expect(commanded("outlineText")).toBe(1);
  });

  it("starts a rename on ⌘R and on F2", () => {
    const cmdR = makeCtx([rect("a", { name: "Chip" })], ["a"]);
    expect(handleShortcut(key({ key: "r", code: "KeyR", meta: true }), cmdR)).toBe(true);
    expect(cmdR.startRenaming).toHaveBeenCalledWith("a", "Chip");

    const f2 = makeCtx([rect("a", { name: "Chip" })], ["a"]);
    expect(handleShortcut(key({ key: "F2" }), f2)).toBe(true);
    expect(f2.startRenaming).toHaveBeenCalledWith("a", "Chip");
  });
});

describe("shortcut bindings — clipboard", () => {
  it("copies, cuts and duplicates", () => {
    const ctx = makeCtx([rect("a")], ["a"]);
    handleShortcut(key({ key: "c", code: "KeyC", meta: true }), ctx);
    handleShortcut(key({ key: "x", code: "KeyX", meta: true }), ctx);
    handleShortcut(key({ key: "d", code: "KeyD", meta: true }), ctx);
    expect([commanded("copy"), commanded("cut"), commanded("duplicate")]).toEqual([1, 1, 1]);
  });

  it("copies a 2× PNG on ⇧⌘C instead of copying DSL", () => {
    calls = [];
    const ctx = makeCtx([rect("a")], ["a"]);
    handleShortcut(key({ key: "C", code: "KeyC", meta: true, shift: true }), ctx);
    expect(calls).toEqual([{ id: "copyAsPng", arg: { scale: 2 } }]);
  });

  it("moves the style between layers on ⌥⌘C and ⌥⌘V", () => {
    const ctx = makeCtx([rect("a")], ["a"]);
    handleShortcut(key({ key: "c", code: "KeyC", meta: true, alt: true }), ctx);
    handleShortcut(key({ key: "v", code: "KeyV", meta: true, alt: true }), ctx);
    expect([commanded("copyStyle"), commanded("pasteStyle")]).toEqual([1, 1]);
  });
});

describe("shortcut bindings — direct manipulation", () => {
  it("sets opacity from a digit key, with 0 restoring full opacity", () => {
    const ctx = makeCtx([rect("a"), rect("b")], ["a"]);
    handleShortcut(key({ key: "5", code: "Digit5" }), ctx);
    expect(ctx.docRef.current.pages[0].children[0].opacity).toBe(0.5);
    expect(ctx.docRef.current.pages[0].children[1].opacity).toBeUndefined();

    handleShortcut(key({ key: "0", code: "Digit0" }), ctx);
    expect(ctx.docRef.current.pages[0].children[0].opacity).toBe(1);
  });

  it("ignores digits when nothing is selected", () => {
    const ctx = makeCtx([rect("a")], []);
    expect(handleShortcut(key({ key: "5", code: "Digit5" }), ctx)).toBe(false);
  });

  it("nudges by one and by ten", () => {
    const ctx = makeCtx([rect("a")], ["a"]);
    handleShortcut(key({ key: "ArrowRight" }), ctx);
    expect(ctx.docRef.current.pages[0].children[0].x).toBe(1);

    handleShortcut(key({ key: "ArrowRight", shift: true }), ctx);
    expect(ctx.docRef.current.pages[0].children[0].x).toBe(9);
  });

  it("deletes the selection on Backspace", () => {
    const ctx = makeCtx([rect("a")], ["a"]);
    handleShortcut(key({ key: "Backspace" }), ctx);
    expect(commanded("delete")).toBe(1);
  });
});

describe("shortcut bindings — layout", () => {
  it("S is the section tool on every selection and never wraps", () => {
    const two = makeCtx([rect("a"), rect("b")], ["a", "b"]);
    handleShortcut(key({ key: "s", code: "KeyS" }), two);
    expect(two.setActiveTool).toHaveBeenCalledWith("section");
    expect(commanded("wrapFlex")).toBe(0);

    const shifted = makeCtx([rect("a"), rect("b")], ["a", "b"]);
    handleShortcut(key({ key: "S", code: "KeyS", shift: true }), shifted);
    expect(shifted.setActiveTool).toHaveBeenCalledWith("section");
    expect(commanded("wrapGrid")).toBe(0);

    const frameOnly = makeCtx([frame("f", [rect("a"), rect("b")])], ["f"]);
    handleShortcut(key({ key: "s", code: "KeyS" }), frameOnly);
    expect(frameOnly.setActiveTool).toHaveBeenCalledWith("section");
    expect((frameOnly.docRef.current.pages[0].children[0] as FrameElement).display).toBeUndefined();
  });
});

describe("shortcut bindings — tools", () => {
  const letter = (pressed: string) => key({ key: pressed, code: `Key${pressed.toUpperCase()}` });

  it("arms each tool from its letter", () => {
    const cases: Array<[string, string, string | null]> = [
      ["v", "select", "select"],
      ["h", "hand", "hand"],
      ["r", "rect", "rect"],
      ["o", "ellipse", "ellipse"],
      ["l", "line", "line"],
      ["p", "path", "path"],
      ["t", "text", null],
      ["f", "frame", null],
      ["s", "section", null]
    ];
    for (const [pressed, tool, navOrShape] of cases) {
      const ctx = makeCtx([], []);
      expect(handleShortcut(letter(pressed), ctx)).toBe(true);
      expect(ctx.setActiveTool).toHaveBeenCalledWith(tool);
      if (navOrShape === "rect" || navOrShape === "ellipse" || navOrShape === "line" || navOrShape === "path") {
        expect(ctx.setCurrentShapeTool).toHaveBeenCalledWith(navOrShape);
      } else if (navOrShape) {
        expect(ctx.setCurrentNavTool).toHaveBeenCalledWith(navOrShape);
      }
    }
  });

  it("switches the comment tool on C and back off on the second press", () => {
    const ctx = makeCtx([], []);
    handleShortcut(letter("c"), ctx);
    expect(ctx.setActiveTool).toHaveBeenCalledWith("comment");

    const inComment = makeCtx([], [], { activeTool: "comment" });
    handleShortcut(letter("c"), inComment);
    expect(inComment.setActiveTool).toHaveBeenCalledWith("select");
  });

  it("arms the scale tool only when the editor offers one", () => {
    const onSetScaleTool = vi.fn();
    const withTool = makeCtx([], [], { onSetScaleTool });
    expect(handleShortcut(letter("k"), withTool)).toBe(true);
    expect(onSetScaleTool).toHaveBeenCalledTimes(1);

    const without = makeCtx([], []);
    expect(handleShortcut(letter("k"), without)).toBe(false);
  });

  it("zooms to the selection on Z, or to everything when nothing is selected", () => {
    const onZoomToSelection = vi.fn();
    const onZoomToFit = vi.fn();
    const ctx = makeCtx([rect("a")], ["a"], { zoom: () => ({ onZoomToSelection, onZoomToFit }) });
    handleShortcut(letter("z"), ctx);
    expect(onZoomToSelection).toHaveBeenCalledTimes(1);
    expect(onZoomToFit).not.toHaveBeenCalled();

    const empty = makeCtx([rect("a")], [], { zoom: () => ({ onZoomToSelection, onZoomToFit }) });
    handleShortcut(letter("z"), empty);
    expect(onZoomToFit).toHaveBeenCalledTimes(1);
  });

  it("does not bind Shift+1 or Shift+2 to zoom commands", () => {
    const onZoomToSelection = vi.fn();
    const onZoomToFit = vi.fn();
    const ctx = makeCtx([rect("a")], ["a"], { zoom: () => ({ onZoomToSelection, onZoomToFit }) });
    for (const pressed of [
      key({ key: "!", code: "Digit1", shift: true }),
      key({ key: "@", code: "Digit2", shift: true })
    ]) {
      expect(handleShortcut(pressed, ctx)).toBe(false);
    }
    expect(onZoomToSelection).not.toHaveBeenCalled();
    expect(onZoomToFit).not.toHaveBeenCalled();
  });

  it("keeps Shift+0 as the 1:1 spelling", () => {
    const onZoomToActualSize = vi.fn();
    const ctx = makeCtx([], [], { zoom: () => ({ onZoomToActualSize }) });
    expect(handleShortcut(key({ key: ")", code: "Digit0", shift: true }), ctx)).toBe(true);
    expect(onZoomToActualSize).toHaveBeenCalledTimes(1);
  });

  it("switches vector edit tools via V, P, B while a path is being edited", () => {
    const onSetVectorTool = vi.fn();
    const ctx = makeCtx([rect("a")], ["a"], { editingPathId: "a", onSetVectorTool });
    expect(handleShortcut(letter("v"), ctx)).toBe(true);
    expect(onSetVectorTool).toHaveBeenCalledWith("move");
    expect(ctx.setActiveTool).not.toHaveBeenCalled();
    expect(ctx.setCurrentNavTool).not.toHaveBeenCalled();

    handleShortcut(letter("p"), ctx);
    expect(onSetVectorTool).toHaveBeenCalledWith("pen");
    expect(ctx.setActiveTool).not.toHaveBeenCalled();

    handleShortcut(letter("b"), ctx);
    expect(onSetVectorTool).toHaveBeenCalledWith("bucket");
  });

  it("exits the Pen tool back to Select on Escape before placing the first point", () => {
    const ctx = makeCtx([], [], { activeTool: "path", editingPathId: null });
    expect(handleShortcut(key({ key: "Escape" }), ctx)).toBe(true);
    expect(ctx.setActiveTool).toHaveBeenCalledWith("select");
    expect(ctx.setCurrentNavTool).toHaveBeenCalledWith("select");
  });

  it("exits vector editing immediately on Enter while keeping Escape two-stage", () => {
    const onExitPathEdit = vi.fn();
    const editingCtx = makeCtx([rect("a")], ["a"], { editingPathId: "a", onExitPathEdit });
    expect(handleShortcut(key({ key: "Enter" }), editingCtx)).toBe(true);
    expect(onExitPathEdit).toHaveBeenCalledWith(true);

    expect(handleShortcut(key({ key: "Escape" }), editingCtx)).toBe(true);
    expect(onExitPathEdit).toHaveBeenLastCalledWith(false);

    const idlePenCtx = makeCtx([], [], { activeTool: "path", editingPathId: null });
    expect(handleShortcut(key({ key: "Enter" }), idlePenCtx)).toBe(true);
    expect(idlePenCtx.setActiveTool).toHaveBeenCalledWith("select");
    expect(idlePenCtx.setCurrentNavTool).toHaveBeenCalledWith("select");
  });
});

describe("shortcut bindings — view", () => {
  it("hides the chrome on Tab and on ⌘.", () => {
    const onToggleUiVisible = vi.fn();
    const ctx = makeCtx([], [], { onToggleUiVisible });
    expect(handleShortcut(key({ key: "Tab" }), ctx)).toBe(true);
    expect(onToggleUiVisible).toHaveBeenCalledTimes(1);

    handleShortcut(key({ key: ".", code: "Period", meta: true }), ctx);
    expect(onToggleUiVisible).toHaveBeenCalledTimes(2);
  });

  it("never hides the chrome from inside a field", () => {
    const onToggleUiVisible = vi.fn();
    const ctx = makeCtx([], [], { onToggleUiVisible });
    handleShortcut(key({ key: "Tab", target: { tagName: "TEXTAREA" } }), ctx);
    expect(onToggleUiVisible).not.toHaveBeenCalled();
  });

  it("toggles the quick properties card on E", () => {
    const onToggleQuickProperties = vi.fn();
    const ctx = makeCtx([], [], { onToggleQuickProperties });
    expect(handleShortcut(key({ key: "e", code: "KeyE" }), ctx)).toBe(true);
    expect(onToggleQuickProperties).toHaveBeenCalledTimes(1);

    const typing = makeCtx([], [], { onToggleQuickProperties });
    handleShortcut(key({ key: "e", code: "KeyE", target: { tagName: "INPUT" } }), typing);
    expect(onToggleQuickProperties).toHaveBeenCalledTimes(1);
  });

  it("toggles the left panel on ⌘L and the inspector on ⌘I", () => {
    const onToggleLeftPanel = vi.fn();
    const onToggleRightPanel = vi.fn();
    const ctx = makeCtx([], [], { onToggleLeftPanel, onToggleRightPanel });
    expect(handleShortcut(key({ key: "l", code: "KeyL", meta: true }), ctx)).toBe(true);
    expect(onToggleLeftPanel).toHaveBeenCalledTimes(1);
    expect(handleShortcut(key({ key: "i", code: "KeyI", meta: true }), ctx)).toBe(true);
    expect(onToggleRightPanel).toHaveBeenCalledTimes(1);
  });

  it("activates the pen tool on P and drills into a container on Enter", () => {
    const penCtx = makeCtx([], [], {});
    handleShortcut(key({ key: "p", code: "KeyP" }), penCtx);
    expect(penCtx.setActiveTool).toHaveBeenCalledWith("path");

    const drill = makeCtx([frame("f", [rect("a"), rect("b")])], ["f"]);
    expect(handleShortcut(key({ key: "Enter" }), drill)).toBe(true);
    expect(drill.setSelectedIds).toHaveBeenCalledWith(new Set(["a", "b"]));
  });
});

describe("shortcut bindings — an open popover owns the keyboard", () => {
  afterEach(() => setPickerOpen(false));

  it("does not edit the document from unmodified canvas keys", () => {
    setPickerOpen(true);
    const commitSnapshot = vi.fn();
    const ctx = makeCtx([rect("a"), rect("b")], ["a"], { commitSnapshot });

    expect(handleShortcut(key({ key: "Delete" }), ctx)).toBe(false);
    expect(commanded("delete")).toBe(0);

    expect(handleShortcut(key({ key: "ArrowRight", code: "ArrowRight" }), ctx)).toBe(false);
    expect(commitSnapshot).not.toHaveBeenCalled();

    expect(handleShortcut(key({ key: "v", code: "KeyV" }), ctx)).toBe(false);
    expect(ctx.setActiveTool).not.toHaveBeenCalled();

    expect(handleShortcut(key({ key: "Tab" }), ctx)).toBe(false);
  });

  it("still runs chorded commands such as undo and save", () => {
    setPickerOpen(true);
    const triggerSave = vi.fn();
    const ctx = makeCtx([rect("a")], ["a"], { triggerSave });

    expect(handleShortcut(key({ key: "z", code: "KeyZ", meta: true }), ctx)).toBe(true);
    expect(ctx.handleUndo).toHaveBeenCalledTimes(1);

    expect(handleShortcut(key({ key: "s", code: "KeyS", meta: true }), ctx)).toBe(true);
    expect(triggerSave).toHaveBeenCalledTimes(1);
  });
});
