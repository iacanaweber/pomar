import { useMemo, useState } from "react";
import type { PerformanceResponse } from "../types";
import { declutter, monthTicks, niceTicks, shortDate, shortWeek } from "../lib/chart";
import { duracao, money, pct, signedMoney, signedPct, signedPp } from "../lib/format";
import { usePerfSeries } from "../hooks/usePerfSeries";
import { Plot, PointMark } from "./chart/Plot";
import { lineCap, seriesRank, seriesStyle } from "./performance/series";
import { SeriesSwatch } from "./performance/SeriesSwatch";
import { WealthChart } from "./performance/WealthChart";
import { WeeklyBars } from "./performance/WeeklyBars";
import { VoltarUltima, WeekLabel } from "./performance/WeekLabel";
import { Icon } from "./Icon";
import { Tooltip } from "./Tooltip";

/** Quatro comparações por vez, no máximo, além da carteira.
 *
 *  Não é mais pela paleta (cada série tem cor e traço fixos, em `performance/series.ts`):
 *  é legibilidade. A área útil do gráfico no celular tem ~160px de altura, e cinco nomes
 *  na ponta já ocupam 65px dela. */
const MAX_SERIES = 4;

/** Séries ligadas por padrão: a carteira, a estratégia do próprio usuário (o único
 *  comparável defensável) e as duas referências que ele reconhece. */
const DEFAULT_ON = ["COMPOSITE", "IBOV", "CDI"];

const WINDOWS = [
  { key: "3m", label: "3 meses" },
  { key: "6m", label: "6 meses" },
  { key: "12m", label: "1 ano" },
  { key: "all", label: "Tudo" },
] as const;

/** Caminho de uma série com lacunas: o traço PARA no buraco, não interpola. */
function linePath(
  values: (number | null)[],
  x: (i: number) => number,
  y: (v: number) => number,
): string {
  let d = "";
  let aberto = false;
  values.forEach((v, i) => {
    if (v == null) {
      aberto = false;
      return;
    }
    d += `${aberto ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)} `;
    aberto = true;
  });
  return d.trim();
}

interface Serie {
  code: string;
  label: string;
  values: (number | null)[];
  color: string;
  dash: string;
  /** Nome na ponta da linha. */
  short: string;
  hero?: boolean;
  proxy?: string | null;
}

/** Curva de rendimento: TWR acumulado da carteira contra os índices.
 *
 *  Um eixo só, sempre. As séries são todas retorno acumulado em fração desde o início da
 *  janela — é isso que as torna comparáveis, e é por isso que o valor em R$ da carteira
 *  (que cresce por aporte) NÃO entra aqui.
 */
export function PerformanceChart({
  data,
  window: window_,
  onWindow,
  updating = false,
}: {
  data: PerformanceResponse;
  window: string;
  /** A janela é do SERVIDOR (ela recorta a série e reencadeia o TWR), então o estado
   *  mora na página e a troca refaz a busca — não é um filtro de exibição. */
  onWindow: (w: string) => void;
  /** A janela nova ainda está vindo e a tela mostra a anterior. */
  updating?: boolean;
}) {
  const [on, setOn] = usePerfSeries(DEFAULT_ON);
  const [hover, setHover] = useState<number | null>(null);
  // Leitura pelo dedo: ela fica presa quando o dedo sai, e aí a tela oferece a volta.
  const [toque, setToque] = useState(false);
  const [tabela, setTabela] = useState(false);
  const ler = (i: number | null, tipo?: string) => {
    setHover(i);
    setToque(tipo != null && tipo !== "mouse");
  };

  // Idem: sem memo, os `?? []` refazem o useMemo das séries a cada render.
  const points = useMemo(() => data.points ?? [], [data.points]);
  const disponiveis = useMemo(() => data.benchmarks ?? [], [data.benchmarks]);

  // A ordem é FIXA (estratégia logo depois da carteira), não a do servidor.
  const ordenadas = useMemo(
    () => [...disponiveis].sort((a, b) => seriesRank(a.code) - seriesRank(b.code)),
    [disponiveis],
  );

  const series: Serie[] = useMemo(() => {
    const carteira: Serie = {
      code: "PORTFOLIO",
      label: "Sua carteira",
      values: points.map((p) => p.twr_cumulative ?? null),
      ...seriesStyle("PORTFOLIO"),
      hero: true,
    };
    const escolhidas = ordenadas
      .filter((b) => on.includes(b.code))
      .slice(0, MAX_SERIES)
      .map((b) => ({
        code: b.code,
        label: b.label,
        values: b.values ?? [],
        ...seriesStyle(b.code, b.label),
        proxy: b.proxy,
      }));
    return [carteira, ...escolhidas];
  }, [points, ordenadas, on]);

  // Buraco numa referência ligada: o traço para e volta noutro nível, e sem uma palavra
  // isso parecia defeito do gráfico. O servidor não avisa (`warnings` vem vazio).
  const semanasSemReferencia = points
    .filter((_, i) =>
      series.some((s) => s.code !== "PORTFOLIO" && s.values.length > i && s.values[i] == null),
    )
    .map((p) => shortDate(p.week_end));

  // O limite conta só o que o servidor mandou: um código salvo que não veio nesta janela
  // (a estratégia sem metas, um índice sem série) não pode ocupar vaga.
  const ligadas = on.filter((c) => disponiveis.some((b) => b.code === c));
  const cheio = ligadas.length >= MAX_SERIES;
  const toggle = (code: string) =>
    setOn((s) => {
      if (s.includes(code)) return s.filter((c) => c !== code);
      const validas = s.filter((c) => disponiveis.some((b) => b.code === c));
      return validas.length >= MAX_SERIES ? s : [...validas, code];
    });

  if (points.length === 0) {
    return (
      <section className="card perf-empty">
        <h3>Curva de rendimento</h3>
        {(data.warnings ?? []).map((w, i) => (
          <p className="muted" key={i}>
            {w}
          </p>
        ))}
      </section>
    );
  }

  // Com menos de quatro pontos, uma linha sugere uma tendência que ainda não existe.
  const poucosPontos = points.length < 4;

  // A taxa anual só existe a partir de um ano de série; antes, a do período.
  const rendeu = data.xirr ?? data.xirr_period ?? null;

  const notaEstimada = notaRfEstimada(points);
  const estimadoNoFim = points[points.length - 1]?.rf_estimated ?? null;

  // Zero sempre no domínio: acima dele é ganho, e é a única linha com significado próprio.
  const todos = series.flatMap((s) => s.values.filter((v): v is number => v != null));
  const min = Math.min(0, ...todos);
  const max = Math.max(0, ...todos, min + 0.01);
  const yTicks = niceTicks(min, max, 4);
  const passoY = yTicks.length > 1 ? yTicks[1] - yTicks[0] : 0.01;
  const yFormat = (v: number) => signedPct(v, passoY >= 0.01 ? 0 : 1);

  // A semana lida é um ÍNDICE da série. Trocar para uma janela mais curta (com dado já em
  // cache, sem desmontar nada) deixaria o índice além do fim: derivado aqui, e não num
  // efeito, ele simplesmente deixa de valer.
  const lido = hover != null && hover < points.length ? hover : null;
  const ativo = lido ?? points.length - 1;
  const voltar = toque && lido != null ? () => setHover(null) : undefined;

  // "Fui melhor que a minha estratégia?": a diferença dos acumulados na última semana em
  // que as duas existem. É o realizado, não projeção.
  const estrategia = disponiveis.find((b) => b.code === "COMPOSITE")?.values ?? null;
  const contraEstrategia = (i: number): number | null => {
    const c = points[i]?.twr_cumulative;
    const e = estrategia?.[i];
    return c == null || e == null ? null : (c - e) * 100;
  };
  let ultimaComum: number | null = null;
  for (let i = points.length - 1; i >= 0 && estrategia; i--) {
    if (contraEstrategia(i) != null) {
      ultimaComum = i;
      break;
    }
  }
  const difFinal = ultimaComum == null ? null : contraEstrategia(ultimaComum);
  const difLida = series.some((s) => s.code === "COMPOSITE") ? contraEstrategia(ativo) : null;

  return (
    <div className={`perf-stack ${updating ? "perf-updating" : ""}`} aria-busy={updating}>
      {/* A janela muda os TRÊS cards, por isso mora acima deles. */}
      <div className="seg perf-window" role="group" aria-label="Período">
        {WINDOWS.map((w) => (
          <button
            key={w.key}
            aria-pressed={window_ === w.key}
            className={`seg-btn ${window_ === w.key ? "seg-on" : ""}`}
            onClick={() => onWindow(w.key)}
          >
            {w.label}
          </button>
        ))}
      </div>
      {/* Avisos da série (poucas semanas, lacunas) valem para os três cards: aqui, e não no
          pé do primeiro, onde ninguém os ligava aos outros dois. */}
      {(data.warnings ?? []).map((w, i) => (
        <p className="muted perf-note" key={i}>
          {w}
        </p>
      ))}
      {semanasSemReferencia.length > 0 && (
        <p className="muted perf-note">
          Sem cotação de referência{" "}
          {semanasSemReferencia.length === 1 ? "na semana de " : "nas semanas de "}
          {semanasSemReferencia.join(", ")}: a linha para no buraco e volta depois, sem interpolar.
        </p>
      )}

      <section className="card perf">
        <h3>Sua carteira × referências</h3>

        {/* Abaixo de um ano nada é anualizado: o servidor manda `null` nos campos anuais e
          a tela diz o período. "+6% em 7 semanas" é o que aconteceu; "+57% a.a." era uma
          extrapolação com cara de projeção. */}
        <div className="perf-stats">
          <div className="perf-stat">
            <Tooltip metricKey="twr">
              <span className="muted">Rentabilidade (TWR)</span>
            </Tooltip>
            <strong className={(data.twr ?? 0) >= 0 ? "perf-up" : "perf-down"}>
              {signedPct(data.twr)}
            </strong>
            <span className="muted">
              {data.twr_annualized != null
                ? `${signedPct(data.twr_annualized)} a.a.`
                : `em ${duracao(data.days ?? 0)}`}
            </span>
          </div>
          {difFinal != null && (
            <div className="perf-stat">
              <span className="muted">Contra sua estratégia</span>
              <strong className={difFinal >= 0 ? "perf-up" : "perf-down"}>
                {signedPp(difFinal)}
              </strong>
              <span className="muted">
                {difFinal >= 0 ? "acima" : "abaixo"} da carteira alvo no mesmo período
              </span>
            </div>
          )}
        </div>

        {poucosPontos ? (
          <PerformanceTable data={data} series={series} />
        ) : (
          <>
            <Plot
              n={points.length}
              yTicks={yTicks}
              yFormat={yFormat}
              xTicks={(w) =>
                monthTicks(
                  points.map((p) => p.week_end),
                  Math.max(2, Math.floor(w / 46)),
                )
              }
              marginRight={86}
              active={lido}
              onActive={ler}
              ariaLabel={`Retorno acumulado em ${points.length} semanas: ${series
                .map(
                  (s) => `${s.label} ${signedPct([...s.values].reverse().find((v) => v != null))}`,
                )
                .join(", ")}`}
            >
              {({ x, y, right, top, bottom }) => {
                // Rótulo direto na ponta: identidade sem depender de cor nem de hover. Duas
                // séries que terminam juntas não podem escrever uma por cima da outra.
                const pontas = series.map((s) => [...s.values].reverse().find((v) => v != null));
                const ys = declutter(
                  pontas.map((v) => (v == null ? bottom : y(v))),
                  14,
                  top + 4,
                  bottom,
                );
                // A carteira é pintada POR ÚLTIMO: é a linha da tela, e os índices não
                // podem passar por cima dela.
                const pintura = [...series].reverse();
                return (
                  <>
                    {pintura.map((s) => (
                      <path
                        key={s.code}
                        data-code={s.code}
                        d={linePath(s.values, x, y)}
                        fill="none"
                        stroke={s.color}
                        strokeWidth={s.hero ? 3 : s.dash.startsWith("0 ") ? 2.5 : 2}
                        strokeDasharray={s.dash === "0" ? undefined : s.dash}
                        strokeLinecap={lineCap(s.dash)}
                        strokeLinejoin="round"
                      />
                    ))}
                    {points.map((p, i) =>
                      p.twr_cumulative != null ? (
                        <PointMark
                          key={p.week_of}
                          cx={x(i)}
                          cy={y(p.twr_cumulative)}
                          late={p.late}
                          estimated={p.rf_estimated != null}
                        />
                      ) : null,
                    )}
                    {/* O NOME na ponta, com a amostra do traço: o % mora na leitura. Um
                        rótulo só com o número não dizia de quem era. */}
                    {series.map((s, k) =>
                      pontas[k] == null ? null : (
                        <g key={s.code}>
                          <line
                            x1={right + 4}
                            x2={right + 20}
                            y1={ys[k]}
                            y2={ys[k]}
                            stroke={s.color}
                            strokeWidth={s.hero ? 3 : 2.5}
                            strokeDasharray={s.dash === "0" ? undefined : s.dash}
                            strokeLinecap={lineCap(s.dash)}
                          />
                          <text
                            x={right + 23}
                            y={ys[k] + 4}
                            className={`perf-label ${s.hero ? "perf-label-hero" : ""}`}
                          >
                            {s.short}
                          </text>
                        </g>
                      ),
                    )}
                    {lido != null &&
                      series.map((s) => {
                        const v = s.values[lido];
                        return v == null ? null : (
                          <circle
                            key={s.code}
                            cx={x(lido)}
                            cy={y(v)}
                            r={s.hero ? 4.5 : 3.5}
                            fill={s.color}
                            className="chart-dot"
                          />
                        );
                      })}
                  </>
                );
              }}
            </Plot>

            <p className="perf-readout">
              {/* Num span só: solto no flex, o ":" virava item próprio, longe da data. */}
              <WeekLabel weekEnd={points[ativo].week_end} lida={lido != null} />
              {series.map((s) => (
                <span key={s.code} className="perf-readout-item">
                  <SeriesSwatch color={s.color} dash={s.dash} strong={s.hero} />
                  {s.short} {signedPct(s.values[ativo])}
                  {s.code === "COMPOSITE" && difLida != null && (
                    <strong className={difLida >= 0 ? "perf-up" : "perf-down"}>
                      {" "}
                      (carteira {signedPp(difLida)})
                    </strong>
                  )}
                </span>
              ))}
              <VoltarUltima onVoltar={voltar} />
            </p>
          </>
        )}

        {/* Pílulas de ligar e desligar. A amostra é a da LINHA (cor + traço), e uma
            série desligada já mostra como vai entrar — nunca cinza. */}
        <ul className="perf-legend">
          <li className="perf-legend-item perf-legend-hero">
            <SeriesSwatch {...seriesStyle("PORTFOLIO")} strong />
            <span>Sua carteira</span>
          </li>
          {ordenadas.map((b) => {
            const ligada = on.includes(b.code);
            const bloqueada = !ligada && cheio;
            const estilo = seriesStyle(b.code, b.label);
            return (
              <li key={b.code}>
                <button
                  type="button"
                  className={`perf-legend-item ${ligada ? "perf-on" : ""}`}
                  aria-pressed={ligada}
                  aria-disabled={bloqueada || undefined}
                  data-code={b.code}
                  onClick={() => !bloqueada && toggle(b.code)}
                >
                  {ligada && <Icon name="check" size={14} />}
                  <span className={ligada ? "" : "perf-swatch-off"}>
                    <SeriesSwatch color={estilo.color} dash={estilo.dash} />
                  </span>
                  <span>{b.label}</span>
                  {b.proxy && <span className="muted perf-proxy">via {b.proxy}</span>}
                </button>
              </li>
            );
          })}
        </ul>
        {cheio && ordenadas.length > ligadas.length && (
          <p className="muted perf-note">
            Máximo de {MAX_SERIES} comparações: desligue uma para ligar outra.
          </p>
        )}

        {/* Os retângulos de hover do SVG deixaram de ser paradas de tabulação: eram uma
          POR SEMANA de histórico, anunciadas como botão, e nenhuma fazia nada ao ser
          acionada. Os números seguem alcançáveis pelo teclado — aqui, na tabela que já
          existia para o caso de poucos pontos. */}
        {!poucosPontos && (
          <>
            <button
              type="button"
              className="link-button"
              aria-expanded={tabela}
              onClick={() => setTabela((v) => !v)}
            >
              <Icon name="chevron" size={16} /> {tabela ? "Ocultar os números" : "Ver os números"}
            </button>
            {tabela && <PerformanceTable data={data} series={series} />}
          </>
        )}

        {notaEstimada && <p className="muted perf-note">{notaEstimada}</p>}

        {data.pension_included && (
          <p className="muted perf-note">
            Inclui a previdência. O que a empresa deposita conta como dinheiro que entrou, não como
            rendimento.
          </p>
        )}

        <p className="muted perf-note">
          Séries partem de zero no início da janela.
          {series.some((s) => s.proxy) && " “via”: proxy por ETF, com taxa e desvio."}
        </p>
      </section>

      <section className="card perf">
        <h3>Quanto foi aporte, quanto foi rendimento</h3>
        <div className="perf-stats">
          <div className="perf-stat">
            <span className="muted">
              Patrimônio em {shortWeek(points[points.length - 1].week_end)}
            </span>
            <strong>{money(data.current_value)}</strong>
          </div>
          {/* Taxa do DINHEIRO, sensível a quando cada aporte entrou: mora aqui, longe dos
            índices, porque não se compara a eles. */}
          <div className="perf-stat">
            <Tooltip metricKey="xirr">
              <span className="muted">Seu dinheiro rendeu</span>
            </Tooltip>
            <strong className={(rendeu ?? 0) >= 0 ? "perf-up" : "perf-down"}>
              {signedPct(rendeu)}
            </strong>
            <span className="muted">
              {rendeu == null
                ? "sem fluxos na janela"
                : data.xirr != null
                  ? "ao ano"
                  : `em ${duracao(data.days ?? 0)}`}
            </span>
            {data.xirr_ambiguous && (
              <span className="muted">Mais de uma taxa fecha estes fluxos; mostramos a menor.</span>
            )}
          </div>
        </div>
        {points.length > 1 && (
          /* Numa carteira que recebe aporte todo mês o patrimônio cresce com a bolsa parada.
            Esta frase diz quanto do crescimento foi dinheiro novo e quanto foi a carteira. */
          <div className="perf-decomp">
            <p className="flush">
              <Tooltip metricKey="market_gain">
                <span>No período o patrimônio variou</span>
              </Tooltip>{" "}
              <strong>{signedMoney(data.current_value - (data.start_value ?? 0))}</strong>:{" "}
              <strong>{signedMoney(data.invested ?? 0)}</strong> de dinheiro que entrou e{" "}
              <strong className={(data.market_gain ?? 0) >= 0 ? "perf-up" : "perf-down"}>
                {signedMoney(data.market_gain ?? 0)}
              </strong>{" "}
              de rendimento.
            </p>
            <p className="muted fine-print flush">
              Entrou: compras e depósitos, menos vendas e resgates
              {(data.dividends ?? 0) > 0 &&
                `, menos ${money(data.dividends ?? 0)} de proventos recebidos`}
              . O rendimento é o da bolsa somado aos juros da renda fixa
              {(data.dividends ?? 0) > 0 ? " e a esses proventos" : ""}.
              {estimadoNoFim != null &&
                ` Inclui ${money(estimadoNoFim)} de rendimento estimado da RF na última semana.`}
            </p>
          </div>
        )}
        {!poucosPontos && (
          <WealthChart points={points} active={lido} onActive={ler} onVoltar={voltar} />
        )}
      </section>

      {!poucosPontos && (
        <section className="card perf">
          <h3>Semana a semana</h3>
          <WeeklyBars
            points={points}
            cdi={disponiveis.find((b) => b.code === "CDI")?.values ?? null}
            active={lido}
            onActive={ler}
            onVoltar={voltar}
          />
          <p className="muted perf-note">
            Uma semana sozinha é quase só ruído: serve para achar a semana que explica um salto na
            curva, não para julgar a carteira.
          </p>
        </section>
      )}
    </div>
  );
}

/** A nota do anel vazado: qual conta foi projetada, há quantos dias úteis e a que taxa,
 *  na semana estimada mais recente. A frase termina dizendo o que acontece quando o
 *  saldo real chega, porque é a pergunta que o anel provoca. */
function notaRfEstimada(points: NonNullable<PerformanceResponse["points"]>): string | null {
  const ultimo = [...points].reverse().find((p) => p.rf_estimated != null);
  const contas = ultimo?.rf_estimates ?? [];
  if (!ultimo || contas.length === 0) return null;
  const quando =
    ultimo === points[points.length - 1]
      ? "Na última semana"
      : `Na semana de ${shortWeek(ultimo.week_end)}`;
  const det = (c: (typeof contas)[number]) =>
    `${c.name} (${c.business_days} dia${c.business_days === 1 ? "" : "s"} útil${
      c.business_days === 1 ? "" : "eis"
    }, ${pct(c.rate_annual)} a.a.)`;
  const lista =
    contas.length === 1
      ? `o saldo de ${det(contas[0])} estava`
      : `os saldos de ${contas.slice(0, -1).map(det).join(", ")} e ${det(
          contas[contas.length - 1],
        )} estavam`;
  return (
    `◦ RF estimada. ${quando}, ${lista} sem atualização e ` +
    `${contas.length === 1 ? "foi projetado" : "foram projetados"} pela taxa histórica ` +
    `${contas.length === 1 ? "da própria conta" : "de cada conta"}. Quando você lançar o ` +
    "saldo real, a diferença entra na semana seguinte."
  );
}

/** Com menos de quatro pontos a tabela é mais honesta que a linha: ela informa sem
 *  desenhar uma inclinação que ainda não significa nada. */
function PerformanceTable({ data, series }: { data: PerformanceResponse; series: Serie[] }) {
  const points = data.points ?? [];
  return (
    <div className="perf-table-wrap">
      <table className="perf-table">
        <thead>
          <tr>
            <th scope="col">Semana até</th>
            <th scope="col">Patrimônio</th>
            <th scope="col">Aporte</th>
            <th scope="col">Na semana</th>
            {series.map((s) => (
              <th scope="col" key={s.code}>
                {s.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {points.map((p, i) => (
            <tr key={p.week_of}>
              <th scope="row">
                {shortDate(p.week_end)}
                {p.late && <span className="muted"> · atrasado</span>}
                {p.rf_estimated != null && (
                  <span
                    className="muted"
                    title={(p.rf_estimates ?? [])
                      .map((c) => `${c.name}: lançado ${money(c.launched_balance)}`)
                      .join("; ")}
                  >
                    {" "}
                    · RF estimada
                  </span>
                )}
              </th>
              <td>{money(p.total_value)}</td>
              <td>{p.flow_net ? money(p.flow_net) : "—"}</td>
              <td>{i === 0 ? "—" : signedPct(p.twr_period, 2)}</td>
              {series.map((s) => (
                <td key={s.code}>{signedPct(s.values[i])}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
