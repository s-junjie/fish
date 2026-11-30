export declare const MAX_COMMENTS: number;
export declare const MAX_COMMENT_LINES: number;

export interface ChangedSourceFile {
  abs: string;
  rel: string;
}

export interface CommentSpan {
  startLine: number;
  endLine: number;
  lines: number;
  text: string;
}

export type CommentViolation =
  | { file: string; rule: "count"; value: number; limit: number }
  | {
      file: string;
      rule: "length";
      line: number;
      endLine: number;
      value: number;
      limit: number;
      text: string;
    };

export interface FileAnalysis {
  file: string;
  comments: CommentSpan[];
  violations: CommentViolation[];
}

export declare function isTestFile(rel: string): boolean;
export declare function changedSourceFiles(root?: string): ChangedSourceFile[];
export declare function analyzeSource(source: string, rel: string): FileAnalysis;
export declare function runCommentLint(root?: string): {
  checked: FileAnalysis[];
  violations: CommentViolation[];
};
