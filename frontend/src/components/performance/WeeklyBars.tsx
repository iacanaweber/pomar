import type { PerformanceResponse } from "../../types";
import { monthTicks, niceTicks, weeklyFromCumulative } from "../../lib/chart";
import { signedPct } from "../../lib/format";
import { Plot, PointMark } from "../chart/Plot";
import { VoltarUltima, WeekLabel } from "./WeekLabel";

type Points = NonNullable<PerformanceResponse["points"]>;

/** Retorno semana a semana: uma barra por semana, com o CDI como linha de referência.
 *
 *  Uma semana sozinha é quase só ruído. O gráfico serve para achar a semana que explica
 *  um salto da curva, e a nota abaixo diz isso, para ninguém julgar a carteira por ele.
 *
 *  O CDI semanal é quase constante (~0,2%), então ele é UMA linha na média da janela, no
 *  azul que ele tem na curva. Um tracinho por barra virava uma faixa com mais de vinte
 *  semanas no celular, e colado no zero. O CDI de cada semana fica na leitura. */
export function WeeklyBars({
  points,
  cdi,
  active,
  onActive,
  onVoltar,
}: {
  points: Points;
  /** Acumulado do CDI na mesma base da curva, quando a série existe. */
  cdi: (number | null)[] | null;
  active: number | null;
  onActive: (i: number | null, pointerType?: string) => void;
  onVoltar?: () => void;
}) {
  const semana = points.map((p, i) => (i === 0 ? null : (p.twr_period ?? null)));
  const cdiSemana = cdi ? weeklyFromCumulative(cdi) : null;
  const cdiValidos = (cdiSemana ?? []).filter(
    (v, i): v is number => v != null && semana[i] != null,
  );
  const cdiMedia = cdiValidos.length
    ? cdiValidos.reduce((a, b) => a + b, 0) / cdiValidos.length
    : null;
  const todos = [...semana, cdiMedia].filter((v): v is number => v != null);
  const yTicks = niceTicks(Math.min(0, ...todos), Math.max(0, ...todos, 0.005), 3);
  const passoY = yTicks.length > 1 ? yTicks[1] - yTicks[0] : 0.01;
  const yFormat = (v: number) => signedPct(v, passoY >= 0.01 ? 0 : 1);
  const ativo = active ?? points.length - 1;

  return (
    <>
      <Plot
        n={points.length}
        size="sm"
        // A última barra é centrada na borda: meia largura (até 9px) cai na margem.
        marginRight={12}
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
              {cdiMedia != null && (
                <>
                  <line
                    x1={left}
                    x2={right}
                    y1={y(cdiMedia)}
                    y2={y(cdiMedia)}
                    className="bar-cdi-line"
                  />
                </>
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
        <WeekLabel weekEnd={points[ativo].week_end} lida={active != null} />
        <span className="perf-readout-item">
          carteira{" "}
          <strong className={(semana[ativo] ?? 0) >= 0 ? "perf-up" : "perf-down"}>
            {signedPct(semana[ativo], 2)}
          </strong>
        </span>
        {/* A linha é o CDI MÉDIO da janela; o da semana lida é outro número, e os dois
            vêm escritos para o traço não ser lido como o da semana. */}
        {cdiMedia != null && (
          <span className="perf-readout-item">
            <span className="bar-cdi-key" aria-hidden="true" />
            CDI médio {signedPct(cdiMedia, 2)}/sem.
            {cdiSemana?.[ativo] != null && ` · na semana ${signedPct(cdiSemana[ativo], 2)}`}
          </span>
        )}
        <VoltarUltima onVoltar={onVoltar} />
      </p>
    </>
  );
}
