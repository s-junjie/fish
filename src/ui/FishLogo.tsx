import { MARK, MARK_CELLS } from "./fish-mark";

interface FishLogoProps {
  size?: number;
  className?: string;
  lod?: boolean;
  highlight?: boolean;
}

const MARQUEE_STEPS = [0, 1, 2, 7, -1, 3, 6, 5, 4] as const;

export function FishLogo({ size = 18, className = "", lod, highlight }: FishLogoProps) {
  const isLod = lod ?? size <= 16;

  if (isLod) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 16 16"
        fill="none"
        aria-hidden="true"
        className={`${className} ${highlight ? "drop-shadow-[0_0_6px_rgba(232,163,61,0.7)]" : ""}`}
      >
        <rect
          x={5.4}
          y={5.4}
          width={5.2}
          height={5.2}
          rx={5.2 / 18}
          className={`fill-brand ${highlight ? "animate-pulse" : ""}`}
        />
      </svg>
    );
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${MARK.box} ${MARK.box}`}
      fill="none"
      aria-hidden="true"
      className={className}
    >
      {highlight && (
        <style>{`
          @keyframes fish-marquee {
            0%, 11% {
              fill: #e8a33d;
              opacity: 1;
              filter: drop-shadow(0 0 2px rgba(232, 163, 61, 0.85));
            }
            12.5%, 100% {
              fill: #ECF3F8;
              opacity: 0.9;
              filter: none;
            }
          }
          .fish-cell-marquee {
            animation: fish-marquee 5.6s infinite ease-in-out;
          }
        `}</style>
      )}

      {MARK_CELLS.map((cell, index) => {
        const step = MARQUEE_STEPS[index];
        const isCenter = cell.lit;

        if (highlight) {
          if (isCenter) {
            return (
              <rect
                key={`${cell.x}-${cell.y}`}
                x={cell.x}
                y={cell.y}
                width={MARK.cell}
                height={MARK.cell}
                rx={MARK.rx}
                className="fill-ink opacity-90"
              />
            );
          }
          const delayMs = -(8 - step) * 700;
          return (
            <rect
              key={`${cell.x}-${cell.y}`}
              x={cell.x}
              y={cell.y}
              width={MARK.cell}
              height={MARK.cell}
              rx={MARK.rx}
              className="fill-ink opacity-90 fish-cell-marquee"
              style={{ animationDelay: `${delayMs}ms` }}
            />
          );
        }

        return (
          <rect
            key={`${cell.x}-${cell.y}`}
            x={cell.x}
            y={cell.y}
            width={MARK.cell}
            height={MARK.cell}
            rx={MARK.rx}
            className={cell.lit ? "fill-brand" : "fill-ink opacity-90"}
          />
        );
      })}
    </svg>
  );
}
