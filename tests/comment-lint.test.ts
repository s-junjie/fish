import { describe, expect, it } from "vitest";
import {
  analyzeSource,
  isTestFile,
  MAX_COMMENT_LINES,
  MAX_COMMENTS,
  runCommentLint,
} from "../scripts/lib/comment-lint.mjs";

describe("comment lint rule", () => {
  it("allows a three-line comment block", () => {
    expect(analyzeSource("// a\n// b\n// c\nconst x = 1;\n", "x.ts").violations).toEqual([]);
  });

  it("allows three separate comments", () => {
    const source = "// a\nconst a = 1;\n// b\nconst b = 2;\n// c\nconst c = 3;\n";
    const analysis = analyzeSource(source, "x.ts");
    expect(analysis.comments).toHaveLength(3);
    expect(analysis.violations).toEqual([]);
  });

  it("rejects a fourth separate comment", () => {
    const source = "// a\nconst a = 1;\n// b\nconst b = 2;\n// c\nconst c = 3;\n// d\n";
    const analysis = analyzeSource(source, "x.ts");
    expect(analysis.violations).toEqual([
      { file: "x.ts", rule: "count", value: 4, limit: MAX_COMMENTS },
    ]);
  });

  it("counts consecutive single-line comments as one comment", () => {
    const analysis = analyzeSource("// a\n// b\n// c\n// d\nconst x = 1;\n", "x.ts");
    expect(analysis.comments).toHaveLength(1);
    expect(analysis.violations).toEqual([
      {
        file: "x.ts",
        rule: "length",
        line: 1,
        endLine: 4,
        value: 4,
        limit: MAX_COMMENT_LINES,
        text: "// a",
      },
    ]);
  });

  it("rejects a block comment longer than three lines", () => {
    const analysis = analyzeSource("/* a\nb\nc\nd */\nconst x = 1;\n", "x.ts");
    expect(analysis.violations).toEqual([
      {
        file: "x.ts",
        rule: "length",
        line: 1,
        endLine: 4,
        value: 4,
        limit: MAX_COMMENT_LINES,
        text: "/* a",
      },
    ]);
  });

  it("does not count slashes inside strings, templates or regexes", () => {
    const source = [
      'const url = "http://example.com";',
      "const tpl = `a // b`;",
      "const re = /https?:\\/\\//;",
      "const div = 10 / 2;",
    ].join("\n");
    expect(analyzeSource(source, "x.ts").comments).toEqual([]);
  });

  it("finds JSX and CSS block comments", () => {
    expect(analyzeSource("const x = <div>{/* label */}</div>;", "x.tsx").comments).toHaveLength(1);
    expect(analyzeSource(".a { /* tone */ color: red; }", "a.css").comments).toHaveLength(1);
  });

  it("ignores test files and files under tests/", () => {
    expect(isTestFile("tests/foo.test.ts")).toBe(true);
    expect(isTestFile("tests/helpers/mock.ts")).toBe(true);
    expect(isTestFile("src/widget.spec.tsx")).toBe(true);
    expect(isTestFile("src/contests.ts")).toBe(false);
    expect(isTestFile("src/widget.tsx")).toBe(false);
  });

  it("passes on the current working tree", () => {
    expect(runCommentLint().violations).toEqual([]);
  });
});
