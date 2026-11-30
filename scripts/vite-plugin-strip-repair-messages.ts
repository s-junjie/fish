import type { Plugin } from "vite";
import ts from "typescript";

interface TextEdit {
  start: number;
  end: number;
  text: string;
}

function unwrapExpr(node: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) {
    node = node.expression;
  }
  return node;
}

export function stripRepairMessagesPlugin(): Plugin {
  return {
    name: "fish-strip-repair-messages",
    apply: "build",
    enforce: "pre",
    transform(code, id) {
      const normalized = id.replaceAll("\\", "/");
      if (!normalized.includes("/src/core/dsl/normalize/") || !normalized.endsWith(".ts")) {
        return null;
      }

      const sf = ts.createSourceFile(id, code, ts.ScriptTarget.Latest, true);
      const edits: TextEdit[] = [];

      const visit = (node: ts.Node) => {
        if (ts.isCallExpression(node)) {
          const expr = node.expression;
          if (
            ts.isPropertyAccessExpression(expr) &&
            expr.name.text === "push" &&
            expr.expression.getText(sf).endsWith("repairs")
          ) {
            for (const rawArg of node.arguments) {
              const arg = unwrapExpr(rawArg);
              if (!ts.isObjectLiteralExpression(arg)) continue;
              for (const prop of arg.properties) {
                if (ts.isPropertyAssignment(prop) && prop.name.getText(sf) === "message") {
                  edits.push({
                    start: prop.initializer.getStart(sf),
                    end: prop.initializer.getEnd(),
                    text: '""'
                  });
                } else if (ts.isShorthandPropertyAssignment(prop) && prop.name.text === "message") {
                  edits.push({
                    start: prop.getStart(sf),
                    end: prop.getEnd(),
                    text: 'message: ""'
                  });
                }
              }
            }
          } else if (
            ts.isIdentifier(expr) &&
            (expr.text === "drop" || expr.text === "note") &&
            node.arguments.length >= 2
          ) {
            const msgArg = node.arguments[1];
            edits.push({
              start: msgArg.getStart(sf),
              end: msgArg.getEnd(),
              text: '""'
            });
          }
        }
        ts.forEachChild(node, visit);
      };

      visit(sf);
      if (edits.length === 0) return null;

      edits.sort((a, b) => b.start - a.start);
      let out = code;
      for (const edit of edits) {
        out = out.slice(0, edit.start) + edit.text + out.slice(edit.end);
      }
      return { code: out, map: null };
    }
  };
}
