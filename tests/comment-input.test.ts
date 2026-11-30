import { describe, it, expect } from "vitest";
import { resizeCommentTextarea } from "../src/ui/comments/CommentInput";

function mockTextarea(scrollHeight: number): HTMLTextAreaElement {
  return {
    style: { height: "", overflowY: "" },
    get scrollHeight() {
      return scrollHeight;
    }
  } as unknown as HTMLTextAreaElement;
}

describe("resizeCommentTextarea", () => {
  it("expands height to match scrollHeight when content wraps", () => {
    const el = mockTextarea(54);
    resizeCommentTextarea(el);
    expect(el.style.height).toBe("54px");
    expect(el.style.overflowY).toBe("hidden");
  });

  it("clamps height at 120px and enables vertical scrolling for very long comments", () => {
    const el = mockTextarea(240);
    resizeCommentTextarea(el);
    expect(el.style.height).toBe("120px");
    expect(el.style.overflowY).toBe("auto");
  });
});
