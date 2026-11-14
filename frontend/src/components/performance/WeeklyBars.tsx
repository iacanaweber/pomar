import type { PerformanceResponse } from "../../types";
import { monthTicks, niceTicks, shortWeek } from "../../lib/chart";
import { signedPct } from "../../lib/format";
import { Plot, PointMark } from "../chart/Plot";

type Points = NonNullable<PerformanceResponse["points"]>;

/** O CDI de cada semana, tirado do acumulado: (1+cᵢ)/(1+cᵢ₋₁) − 1. A primeira semana
 *  e as vizinhas de uma lacuna ficam sem valor, em vez de um número inventado. */
export function weeklyFromCumulative(acumulado: (number | null)[]): (number | null)[] {
  return acumulado.map((c, i) => {
    const antes = i > 0 ? acumulado[i - 1] : null;
    return c == null || antes == null ? null : (1 + c) / (1 + antes) - 1;
  });
}

/** Retorno semana a semana: uma barra por semana, com o CDI da semana por cima.
 *
 *  Uma semana sozinha é quase só ruído. O gráfico serve para achar a semana que explica
 *  um salto da curva, e a nota abaixo diz isso, para ninguém julgar a carteira por ele. */
export function WeeklyBars({
  points,
  cdi,
  active,
  onActive,
}: {
  points: Points;
  /** Acumulado do CDI na mesma base da curva, quando a série existe. */
  cdi: (number | null)[] | null;
  active: number | null;
  onActive: (i: number | null) => void;
}) {
  const semana = points.map((p, i) => (i === 0 ? null : (p.twr_period ?? null)));
  const cdiSemana = cdi ? weeklyFromCumulative(cdi) : null;
  const todos = [...semana, ...(cdiSemana ?? [])].filter((v): v is number => v != null);
  const yTicks = niceTicks(Math.min(0, ...todos), Math.max(0, ...todos, 0.005), 3);
  const passoY = yTicks.length > 1 ? yTicks[1] - yTicks[0] : 0.01;
  const yFormat = (v: number) => signedPct(v, passoY >= 0.01 ? 0 : 1);
  const ativo = active ?? points.length - 1;

  return (
    <>
      <Plot
        n={points.length}
        size="sm"
        yTicks={yTicks}
        yFormat={yFormat}
        xTicks={(w) =>
          monthTicks(
            points.map((p) => p.week_end),
            Math.max(2, Math.floor(w / 46)),
          )
        }
        active={active}
        onActive={onActive}
        ariaLabel={`Retorno de cada semana, ${semana.filter((v) => v != null && v < 0).length} semanas negativas de ${semana.filter((v) => v != null).length}`}
      >
        {({ x, y, left, right }) => {
          // Largura da barra pelo espaço entre semanas, com folga; nunca mais que 18px.
          const passoX = points.length > 1 ? (right - left) / (points.length - 1) : right - left;
          const larg = Math.max(3, Math.min(18, passoX * 0.6));
          return (
            <>
              {semana.map((v, i) => {
                if (v == null) return null;
                const y0 = y(0);
                const y1 = y(v);
                return (
                  <rect
                    key={points[i].week_of}
                    x={x(i) - larg / 2}
                    width={larg}
                    y={Math.min(y0, y1)}
                    height={Math.max(1, Math.abs(y1 - y0))}
                    rx={2}
                    className={`bar ${v >= 0 ? "bar-up" : "bar-down"} ${
                      active != null && active !== i ? "bar-dim" : ""
                    }`}
                  />
                );
              })}
              {cdiSemana?.map((c, i) =>
                c == null || semana[i] == null ? null : (
                  <line
                    key={`cdi${i}`}
                    x1={x(i) - larg / 2 - 3}
                    x2={x(i) + larg / 2 + 3}
                    y1={y(c)}
                    y2={y(c)}
                    className="bar-cdi"
                  />
                ),
              )}
              {semana.map((v, i) =>
                v == null ? null : (
                  <PointMark
                    key={`m${i}`}
                    cx={x(i)}
                    cy={y(v) + (v >= 0 ? -9 : 9)}
                    late={points[i].late}
                    estimated={points[i].rf_estimated != null}
                  />
                ),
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
          carteira{" "}
          <strong className={(semana[ativo] ?? 0) >= 0 ? "perf-up" : "perf-down"}>
            {signedPct(semana[ativo], 2)}
          </strong>
        </span>
        {cdiSemana && (
          <span className="perf-readout-item">
            <span className="bar-cdi-key" aria-hidden="true" />
            CDI {signedPct(cdiSemana[ativo], 2)}
          </span>
        )}
      </p>
    </>
  );
}
