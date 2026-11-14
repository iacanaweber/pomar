import { lineCap } from "./series";

/** Amostra de LINHA (cor + traço), no lugar do quadrado de cor: duas séries de mesma
 *  matiz só se distinguem pelo traço, e um quadrado escondia justamente isso. */
export function SeriesSwatch({
  color,
  dash,
  width = 18,
  strong = false,
}: {
  color: string;
  dash: string;
  width?: number;
  strong?: boolean;
}) {
  return (
    <svg className="perf-swatch-line" width={width} height={8} aria-hidden="true">
      <line
        x1={1}
        x2={width - 1}
        y1={4}
        y2={4}
        stroke={color}
        strokeWidth={strong ? 3 : 2.5}
        strokeDasharray={dash === "0" ? undefined : dash}
        strokeLinecap={lineCap(dash)}
      />
    </svg>
  );
}
