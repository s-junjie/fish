export function SectionMark({
  size = 13,
  className = "",
  strokeWidth = 1.75
}: {
  size?: number;
  className?: string;
  strokeWidth?: number;
}) {
  const stroke = {
    stroke: "currentColor",
    strokeWidth,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    fill: "none"
  } as const;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <rect x="2" y="2" width="20" height="20" rx="5" {...stroke} />
      <path d="M2 10H10V2" {...stroke} />
    </svg>
  );
}
