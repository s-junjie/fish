import fs from "node:fs";
import { injectDocumentBlock, readDocument, reportRepairs, REPAIRED_HINT } from "./doc-source";
import { parseLenientJson } from "../dsl/lenient-json";
import { normalizeDesignDocument } from "../dsl/normalize";
import type { NormalizationRepair } from "../dsl/normalize/shared";
import { applyOps } from "../ops/apply-ops";
import { compactDocumentJson, documentJson } from "../document-json";


export function apply(opsArg: string, file: string, opts: { json: boolean; out?: string; compact?: boolean }): number {
  const read = readDocument(file);
  if ("error" in read) {
    console.error(read.error);
    return read.code;
  }
  const { src, value: doc } = read;

  let ops: unknown;
  try {
    ops = parseLenientJson(opsArg.trim().startsWith("[") || opsArg.trim().startsWith("{") ? opsArg : fs.readFileSync(opsArg, "utf8"));
  } catch (err) {
    console.error(`ops: not valid JSON — ${err instanceof Error ? err.message : err}`);
    return 1;
  }

  const normalizeReport = normalizeDesignDocument(doc);
  const normalized = normalizeReport.document;
  const result = applyOps(normalized, ops);
  const repairs: NormalizationRepair[] = [];
  const serialized = opts.compact
    ? compactDocumentJson(result.doc, (repair) => repairs.push(repair))
    : documentJson(result.doc, (repair) => repairs.push(repair));
  const json = serialized.replace(/<\//g, "\\u003c/");
  const target = opts.out ?? src.file;
  const wantsJson = target.toLowerCase().endsWith(".json");
  const next = src.html && !wantsJson ? injectDocumentBlock(src.source, json) : json;
  fs.writeFileSync(target, next);

  const failed = result.outcomes.filter((o) => !o.ok);
  if (!opts.json) {
    console.log(`${target}`);
    for (const o of result.outcomes) {
      console.log(`  ${o.ok ? "ok  " : "FAIL"} ${o.op}${o.id ? ` ${o.id}` : ""} — ${o.detail}`);
    }
  }
  const inputLossy = reportRepairs(
    normalizeReport.repairs,
    src.file,
    REPAIRED_HINT,
    { info: false }
  );
  const outputLossy = reportRepairs(repairs, target, "Fix the op and apply it again.", { info: false });
  const lossy = inputLossy + outputLossy;
  const allRepairs = [...normalizeReport.repairs, ...repairs];
  if (opts.json) {
    console.log(
      JSON.stringify(
        {
          ok: failed.length === 0 && lossy === 0,
          file: target,
          outcomes: result.outcomes,
          ...(allRepairs.length > 0 ? { repairs: allRepairs } : {})
        },
        null,
        2
      )
    );
  }
  return failed.length === 0 && lossy === 0 ? 0 : 1;
}
