export declare const EFFECT_CALL: RegExp;
export declare const EFFECT_NAMES: Set<string>;
export declare function stripNonCode(source: string): string;
export declare function scanEffects(source: string): {
  counts: { useEffect: number; useLayoutEffect: number; useSignalEffect: number; effect: number };
  imports: string[];
};
export declare const SCANNED_EXTENSIONS: Set<string>;
export declare const SKIPPED_DIRS: Set<string>;
export declare function sourceFiles(root: string, dir?: string): { abs: string; rel: string }[];
export declare function scanRepository(root?: string): {
  effect: Record<string, number>;
  layout: Record<string, number>;
  imports: Record<string, string[]>;
};
