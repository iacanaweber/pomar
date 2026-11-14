import { useId } from "react";
import type { PerformanceResponse } from "../../types";
import { monthTicks, niceTicks, shortWeek } from "../../lib/chart";
import { money, moneyCompact, signedMoney } from "../../lib/format";
import { Plot, PointMark } from "../chart/Plot";

type Points = NonNullable<PerformanceResponse["points"]>;

/** O dinheiro que entrou, acumulado semana a semana: parte do patrimônio do início da
 *  janela e soma o fluxo líquido de cada semana seguinte. É a mesma conta do `invested`
 *  do servidor (fluxos de `pontos[1:]`, provento como saída), então na ponta o vão até o
 *  patrimônio é o `market_gain`. Em centavos, para a soma não arrastar resíduo. */
export function enteredSeries(points: Points): number[] {
  let acc = Math.round((points[0]?.total_value ?? 0) * 100);
  return points.map((p, i) => {
    if (i > 0) acc += Math.round((p.flow_net ?? 0) * 100);
    return acc / 100;
  });
}

/** Patrimônio × dinheiro que entrou: o desenho da frase de aporte × mercado.
 *
 *  As duas linhas sobem juntas numa carteira que recebe aporte; o que importa é o VÃO
 *  entre elas, que é o que a carteira fez com o dinheiro. Verde onde o patrimônio passou
 *  do que entrou, vermelho onde ficou abaixo. Eixo sem zero forçado: é linha, não barra,
 *  e com zero as duas virariam um traço só no topo. */
export function WealthChart({
  points,
  active,
  onActive,
}: {
  points: Points;
  active: number | null;
  onActive: (i: number | null) => void;
}) {
  const id = useId().replace(/:/g, "");
  const entrou = enteredSeries(points);
  const valores = points.map((p) => p.total_value);
  const todos = [...entrou, ...valores];
  const yTicks = niceTicks(Math.min(...todos), Math.max(...todos), 4);
  const ativo = active ?? points.length - 1;
  const mercado = Math.round((valores[ativo] - entrou[ativo]) * 100) / 100;

  return (
    <>
      <Plot
        n={points.length}
        yTicks={yTicks}
        yFormat={moneyCompact}
        xTicks={(w) =>
          monthTicks(
            points.map((p) => p.week_end),
            Math.max(2, Math.floor(w / 46)),
          )
        }
        active={active}
        onActive={onActive}
        ariaLabel={`Patrimônio ${money(valores[valores.length - 1])}; dinheiro que entrou ${money(
          entrou[entrou.length - 1],
        )}`}
      >
        {({ x, y, top, bottom }) => {
          const pts = (vs: number[]) => vs.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`);
          const linhaV = `M${pts(valores).join(" L")}`;
          const linhaE = `M${pts(entrou).join(" L")}`;
          // O vão: ida pelo patrimônio, volta pelo que entrou.
          const vao = `${linhaV} L${pts(entrou).reverse().join(" L")} Z`;
          // Recortes acima e abaixo da linha do que entrou: o mesmo vão pinta de verde de
          // um lado e de vermelho do outro, inclusive quando as linhas se cruzam.
          const xa = x(0).toFixed(1);
          const xb = x(points.length - 1).toFixed(1);
          const acima = `M${xa},${top - 40} L${pts(entrou).join(" L")} L${xb},${top - 40} Z`;
          const abaixo = `M${xa},${bottom + 40} L${pts(entrou).join(" L")} L${xb},${bottom + 40} Z`;
          return (
            <>
              <defs>
                <clipPath id={`${id}-acima`}>
                  <path d={acima} />
                </clipPath>
                <clipPath id={`${id}-abaixo`}>
                  <path d={abaixo} />
                </clipPath>
              </defs>
              <path d={vao} className="wealth-gain" clipPath={`url(#${id}-acima)`} />
              <path d={vao} className="wealth-loss" clipPath={`url(#${id}-abaixo)`} />
              <path d={linhaE} className="wealth-entered" />
              <path d={linhaV} className="wealth-value" />
              {points.map((p, i) => (
                <PointMark
                  key={p.week_of}
                  cx={x(i)}
                  cy={y(p.total_value)}
                  late={p.late}
                  estimated={p.rf_estimated != null}
                />
              ))}
              {active != null && (
                <>
                  <circle
                    cx={x(active)}
                    cy={y(entrou[active])}
                    r={3.5}
                    fill="var(--muted)"
                    className="chart-dot"
                  />
                  <circle
                    cx={x(active)}
                    cy={y(valores[active])}
                    r={4.5}
                    fill="var(--perf-hero)"
                    className="chart-dot"
                  />
                </>
              )}
            </>
          );
        }}
      </Plot>

      <p className="perf-readout">
        <span>
          Semana de <strong>{shortWeek(points[ativo].week_end)}</strong>:
        </span>
        <span className="perf-readout-item">
          <span
            className="perf-swatch"
            style={{ background: "var(--perf-hero)" }}
            aria-hidden="true"
          />
          patrimônio {money(valores[ativo])}
        </span>
        <span className="perf-readout-item">
          <span className="wealth-key" aria-hidden="true" />
          entrou {money(entrou[ativo])}
        </span>
        <span className="perf-readout-item">
          mercado{" "}
          <strong className={mercado >= 0 ? "perf-up" : "perf-down"}>{signedMoney(mercado)}</strong>
        </span>
      </p>
    </>
  );
}
