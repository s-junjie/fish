import type { BooleanOp } from "../core/dsl/types";

interface BooleanMarkProps {
  op?: BooleanOp;
  size?: number;
  className?: string;
}

export function BooleanMark({ op = "union", size = 13, className = "" }: BooleanMarkProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 14 14" fill="none" className={className} aria-hidden="true">
      {op === "subtract" ? (
        <>
          <path d="M2 2H9V5H5V9H2V2Z" fill="currentColor" />
          <rect x="5" y="5" width="7" height="7" rx="0.8" stroke="currentColor" strokeWidth="1.2" opacity="0.6" />
        </>
      ) : op === "intersect" ? (
        <>
          <rect x="2" y="2" width="7" height="7" rx="0.8" stroke="currentColor" strokeWidth="1.2" opacity="0.55" />
          <rect x="5" y="5" width="7" height="7" rx="0.8" stroke="currentColor" strokeWidth="1.2" opacity="0.55" />
          <path d="M5 5H9V9H5V5Z" fill="currentColor" />
        </>
      ) : op === "exclude" ? (
        <path
          fillRule="evenodd"
          clipRule="evenodd"
          d="M2 2H9V5H12V12H5V9H2V2ZM5 5V9H9V5H5Z"
          fill="currentColor"
        />
      ) : (
        <path d="M2 2H9V5H12V12H5V9H2V2Z" fill="currentColor" />
      )}
    </svg>
  );
}
