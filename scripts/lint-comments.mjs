import { MAX_COMMENT_LINES, MAX_COMMENTS, runCommentLint } from "./lib/comment-lint.mjs";

const { checked, violations } = runCommentLint();

if (checked.length === 0) {
  console.log("Comment lint: no modified or new source files to check.");
} else {
  console.log(`Comment lint: checked ${checked.length} modified/new source file(s).`);
}

if (violations.length > 0) {
  console.error(
    `\nComment lint failed: ${violations.length} violation(s) ` +
      `(limit: ${MAX_COMMENTS} comments per file, ${MAX_COMMENT_LINES} lines per comment).\n`
  );
  for (const v of violations) {
    if (v.rule === "count") {
      console.error(`  ${v.file}: ${v.value} comments (limit ${v.limit})`);
    } else {
      console.error(
        `  ${v.file}:${v.line}-${v.endLine}: comment spans ${v.value} lines ` +
          `(limit ${v.limit}) — ${v.text}`
      );
    }
  }
  console.error("\nRemove comments until the lint passes.");
  process.exit(1);
}

console.log("Comment lint passed.");
