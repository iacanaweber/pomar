import { useState } from "react";
import type { ContributionPace } from "../types";
import { niceTicks } from "../lib/chart";
import { isoToBR, money, moneyCompact, monthBR, signedMoney } from "../lib/format";
import { Plot } from "./chart/Plot";
import { Tooltip } from "./Tooltip";

/** "2026-04" + k meses -> "2027-04". */
function somaMeses(yyyyMm: string, k: number): string {
  const [a, m] = yyyyMm.split("-").map(Number);
  const t = a * 12 + (m - 1) + k;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}

/** "2026-10-27" -> "27/10". */
const diaMes = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

/** Ritmo de aporte: quanto dinheiro novo entra por mês, com os meses à vista.
 *
 *  O número grande é a MÉDIA dos últimos 12 meses completos (ou dos que existem): é o que
 *  entrou no ano ÷ 12, e é ele que a Projeção e o prazo até o alvo usam. A mediana dos três
 *  últimos vem embaixo como ritmo recente, o contraponto que um 13º não infla. As barras
 *  mostram de onde a média sai: um mês negativo (venda líquida) puxa a média, e isso tem
 *  de estar à vista, não escondido num número só. */
export function PaceCard({
  ritmo,
  compact = false,
}: {
  ritmo: ContributionPace | undefined;
  /** Sem as barras: no Plantar o card fica entre o diagnóstico e o formulário, e no
   *  celular empurrava a ação principal da tela para baixo. */
  compact?: boolean;
}) {
  const [hover, setHover] = useState<number | null>(null);
  if (!ritmo) return null;

  const meses = ritmo.months ?? [];
  const n = ritmo.pace_months ?? 0;
  const usados = meses.slice(-n);
  const primeiro = meses[0]?.month;
  const de = usados[0] ? monthBR(usados[0].month) : null;
  const ate = usados.length ? monthBR(usados[usados.length - 1].month) : null;
  // O mês de aporte vai do dia `cycle_start_day` do mês anterior ao dia anterior a ele
  // neste, com o nome do mês em que termina (novembro = 27/10 a 26/11).
  const inicioDoMes = ritmo.cycle_start_day ?? 1;
  const andamento = ritmo.in_progress ?? null;

  const origem =
    n === 0
      ? null
      : n === 1
        ? `média de 1 mês completo (${ate})`
        : n >= 12
          ? `média dos últimos 12 meses, ${de} a ${ate}`
          : `média dos ${n} meses completos, ${de} a ${ate}`;
  // Doze meses completos existem quando o 12º fecha: no dia em que começaria o 13º.
  const viraAnual =
    n > 0 && n < 12 && primeiro
      ? meses[0]?.start
        ? isoToBR(`${somaMeses(meses[0].start.slice(0, 7), 12)}${meses[0].start.slice(7)}`)
        : monthBR(somaMeses(primeiro, 12))
      : null;

  const lido = hover != null && hover < meses.length ? hover : null;
  const ativo = lido ?? meses.length - 1;
  const valores = meses.map((m) => m.net);
  const maximo = Math.max(0, ...valores, ritmo.pace ?? 0, 1);
  const minimo = Math.min(0, ...valores);
  // Um mês de −R$ 255 não merece um quarto da altura com "−R$ 5 mil": abaixo de 10% do
  // máximo o eixo começa no zero e a barra negativa aparece como um traço vermelho.
  const yTicks = niceTicks(-minimo < maximo * 0.1 ? 0 : minimo, maximo, 3);
  const faixaY = yTicks[yTicks.length - 1] - yTicks[0] || 1;
  // O rótulo de tick colado na linha da média era lido como o valor dela; o "R$ 0" da
  // base caía em cima da primeira barra e não diz nada que a linha de base não diga.
  const yFormat = (v: number) =>
    v === 0 || (ritmo.pace != null && Math.abs(v - ritmo.pace) < faixaY * 0.12)
      ? ""
      : moneyCompact(v);

  return (
    <section className="card perf pace-card">
      <h3>
        <Tooltip metricKey="ritmo_aporte">
          <span>Ritmo de aporte</span>
        </Tooltip>
      </h3>

      {ritmo.pace != null ? (
        <div className="pace-head">
          <p className="flush">
            <strong className="pace-valor">{money(ritmo.pace)}</strong>
            <span className="muted">/mês</span>
          </p>
          <p className="muted fine-print flush">
            {origem}
            {viraAnual && ` · vira média móvel de 12 meses em ${viraAnual}`}
          </p>
        </div>
      ) : (
        <p className="muted flush">
          {ritmo.warnings?.[0] ??
            (meses.length
              ? "Sem dinheiro líquido entrando nos meses completos: não há ritmo para medir."
              : "Ainda não há mês completo de aportes para medir o ritmo.")}
        </p>
      )}

      {ritmo.recent_median != null && ritmo.pace != null && (
        <p className="flush pace-recente">
          Ritmo recente: <strong>{money(ritmo.recent_median)}/mês</strong>
          <span className="muted">
            {" "}
            · mediana dos últimos {ritmo.recent_median_months} meses, menos sensível a um mês fora
            da curva.
          </span>
        </p>
      )}

      {!compact && meses.length > 1 && (
        <>
          <Plot
            n={meses.length}
            size="sm"
            band
            yTicks={yTicks}
            yFormat={yFormat}
            xTicks={(w) => {
              const passo = Math.max(1, Math.ceil(meses.length / Math.max(2, Math.floor(w / 44))));
              return meses
                .map((m, i) => ({ i, label: monthBR(m.month).replace(/\/\d{2}(\d{2})$/, "/$1") }))
                .filter((_, i) => (meses.length - 1 - i) % passo === 0);
            }}
            active={lido}
            onActive={(i) => setHover(i)}
            ariaLabel={`Dinheiro líquido por mês: ${meses
              .map((m) => `${monthBR(m.month)} ${money(m.net)}`)
              .join(", ")}`}
          >
            {({ x, y, left, right }) => {
              const larg = Math.max(6, Math.min(26, ((right - left) / meses.length) * 0.6));
              return (
                <>
                  {meses.map((m, i) => {
                    const y0 = y(0);
                    const y1 = y(m.net);
                    return (
                      <rect
                        key={m.month}
                        x={x(i) - larg / 2}
                        width={larg}
                        y={Math.min(y0, y1)}
                        height={Math.max(1, Math.abs(y1 - y0))}
                        rx={2}
                        className={`bar ${m.net >= 0 ? "bar-up" : "bar-down"} ${
                          lido != null && lido !== i ? "bar-dim" : ""
                        }`}
                      />
                    );
                  })}
                  {ritmo.pace != null && (
                    <>
                      <line
                        x1={left}
                        x2={right}
                        y1={y(ritmo.pace)}
                        y2={y(ritmo.pace)}
                        className="pace-media"
                      />
                      <text
                        x={right}
                        y={y(ritmo.pace) - 5}
                        textAnchor="end"
                        className="chart-tick chart-tick-y"
                      >
                        média {moneyCompact(ritmo.pace)}
                      </text>
                    </>
                  )}
                </>
              );
            }}
          </Plot>
          <p className="perf-readout">
            <span>
              <strong>{monthBR(meses[ativo].month)}</strong>
              {inicioDoMes > 1 &&
                meses[ativo].start &&
                ` · ${diaMes(meses[ativo].start)} a ${diaMes(meses[ativo].end)}`}
              :
            </span>
            <span className="perf-readout-item">
              <strong className={meses[ativo].net >= 0 ? "perf-up" : "perf-down"}>
                {signedMoney(meses[ativo].net)}
              </strong>{" "}
              líquido
            </span>
            {meses[ativo].dividends > 0 && (
              <span className="perf-readout-item muted">
                {money(meses[ativo].dividends)} de proventos já descontados
              </span>
            )}
          </p>
        </>
      )}

      <p className="muted fine-print flush">
        Dinheiro líquido: compras e depósitos, menos vendas, resgates e proventos.
        {inicioDoMes > 1 &&
          ` Cada mês vai do dia ${inicioDoMes} do mês anterior ao dia ${
            inicioDoMes - 1
          }, para o aporte do salário da virada cair num mês só.`}
        {andamento &&
          ` ${monthBR(andamento.month)} (${diaMes(andamento.start)} a ${diaMes(
            andamento.end,
          )}) ainda está em andamento e entra na conta quando fechar.`}
      </p>

      {ritmo.slow && ritmo.reference != null && (
        <p className="muted fine-print flush">
          Ritmo abaixo do habitual: os dois últimos meses ficaram abaixo de 75% de{" "}
          {money(ritmo.reference)}
          {ritmo.reference_source === "aporte_default" ? ", o aporte do Plantar" : ""}.
        </p>
      )}
    </section>
  );
}
