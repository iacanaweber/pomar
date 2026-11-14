import { useState } from "react";
import type { ContributionPace } from "../types";
import { declutter, niceTicks } from "../lib/chart";
import { money, moneyCompact, monthBR, num, parseBRL } from "../lib/format";
import {
  DEFAULT_RATE,
  HORIZON_YEARS,
  MAX_YEARS,
  REAL_RATES,
  contributed,
  defaultContribution,
  extraFor,
  sustainableIncome,
  yearlySeries,
} from "../lib/projection";
import { Plot } from "./chart/Plot";
import { Tooltip } from "./Tooltip";

/** "2%", "3,5%", "5%": a taxa como a tela fala dela. */
const taxa = (r: number) => `${num(r * 100, Number.isInteger(r * 100) ? 0 : 1)}%`;

/** O aporte como o campo o mostra: "4.196,93". */
const campo = (v: number) =>
  v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const EXTRA = 500;

/** Projeção do patrimônio em 1, 5, 10, 20 e 30 anos, em R$ de hoje.
 *
 *  Três faixas FIXAS de retorno real, nunca o rendimento realizado (lib/projection). O
 *  aporte parte do ritmo medido e pode ser trocado para ver o "e se" — sem salvar: é
 *  simulação, não dado. A frase da alavanca existe porque a variável que está na mão de
 *  quem aporta é o aporte, não o retorno. */
export function ProjectionView({
  total,
  pace,
  floor,
}: {
  /** O patrimônio de hoje, o mesmo da Carteira. */
  total: number;
  pace: ContributionPace | null | undefined;
  /** Piso da reserva corrigido: fica fora da renda. */
  floor: number;
}) {
  const padrao = defaultContribution(pace);
  // null = seguir o padrão; o padrão chega depois da busca e não pode ficar congelado.
  const [texto, setTexto] = useState<string | null>(null);
  const [r, setR] = useState<number>(DEFAULT_RATE);
  const [hover, setHover] = useState<number | null>(null);

  const digitado = texto == null ? padrao.amount : texto.trim() === "" ? 0 : parseBRL(texto);
  const invalido = !(Number.isFinite(digitado) && digitado >= 0);
  const aporte = invalido ? padrao.amount : digitado;

  const series = REAL_RATES.map((rate) => ({ rate, values: yearlySeries(total, aporte, rate) }));
  const escolhida = series.find((s) => s.rate === r) ?? series[1];
  const baixa = series[0].values;
  const alta = series[series.length - 1].values;
  const aportes = Array.from({ length: MAX_YEARS + 1 }, (_, k) =>
    contributed(total, aporte, 12 * k),
  );

  const hoje = new Date();
  const mes = String(hoje.getMonth() + 1).padStart(2, "0");
  const quando = (anos: number) => monthBR(`${hoje.getFullYear() + anos}-${mes}`);

  if (total <= 0 && aporte <= 0) {
    return (
      <section className="card perf">
        <h3>Projeção</h3>
        <p className="muted flush">Sem patrimônio nem aporte para projetar.</p>
      </section>
    );
  }

  const ativo = hover ?? MAX_YEARS;
  const yTicks = niceTicks(0, alta[MAX_YEARS], 4);
  const v30 = escolhida.values[MAX_YEARS];

  return (
    <section className="card perf proj">
      <h3>
        <Tooltip metricKey="projecao">
          <span>Projeção</span>
        </Tooltip>
      </h3>

      <div className="proj-inputs">
        <label className="field">
          <span>Aporte por mês, em R$ de hoje</span>
          <div className="money">
            <span>R$</span>
            <input
              inputMode="decimal"
              value={texto ?? campo(padrao.amount)}
              onChange={(e) => setTexto(e.target.value)}
              aria-invalid={invalido}
            />
          </div>
          {invalido && <span className="field-error">Valor inválido; usando o seu ritmo.</span>}
        </label>
        <p className="muted fine-print flush">
          {padrao.source === "ritmo" &&
            `Seu ritmo: ${money(padrao.amount)}/mês, mediana do dinheiro líquido dos últimos ${
              pace?.pace_months ?? 3
            } meses.`}
          {padrao.source === "habitual" &&
            `Sem ritmo medido nos últimos meses; partindo do aporte habitual, ${money(
              padrao.amount,
            )}/mês.`}
          {padrao.source === "nenhum" && "Sem ritmo de aporte medido. Informe um valor."}
          {texto != null && padrao.amount > 0 && (
            <>
              {" "}
              <button className="link-button" type="button" onClick={() => setTexto(null)}>
                Voltar ao seu ritmo
              </button>
            </>
          )}
        </p>
        <div className="proj-rate">
          <div className="seg flush" role="group" aria-label="Retorno acima da inflação">
            {REAL_RATES.map((rate) => (
              <button
                key={rate}
                type="button"
                aria-pressed={r === rate}
                className={`seg-btn ${r === rate ? "seg-on" : ""}`}
                onClick={() => setR(rate)}
              >
                {taxa(rate)}
              </button>
            ))}
          </div>
          <span className="muted fine-print">ao ano acima da inflação</span>
        </div>
      </div>

      <Plot
        n={MAX_YEARS + 1}
        yTicks={yTicks}
        yFormat={moneyCompact}
        xTicks={() =>
          [0, 5, 10, 20, 30].map((i) => ({
            i,
            label: i === 0 ? "hoje" : i === MAX_YEARS ? "30 anos" : String(i),
          }))
        }
        marginRight={66}
        active={hover}
        onActive={setHover}
        ariaLabel={`Projeção a ${taxa(r)} real: ${moneyCompact(v30)} em 30 anos, dos quais ${moneyCompact(
          aportes[MAX_YEARS],
        )} de aportes`}
      >
        {({ x, y, right, top, bottom }) => {
          const linha = (vs: number[]) =>
            vs.map((v, k) => `${k ? "L" : "M"}${x(k).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
          const faixa = `${linha(alta)} ${[...baixa]
            .map((v, k) => [k, v] as const)
            .reverse()
            .map(([k, v]) => `L${x(k).toFixed(1)},${y(v).toFixed(1)}`)
            .join(" ")} Z`;
          // Rótulos da ponta: as três faixas e o que saiu do bolso.
          const pontas = [...series.map((s) => s.values[MAX_YEARS]), aportes[MAX_YEARS]];
          const ys = declutter(
            pontas.map((v) => y(v)),
            13,
            top + 4,
            bottom,
          );
          return (
            <>
              <path d={faixa} className="proj-band" />
              <path d={linha(aportes)} className="proj-contrib" />
              {series.map((s) => (
                <path
                  key={s.rate}
                  d={linha(s.values)}
                  className={s.rate === r ? "proj-line-on" : "proj-line"}
                />
              ))}
              {HORIZON_YEARS.map((k) => (
                <circle key={k} cx={x(k)} cy={y(escolhida.values[k])} r={3} className="proj-mark" />
              ))}
              {pontas.map((v, k) => (
                <text
                  key={k}
                  x={right + 6}
                  y={ys[k] + 4}
                  className={`perf-label ${
                    k < series.length && series[k].rate === r ? "perf-label-hero" : ""
                  }`}
                >
                  {moneyCompact(v)}
                </text>
              ))}
              {hover != null && (
                <>
                  <circle
                    cx={x(hover)}
                    cy={y(aportes[hover])}
                    r={3.5}
                    fill="var(--perf-entered)"
                    className="chart-dot"
                  />
                  <circle
                    cx={x(hover)}
                    cy={y(escolhida.values[hover])}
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
          {ativo === 0 ? (
            <>Hoje:</>
          ) : (
            <>
              Em <strong>{ativo === 1 ? "1 ano" : `${ativo} anos`}</strong> (
              {hoje.getFullYear() + ativo}):
            </>
          )}
        </span>
        <span className="perf-readout-item">
          <span
            className="perf-swatch"
            style={{ background: "var(--perf-hero)" }}
            aria-hidden="true"
          />
          {money(escolhida.values[ativo])} a {taxa(r)}
        </span>
        <span className="perf-readout-item">
          <span className="wealth-key" aria-hidden="true" />
          você aportou {money(aportes[ativo])}
        </span>
        <span className="perf-readout-item muted">
          faixa {moneyCompact(baixa[ativo])} a {moneyCompact(alta[ativo])}
        </span>
      </p>

      <div className="perf-table-wrap">
        <table className="perf-table proj-table">
          <thead>
            <tr>
              <th scope="col">Em</th>
              <th scope="col">Você aportou</th>
              <th scope="col">Patrimônio a {taxa(r)}</th>
              <th scope="col">
                <Tooltip metricKey="renda_sustentavel">
                  <span>Renda/mês</span>
                </Tooltip>
              </th>
            </tr>
          </thead>
          <tbody>
            {HORIZON_YEARS.map((k) => (
              <tr key={k}>
                <th scope="row">
                  {k === 1 ? "1 ano" : `${k} anos`}
                  <span className="muted proj-sub">{quando(k)}</span>
                </th>
                <td>{moneyCompact(aportes[k])}</td>
                <td>
                  <strong>{moneyCompact(escolhida.values[k])}</strong>
                  <span className="muted proj-sub">
                    {moneyCompact(baixa[k])} a {moneyCompact(alta[k])}
                  </span>
                </td>
                <td>{moneyCompact(sustainableIncome(escolhida.values[k], floor))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* A alavanca: o aporte está na mão de quem aporta; o retorno, não. */}
      <p className="flush">
        Aportar <strong>{moneyCompact(EXTRA)}</strong> a mais por mês soma ≈{" "}
        <strong>{moneyCompact(extraFor(EXTRA, r, 12 * MAX_YEARS))}</strong> em 30 anos, a {taxa(r)}{" "}
        real. Dos {moneyCompact(v30)} projetados, {moneyCompact(aportes[MAX_YEARS])} saem do seu
        bolso.
      </p>

      <ul className="muted fine-print proj-notes">
        <li>
          Em R$ de hoje: o aporte sobe com a inflação e o retorno é o que sobra acima dela. Parte do
          patrimônio de hoje, {money(total)}.
        </li>
        <li>
          Não usa o rendimento passado da carteira: a série é curta, e o passado não se repete por
          contrato. As faixas são baixas de propósito.
        </li>
        <li>
          Linha reta: a bolsa não sobe assim, e a ordem dos anos ruins pesa perto da retirada.
        </li>
        <li>
          Renda: 3,5% ao ano do patrimônio
          {floor > 0 ? `, sem a reserva de ${money(floor)}` : ""}, antes de IR. É uma convenção
          conservadora, não uma garantia.
        </li>
      </ul>
    </section>
  );
}
