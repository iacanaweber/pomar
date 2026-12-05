import { useId } from "react";
import type { XTick } from "../../lib/chart";
import { niceTicks } from "../../lib/chart";
import { moneyCompact } from "../../lib/format";
import { Plot, PointMark } from "../../components/chart/Plot";
import { stackBands, type Layer } from "./layers";

/** Área empilhada do saldo: as camadas de baixo para cima e o rendimento no topo.
 *
 *  O rendimento é a faixa entre o que entrou e o saldo. Quando ele fica negativo (fundo
 *  multimercado num mês ruim), a faixa desce sobre o que entrou e muda de cor: perder
 *  dinheiro não pode parecer rendimento. Um fio da cor do card separa as camadas. */
export function StackedArea({
  layers,
  returns,
  returnsColor,
  xTicks,
  active,
  onActive,
  ariaLabel,
  estimated,
}: {
  layers: Layer[];
  returns: number[];
  returnsColor: string;
  xTicks: (w: number) => XTick[];
  active: number | null;
  onActive: (i: number | null, pointerType?: string) => void;
  ariaLabel: string;
  /** Pontos com cota projetada ou aporte previsto: anel vazado no topo. */
  estimated?: boolean[];
}) {
  const id = useId().replace(/:/g, "");
  const n = returns.length;
  const { bands, top: topo } = stackBands(layers, n);
  const ganho = topo.map((t, i) => t + Math.max(0, returns[i]));
  const perda = topo.map((t, i) => t + Math.min(0, returns[i]));
  const todos = [0, ...ganho, ...perda];
  const yTicks = niceTicks(Math.min(...todos), Math.max(...todos), 4);

  return (
    <Plot
      n={n}
      yTicks={yTicks}
      yFormat={moneyCompact}
      xTicks={xTicks}
      active={active}
      onActive={onActive}
      ariaLabel={ariaLabel}
    >
      {({ x, y }) => {
        const pt = (i: number, v: number) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`;
        const area = (lo: number[], hi: number[]) =>
          `M${hi.map((v, i) => pt(i, v)).join(" L")} L${lo
            .map((v, i) => [i, v] as const)
            .reverse()
            .map(([i, v]) => pt(i, v))
            .join(" L")} Z`;
        const linha = (vs: number[]) => `M${vs.map((v, i) => pt(i, v)).join(" L")}`;
        return (
          <>
            <defs>
              {bands
                .filter((b) => b.hatched)
                .map((b) => (
                  <pattern
                    key={b.key}
                    id={`${id}-${b.key}`}
                    width={6}
                    height={6}
                    patternUnits="userSpaceOnUse"
                    patternTransform="rotate(45)"
                  >
                    <rect width={6} height={6} style={{ fill: b.color, opacity: 0.22 }} />
                    <line
                      x1={0}
                      y1={0}
                      x2={0}
                      y2={6}
                      style={{ stroke: b.color, strokeWidth: 2.5 }}
                    />
                  </pattern>
                ))}
            </defs>
            {bands.map((b) => (
              <path
                key={b.key}
                d={area(b.lo, b.hi)}
                style={{ fill: b.hatched ? `url(#${id}-${b.key})` : b.color }}
                className="prev-band"
              />
            ))}
            <path d={area(topo, ganho)} style={{ fill: returnsColor }} className="prev-band" />
            <path d={area(perda, topo)} className="prev-band prev-loss" />
            {bands.map((b) => (
              <path key={`s${b.key}`} d={linha(b.hi)} className="prev-sep" />
            ))}
            {estimated?.map((e, i) =>
              e ? <PointMark key={i} cx={x(i)} cy={y(ganho[i])} estimated /> : null,
            )}
          </>
        );
      }}
    </Plot>
  );
}

/** Amostra de cor da legenda e da leitura; hachurada para o que veio antes do 1º extrato. */
export function Swatch({ color, hatched }: { color: string; hatched?: boolean }) {
  return (
    <span
      className={`perf-swatch ${hatched ? "prev-swatch-hatch" : ""}`}
      style={{ background: hatched ? undefined : color, color }}
      aria-hidden="true"
    />
  );
}
