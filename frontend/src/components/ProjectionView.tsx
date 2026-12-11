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
  horizonLabel,
  horizonMonths,
  horizonRows,
  horizonTicks,
  projectValue,
  stepMonths,
  sustainableIncome,
} from "../lib/projection";
import { Plot } from "./chart/Plot";
import { Tooltip } from "./Tooltip";

/** "2%", "3,5%", "5%": a taxa como a tela fala dela. */
const taxa = (r: number) => `${num(r * 100, Number.isInteger(r * 100) ? 0 : 1)}%`;

/** Faixa compacta numa linha só, logo abaixo do valor em R$: "40–42 mil" quando as
 *  pontas têm a mesma unidade, "R$ 950 a R$ 1,2 mil" quando não. Em 13px, "R$ 40 mil a
 *  R$ 42 mil" quebrava em três linhas a 360px e fazia a tabela rolar. */
function faixa(baixo: number, alto: number): string {
  const partes = (v: number) => moneyCompact(v).match(/^(−?R\$\u00a0)(.+?)(\u00a0(?:mil|mi))?$/);
  const a = partes(baixo);
  const b = partes(alto);
  if (a && b && a[1] === b[1] && (a[3] ?? "") === (b[3] ?? "")) {
    return `${a[1].replace("R$\u00a0", "")}${a[2]}–${b[2]}${a[3] ?? ""}`;
  }
  return `${moneyCompact(baixo)} a ${moneyCompact(alto)}`;
}

/** O aporte como o campo o mostra: "4.196,93". */
const campo = (v: number) =>
  v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const EXTRA = 500;

/** Projeção do patrimônio no prazo escolhido (1 a 30 anos), em R$ de hoje.
 *
 *  Três faixas FIXAS de retorno real, nunca o rendimento realizado (lib/projection). O
 *  aporte parte do ritmo medido e pode ser trocado para ver o "e se" — sem salvar: é
 *  simulação, não dado. A frase da alavanca existe porque a variável que está na mão de
 *  quem aporta é o aporte, não o retorno. */
export function ProjectionView({
  total,
  pace,
  floor,
  pensionMonthly = 0,
}: {
  /** O patrimônio de hoje, o mesmo da Carteira. */
  total: number;
  pace: ContributionPace | null | undefined;
  /** Piso da reserva corrigido: fica fora da renda. */
  floor: number;
  /** Aporte mensal da previdência (você + empresa), quando ela está incluída na Carteira.
   *  Soma ao ritmo: o ritmo mede só o que passa pelo Ghostfolio e pela renda fixa. */
  pensionMonthly?: number;
}) {
  const medido = defaultContribution(pace);
  const somaPrev = (v: number) => Math.round((v + pensionMonthly) * 100) / 100;
  const padrao = { ...medido, amount: somaPrev(medido.amount) };
  const recente = pace?.recent_median != null ? somaPrev(pace.recent_median) : null;
  // null = seguir o padrão; o padrão chega depois da busca e não pode ficar congelado.
  const [texto, setTexto] = useState<string | null>(null);
  const [r, setR] = useState<number>(DEFAULT_RATE);
  const [anos, setAnos] = useState<number>(MAX_YEARS);
  const [hover, setHover] = useState<number | null>(null);

  const digitado = texto == null ? padrao.amount : texto.trim() === "" ? 0 : parseBRL(texto);
  const invalido = !(Number.isFinite(digitado) && digitado >= 0);
  const aporte = invalido ? padrao.amount : digitado;

  // Um ponto por mês até 5 anos, por ano depois; o índice do gráfico é a posição aqui.
  const meses = horizonMonths(anos);
  const passo = stepMonths(anos);
  const idx = (m: number) => m / passo;
  const fim = meses.length - 1;
  const series = REAL_RATES.map((rate) => ({
    rate,
    values: meses.map((m) => projectValue(total, aporte, rate, m)),
  }));
  const escolhida = series.find((s) => s.rate === r) ?? series[1];
  const baixa = series[0].values;
  const alta = series[series.length - 1].values;
  const aportes = meses.map((m) => contributed(total, aporte, m));

  const hoje = new Date();
  const quando = (m: number) => {
    const d = new Date(hoje.getFullYear(), hoje.getMonth() + m, 1);
    return monthBR(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
  };

  if (total <= 0 && aporte <= 0) {
    return (
      <section className="card perf">
        <h3>Projeção</h3>
        <p className="muted flush">Sem patrimônio nem aporte para projetar.</p>
      </section>
    );
  }

  // Trocar para um prazo menor com a leitura no fim deixaria o índice além da série.
  const lido = hover != null && hover <= fim ? hover : null;
  const ativo = lido ?? fim;
  const mesAtivo = meses[ativo];
  const yTicks = niceTicks(0, alta[fim], 4);
  const vFim = escolhida.values[fim];
  const prazo = horizonLabel(12 * anos);
  // Hoje é dado, em centavos; daqui a décadas é estimativa, e centavo vendia uma certeza
  // que a própria faixa desmente.
  const valor = mesAtivo === 0 ? money : moneyCompact;
  // O cenário do ritmo recente, escrito sob a leitura: a média segue sendo o padrão (escolha
  // do usuário), mas quando o recente é menor a diferença é a informação de risco.
  const noRecente =
    texto == null && padrao.source === "ritmo" && recente != null && recente < padrao.amount
      ? projectValue(total, recente, r, 12 * anos)
      : null;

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
            `Seu ritmo: média de ${money(medido.amount)}/mês (${
              (pace?.pace_months ?? 0) === 1 ? "1 mês" : `${pace?.pace_months ?? 12} meses`
            }).`}
          {padrao.source === "habitual" &&
            `Sem ritmo medido nos últimos meses; partindo do aporte habitual, ${money(
              medido.amount,
            )}/mês.`}
          {padrao.source === "nenhum" &&
            pensionMonthly <= 0 &&
            "Sem ritmo de aporte medido. Informe um valor."}
          {pensionMonthly > 0 &&
            ` Mais ${money(pensionMonthly)}/mês da previdência (você e a empresa).`}
          {/* A mediana dos três últimos meses a um toque: o mesmo "e se" do campo, com o
              número conservador já medido, sem precisar digitá-lo. */}
          {padrao.source === "ritmo" &&
            recente != null &&
            recente !== padrao.amount &&
            texto !== campo(recente) && (
              <>
                {" "}
                <button
                  className="link-button"
                  type="button"
                  onClick={() => setTexto(campo(recente))}
                >
                  Usar o ritmo recente, {money(pace?.recent_median ?? 0)}
                  {pensionMonthly > 0 && " (mais a previdência)"}
                </button>
              </>
            )}
          {texto != null && padrao.amount > 0 && (
            <>
              {" "}
              <button className="link-button" type="button" onClick={() => setTexto(null)}>
                {padrao.source === "ritmo" ? "Voltar à média" : "Voltar ao aporte habitual"}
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
        <div className="proj-rate">
          <div className="seg flush" role="group" aria-label="Prazo, em anos">
            {HORIZON_YEARS.map((a) => (
              <button
                key={a}
                type="button"
                aria-pressed={anos === a}
                className={`seg-btn ${anos === a ? "seg-on" : ""}`}
                onClick={() => setAnos(a)}
              >
                {a}
              </button>
            ))}
          </div>
          <span className="muted fine-print">anos de prazo</span>
        </div>
      </div>

      <Plot
        n={meses.length}
        yTicks={yTicks}
        yFormat={moneyCompact}
        xTicks={() =>
          horizonTicks(anos).map((m, k, todos) => ({
            i: idx(m),
            label:
              m === 0
                ? "hoje"
                : anos === 1
                  ? m === 12
                    ? "1 ano"
                    : `${m}m`
                  : k === todos.length - 1
                    ? `${m / 12} anos`
                    : String(m / 12),
          }))
        }
        marginRight={66}
        active={lido}
        onActive={setHover}
        ariaLabel={`Projeção a ${taxa(r)} real: ${moneyCompact(vFim)} em ${prazo}, dos quais ${moneyCompact(
          aportes[fim],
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
          // Rótulos da ponta: as três faixas e o que saiu do bolso. Em prazo curto a faixa
          // tem poucos px e os quatro valores empilhavam sem dizer qual era qual: aí só o
          // cenário escolhido e o aportado (a faixa segue na leitura e na tabela).
          const faixaLarga = y(baixa[fim]) - y(alta[fim]) >= 26;
          const rotulos = [
            ...series
              .map((s, k) => ({ v: s.values[fim], hero: s.rate === r, k }))
              .filter((p) => faixaLarga || p.hero),
            { v: aportes[fim], hero: false, k: -1 },
          ];
          const pontas = rotulos.map((p) => p.v);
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
              {horizonRows(anos).map((m) => (
                <circle
                  key={m}
                  cx={x(idx(m))}
                  cy={y(escolhida.values[idx(m)])}
                  r={3}
                  className="proj-mark"
                />
              ))}
              {rotulos.map((p, k) => (
                <text
                  key={p.k}
                  x={right + 6}
                  y={ys[k] + 4}
                  className={`perf-label ${p.hero ? "perf-label-hero" : ""}`}
                >
                  {moneyCompact(p.v)}
                </text>
              ))}
              {lido != null && (
                <>
                  <circle
                    cx={x(lido)}
                    cy={y(aportes[lido])}
                    r={3.5}
                    fill="var(--perf-entered)"
                    className="chart-dot"
                  />
                  <circle
                    cx={x(lido)}
                    cy={y(escolhida.values[lido])}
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
          {mesAtivo === 0 ? (
            <>Hoje:</>
          ) : (
            <>
              Em <strong>{horizonLabel(mesAtivo)}</strong> ({quando(mesAtivo)}):
            </>
          )}
        </span>
        <span className="perf-readout-item">
          <span
            className="perf-swatch"
            style={{ background: "var(--perf-hero)" }}
            aria-hidden="true"
          />
          {valor(escolhida.values[ativo])} a {taxa(r)}
        </span>
        <span className="perf-readout-item">
          <span className="wealth-key" aria-hidden="true" />
          você aportou {valor(aportes[ativo])}
        </span>
        <span className="perf-readout-item muted">
          faixa {moneyCompact(baixa[ativo])} a {moneyCompact(alta[ativo])}
        </span>
      </p>
      {noRecente != null && (
        <p className="muted fine-print flush">
          No ritmo recente ({money(recente!)}/mês): {moneyCompact(noRecente)} em {prazo}, a{" "}
          {taxa(r)}.
        </p>
      )}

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
            {horizonRows(anos).map((m) => {
              const k = idx(m);
              return (
                <tr key={m}>
                  <th scope="row">
                    {horizonLabel(m)}
                    <span className="muted proj-sub">{quando(m)}</span>
                  </th>
                  <td>{moneyCompact(aportes[k])}</td>
                  <td>
                    <strong>{moneyCompact(escolhida.values[k])}</strong>
                    {/* Em prazo curto a faixa arredondada vira "R$ 65 mil a R$ 65 mil":
                        ruído, não informação. */}
                    {moneyCompact(baixa[k]) !== moneyCompact(alta[k]) && (
                      <span className="muted proj-sub proj-faixa">{faixa(baixa[k], alta[k])}</span>
                    )}
                  </td>
                  <td>{moneyCompact(sustainableIncome(escolhida.values[k], floor))}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* A alavanca: o aporte está na mão de quem aporta; o retorno, não. */}
      <p className="flush">
        Aportar <strong>{moneyCompact(EXTRA)}</strong> a mais por mês soma ≈{" "}
        <strong>{moneyCompact(extraFor(EXTRA, r, 12 * anos))}</strong> em {prazo}, a {taxa(r)} real.
        Dos {moneyCompact(vFim)} projetados, {moneyCompact(aportes[fim])} saem do seu bolso.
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
