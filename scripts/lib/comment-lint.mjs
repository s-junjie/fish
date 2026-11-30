import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

export const MAX_COMMENTS = 3;
export const MAX_COMMENT_LINES = 3;

const EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts", ".css"]);
const IGNORED_DIRS = new Set([
  "node_modules",
  "dist",
  "dist-plugins",
  "release",
  "release-site",
  "coverage",
  ".git",
]);
const MAX_FILE_BYTES = 4 * 1024 * 1024;
const TEST_FILE_PATTERN = /\.(test|spec)\.[^./]+$/;

export function isTestFile(rel) {
  const segments = rel.replace(/\\/g, "/").split("/");
  return segments.includes("tests") || TEST_FILE_PATTERN.test(segments[segments.length - 1]);
}

function gitList(root, args) {
  try {
    return execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return "";
  }
}

export function changedSourceFiles(root = process.cwd()) {
  const names = new Set();
  for (const out of [
    gitList(root, ["diff", "--name-only", "HEAD"]),
    gitList(root, ["ls-files", "--others", "--exclude-standard"]),
  ]) {
    for (const line of out.split("\n")) {
      const name = line.trim();
      if (name) names.add(name);
    }
  }

  const files = [];
  for (const name of names) {
    const abs = path.resolve(root, name);
    if (!EXTENSIONS.has(path.extname(abs))) continue;
    const rel = path.relative(root, abs);
    if (rel.startsWith("..") || path.isAbsolute(rel)) continue;
    const posix = rel.split(path.sep).join("/");
    if (posix.split("/").some((seg) => IGNORED_DIRS.has(seg))) continue;
    if (isTestFile(posix)) continue;
    if (!existsSync(abs) || !statSync(abs).isFile()) continue;
    if (statSync(abs).size > MAX_FILE_BYTES) continue;
    files.push({ abs, rel: posix });
  }
  return files.sort((a, b) => a.rel.localeCompare(b.rel));
}

function scanRegex(source, start) {
  const n = source.length;
  let i = start + 1;
  let inClass = false;
  while (i < n) {
    const c = source[i];
    if (c === "\n" || c === "\r") return -1;
    if (c === "\\") {
      i += 2;
      continue;
    }
    if (c === "[") {
      inClass = true;
      i += 1;
      continue;
    }
    if (c === "]") {
      inClass = false;
      i += 1;
      continue;
    }
    if (c === "/" && !inClass) {
      i += 1;
      while (i < n && /[A-Za-z]/.test(source[i])) i += 1;
      return i;
    }
    i += 1;
  }
  return -1;
}

function lexComments(source) {
  const comments = [];
  const n = source.length;
  let i = 0;
  let lastKind = "other";

  while (i < n) {
    const c = source[i];

    if (/\s/.test(c)) {
      i += 1;
      continue;
    }

    if (c === "/" && source[i + 1] === "/") {
      if (source[i - 1] === ":") {
        i += 2;
        continue;
      }
      const start = i;
      i += 2;
      while (i < n && source[i] !== "\n" && source[i] !== "\r") i += 1;
      comments.push({ start, end: i, kind: "line" });
      continue;
    }

    if (c === "/" && source[i + 1] === "*") {
      const start = i;
      i += 2;
      while (i < n && !(source[i] === "*" && source[i + 1] === "/")) i += 1;
      i = Math.min(n, i + 2);
      comments.push({ start, end: i, kind: "block" });
      continue;
    }

    if (c === '"' || c === "'" || c === "`") {
      i += 1;
      while (i < n) {
        if (source[i] === "\\") {
          i += 2;
          continue;
        }
        if (source[i] === c) {
          i += 1;
          break;
        }
        i += 1;
      }
      lastKind = "value";
      continue;
    }

    if (c === "/") {
      const regexEnd = lastKind === "value" ? -1 : scanRegex(source, i);
      if (regexEnd > i) {
        i = regexEnd;
        lastKind = "value";
      } else {
        i += 1;
        lastKind = "other";
      }
      continue;
    }

    if (/[A-Za-z0-9_$]/.test(c)) {
      const start = i;
      while (i < n && /[A-Za-z0-9_$]/.test(source[i])) i += 1;
      const word = source.slice(start, i);
      lastKind = word === "return" || word === "throw" || word === "case" ? "other" : "value";
      continue;
    }

    if (/[)\]}]/.test(c)) {
      lastKind = "value";
    } else {
      lastKind = "other";
    }
    i += 1;
  }

  return comments.sort((a, b) => a.start - b.start);
}

function lineStarts(source) {
  const starts = [0];
  for (let i = 0; i < source.length; i += 1) {
    if (source[i] === "\n") starts.push(i + 1);
  }
  return starts;
}

function lineAt(starts, pos) {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= pos) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

export function analyzeSource(source, rel) {
  const raw = lexComments(source);
  const groups = [];
  for (const comment of raw) {
    const prev = groups[groups.length - 1];
    if (
      prev &&
      prev.kind === "line" &&
      comment.kind === "line" &&
      /^\s*$/.test(source.slice(prev.end, comment.start))
    ) {
      prev.end = comment.end;
    } else {
      groups.push({ ...comment });
    }
  }

  const starts = lineStarts(source);
  const comments = groups.map((group) => {
    const startLine = lineAt(starts, group.start);
    const endLine = lineAt(starts, Math.max(group.start, group.end - 1));
    const firstLineEnd = source.indexOf("\n", group.start);
    const textEnd = firstLineEnd === -1 ? group.end : Math.min(firstLineEnd, group.end);
    return {
      startLine,
      endLine,
      lines: endLine - startLine + 1,
      text: source.slice(group.start, Math.min(textEnd, group.start + 120)).trim(),
    };
  });

  const violations = [];
  if (comments.length > MAX_COMMENTS) {
    violations.push({ file: rel, rule: "count", value: comments.length, limit: MAX_COMMENTS });
  }
  for (const comment of comments) {
    if (comment.lines > MAX_COMMENT_LINES) {
      violations.push({
        file: rel,
        rule: "length",
        line: comment.startLine,
        endLine: comment.endLine,
        value: comment.lines,
        limit: MAX_COMMENT_LINES,
        text: comment.text,
      });
    }
  }
  return { file: rel, comments, violations };
}

export function runCommentLint(root = process.cwd()) {
  const checked = [];
  const violations = [];
  for (const { abs, rel } of changedSourceFiles(root)) {
    const result = analyzeSource(readFileSync(abs, "utf8"), rel);
    checked.push(result);
    violations.push(...result.violations);
  }
  return { checked, violations };
}
