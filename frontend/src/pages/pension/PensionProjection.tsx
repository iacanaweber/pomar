import { useMemo, useState } from "react";
import type { PensionAccount } from "../../types";
import { money, moneyCompact, monthBR, num, signedPct } from "../../lib/format";
import {
  DEFAULT_RATE,
  HORIZON_YEARS,
  REAL_RATES,
  horizonLabel,
  sustainableIncome,
} from "../../lib/projection";
import {
  ORIGINS,
  ORIGIN_COLOR,
  ORIGIN_LABEL,
  annuityIncome,
  baseOf,
  gridMonths,
  monthsUntil,
  projectPension,
  sumOrigins,
  sumProjections,
  type Origin,
  type PensionBase,
  type PensionPoint,
} from "../../lib/pension";
import { Tooltip } from "../../components/Tooltip";
import { hasValue, originLayers } from "./layers";
import { StackedArea, Swatch } from "./StackedArea";

const pp = (v: number) => num(v, Number.isInteger(v) ? 0 : 1);
const taxa = (r: number) => `${num(r * 100, Number.isInteger(r * 100) ? 0 : 1)}%`;

/** Renda mensal projetada, arredondada à dezena: é estimativa de décadas, e o centavo
 *  dizia uma precisão que ela não tem. */
const rendaMensal = (v: number) => money(Math.round(v / 10) * 10).replace(/,00$/, "");

type Prazo = "saida" | number;

/** Projeção da previdência até a saída do plano (ou num prazo de 1 a 30 anos).
 *
 *  As faixas são as da Projeção da Carteira (2 / 3,5 / 5% real). O aporte de cada conta
 *  cresce pelo crescimento escolhido nela — 0% real até haver dois reajustes — e pelos
 *  degraus da escada, quando a conta tem uma; para cada um dos dois a tela mostra ao lado
 *  o número sem ele. */
export function PensionProjection({ accounts }: { accounts: PensionAccount[] }) {
  const hoje = useMemo(() => new Date(), []);
  const bases = useMemo(() => accounts.map((a) => baseOf(a, hoje)), [accounts, hoje]);
  const saida = Math.max(
    0,
    ...accounts.filter((a) => a.retirement_date).map((a) => monthsUntil(a.retirement_date!, hoje)),
  );
  const [prazo, setPrazo] = useState<Prazo>(saida > 0 ? "saida" : 30);
  const [r, setR] = useState<number>(DEFAULT_RATE);
  const [hover, setHover] = useState<number | null>(null);

  // A conta escolhida pode não ter data de saída (o Itaú não informa): aí vale 30 anos.
  const efetivo: Prazo = prazo === "saida" && saida <= 0 ? 30 : prazo;
  const meses = efetivo === "saida" ? saida : efetivo * 12;
  const projetar = (bs: PensionBase[], rate: number) =>
    sumProjections(bs.map((b) => projectPension(b, rate, meses)));
  const series = useMemo(
    () => REAL_RATES.map((rate) => ({ rate, pts: projetar(bases, rate) })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bases, meses],
  );
  const cresce = bases.some((b) => b.growth !== 0);
  const semCrescer = useMemo(
    () =>
      cresce
        ? projetar(
            bases.map((b) => ({ ...b, growth: 0 })),
            r,
          )
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bases, meses, r, cresce],
  );
  const temEscada = bases.some((b) => b.ladder);
  const semEscada = useMemo(
    () =>
      temEscada
        ? projetar(
            bases.map((b) => ({ ...b, ladder: null })),
            r,
          )
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bases, meses, r, temEscada],
  );

  if (!accounts.length || meses <= 0) return null;

  const escolhida = (series.find((s) => s.rate === r) ?? series[1]).pts;
  const grade = gridMonths(meses);
  const pts: PensionPoint[] = grade.map((m) => escolhida[m]);
  const lido = hover != null && hover < pts.length ? hover : null;
  const ativo = lido ?? pts.length - 1;
  const p = pts[ativo];
  const mesAtivo = grade[ativo];
  const baixa = series[0].pts[mesAtivo].value;
  const alta = series[series.length - 1].pts[mesAtivo].value;
  // Hoje é dado, em centavos; décadas à frente é estimativa (ver ProjectionView).
  const valor = mesAtivo === 0 ? money : moneyCompact;
  const origens = ORIGINS.filter((o) => pts.some((x) => x.contributed[o] > 0.005));
  const camadas = originLayers(
    pts.map((x) => x.before),
    pts.map((x) => x.contributed),
  );
  const temAntes = hasValue(pts.map((x) => sumOrigins(x.before)));

  const fatores = accounts.map((a) => a.income_factor);
  const fim = escolhida[meses];
  // Renda pelo fator: só soma as contas que têm fator; cada uma com o próprio saldo.
  const rendaFator = accounts.every((a) => !a.income_factor)
    ? null
    : bases.reduce((s, b, k) => {
        const v = projectPension(b, r, meses)[meses].value;
        return s + (annuityIncome(v, fatores[k]) ?? 0);
      }, 0);
  const quando = (m: number) => {
    const d = new Date(hoje.getFullYear(), hoje.getMonth() + m, 1);
    return monthBR(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
  };
  const linhas = [12, 60, 120, 240, meses].filter((m, i, a) => m <= meses && a.indexOf(m) === i);
  const ticks = (w: number) => {
    const anos = meses / 12;
    const passoAnos = anos <= 2 ? 0.5 : anos <= 6 ? 1 : anos <= 12 ? 2 : anos <= 24 ? 5 : 10;
    const out = [];
    for (let a = 0; a * 12 <= meses; a += passoAnos) {
      const m = Math.round(a * 12);
      const i = grade.indexOf(m);
      if (i >= 0) out.push({ i, label: m === 0 ? "hoje" : `${a}a` });
    }
    return w < 260 ? out.filter((_, k) => k % 2 === 0) : out;
  };

  return (
    <section className="card perf proj prev-proj">
      <h3>
        <Tooltip metricKey="prev_projecao">
          <span>Projeção</span>
        </Tooltip>
      </h3>

      <div className="proj-inputs">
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
          <div className="seg flush" role="group" aria-label="Prazo">
            {saida > 0 && (
              <button
                type="button"
                aria-pressed={efetivo === "saida"}
                className={`seg-btn ${efetivo === "saida" ? "seg-on" : ""}`}
                onClick={() => setPrazo("saida")}
              >
                Saída
              </button>
            )}
            {HORIZON_YEARS.map((a) => (
              <button
                key={a}
                type="button"
                aria-pressed={efetivo === a}
                className={`seg-btn ${efetivo === a ? "seg-on" : ""}`}
                onClick={() => setPrazo(a)}
              >
                {a}
              </button>
            ))}
          </div>
          <span className="muted fine-print">
            {efetivo === "saida" ? `até ${quando(saida)}` : "anos de prazo"}
          </span>
        </div>
      </div>

      <ul className="prev-growth-list">
        {accounts.map((a, k) => (
          <li key={a.id}>
            <Tooltip metricKey="prev_crescimento">
              <span>{accounts.length > 1 ? `${a.name}: ` : "Aportes: "}</span>
            </Tooltip>{" "}
            {sumOrigins(bases[k].monthly) <= 0 ? (
              <span className="muted">sem aporte em curso.</span>
            ) : (
              <>
                <strong>{money(sumOrigins(bases[k].monthly))}/mês</strong>
                {a.growth.used === 0
                  ? ", acompanhando a inflação"
                  : `, crescendo ${signedPct(a.growth.used)} ao ano acima da inflação`}
                {a.ladder && a.ladder.steps.length > 0 && (
                  <>
                    , e subindo na escada de {pp(a.ladder.now)}% a{" "}
                    {pp(a.ladder.steps[a.ladder.steps.length - 1].rate)}% do salário até{" "}
                    {monthBR(a.ladder.steps[a.ladder.steps.length - 1].month)}
                  </>
                )}
                <span className="muted"> · {a.growth.reason}.</span>
              </>
            )}
          </li>
        ))}
      </ul>

      <StackedArea
        layers={camadas}
        returns={pts.map((x) => x.returns)}
        returnsColor={ORIGIN_COLOR.returns}
        xTicks={ticks}
        active={lido}
        onActive={setHover}
        ariaLabel={`Projeção a ${taxa(r)} real: ${moneyCompact(fim.value)} em ${horizonLabel(meses)}`}
      />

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
          saldo <strong>{valor(p.value)}</strong> a {taxa(r)}
        </span>
        {/* O cenário conservador na mesma linha da manchete: escondido numa frase abaixo da
            legenda, o otimismo vinha pela hierarquia. */}
        {semCrescer && (
          <span className="perf-readout-item">
            só inflação <strong>{valor(semCrescer[mesAtivo].value)}</strong>
          </span>
        )}
        {origens.map((o) => (
          <span key={o} className="perf-readout-item">
            <Swatch color={ORIGIN_COLOR[o]} />
            {ORIGIN_LABEL[o as Origin].toLowerCase()} {moneyCompact(p.contributed[o])}
          </span>
        ))}
        {temAntes && (
          <span className="perf-readout-item">
            <Swatch color="var(--muted)" hatched />
            antes do 1º extrato {moneyCompact(sumOrigins(p.before))}
          </span>
        )}
        <span className="perf-readout-item">
          <Swatch color={ORIGIN_COLOR.returns} />
          rendimento {moneyCompact(p.returns)}
        </span>
        <span className="perf-readout-item muted">
          faixa {moneyCompact(baixa)} a {moneyCompact(alta)}
        </span>
      </p>

      <div className="prev-proj-facts">
        {semCrescer && (
          <p className="flush">
            Se os aportes só acompanharem a inflação:{" "}
            <strong>{moneyCompact(semCrescer[meses].value)}</strong>.
          </p>
        )}
        {semEscada && (
          <p className="flush">
            Sem a escada (percentual parado no de hoje):{" "}
            <strong>{moneyCompact(semEscada[meses].value)}</strong>.
          </p>
        )}
        <p className="flush">
          {rendaFator != null && (
            <>
              <Tooltip metricKey="fator_renda">
                <span>Renda vitalícia pelo fator do plano</span>
              </Tooltip>
              : <strong>{rendaMensal(rendaFator)}/mês</strong>
              {accounts.some((a) => !a.income_factor) && " (só das contas com fator)"}.{" "}
            </>
          )}
          Pela régua de 3,5% ao ano:{" "}
          <strong>{rendaMensal(sustainableIncome(fim.value, 0))}/mês</strong>.
          <span className="muted"> Tudo em reais de hoje, antes do IR.</span>
        </p>
      </div>

      <div className="perf-table-wrap">
        <table className="perf-table proj-table">
          <thead>
            <tr>
              {/* O saldo logo depois do prazo: era a última coluna, atrás da rolagem no
                  celular — o número pelo qual a tabela existe era o invisível. */}
              <th scope="col">Em</th>
              <th scope="col">Saldo a {taxa(r)}</th>
              {origens.map((o) => (
                <th key={o} scope="col">
                  {ORIGIN_LABEL[o as Origin]}
                </th>
              ))}
              {temAntes && <th scope="col">Antes do 1º extrato</th>}
              <th scope="col">Rendimento</th>
            </tr>
          </thead>
          <tbody>
            {linhas.map((m) => (
              <tr key={m}>
                {/* O fim em mês/ano: "26 anos e 8 meses" quebrava em quatro linhas. */}
                <th scope="row">{m % 12 === 0 ? horizonLabel(m) : quando(m)}</th>
                <td>
                  <strong>{moneyCompact(escolhida[m].value)}</strong>
                </td>
                {origens.map((o) => (
                  <td key={o}>{moneyCompact(escolhida[m].contributed[o])}</td>
                ))}
                {temAntes && <td>{moneyCompact(sumOrigins(escolhida[m].before))}</td>}
                <td>{moneyCompact(escolhida[m].returns)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
