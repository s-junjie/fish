export function SectionMark({
  size = 13,
  className = "",
  strokeWidth = 1.5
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
    <svg width={size} height={size} viewBox="0 0 14 14" fill="none" className={className} aria-hidden="true">
      <rect x="1.2" y="1.2" width="11.6" height="11.6" rx="3" {...stroke} />
      <path d="M1.2 5.6H5.4V1.2" {...stroke} />
    </svg>
  );
}
