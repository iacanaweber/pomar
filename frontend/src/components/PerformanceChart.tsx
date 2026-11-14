import { useMemo, useState } from "react";
import type { PerformanceResponse } from "../types";
import { declutter, monthTicks, niceTicks, shortWeek } from "../lib/chart";
import { duracao, money, pct, signedMoney, signedPct } from "../lib/format";
import { Plot, PointMark } from "./chart/Plot";
import { WealthChart } from "./performance/WealthChart";
import { WeeklyBars } from "./performance/WeeklyBars";
import { Icon } from "./Icon";
import { Tooltip } from "./Tooltip";

/** Quatro comparações por vez, no máximo.
 *
 *  Não é preferência estética: o validador de paleta (skill dataviz) mostra que nem
 *  quatro matizes sobrevivem a daltonismo quando as linhas podem se cruzar em qualquer
 *  ordem. Acima disso, cor deixa de identificar e o gráfico vira emaranhado. A ordem
 *  abaixo é FIXA por série — ligar ou desligar uma nunca repinta as outras. */
const MAX_SERIES = 4;

/** Slots validados (adjacentes, claro e escuro) na ordem magenta → azul → laranja →
 *  verde-azulado. A carteira NÃO ocupa slot: ela usa o verde do app, porque é a
 *  identidade da tela e não mais uma categoria. */
const SLOT_COLORS = ["var(--perf-1)", "var(--perf-2)", "var(--perf-3)", "var(--perf-4)"];

/** Traço é a codificação SECUNDÁRIA obrigatória: com a separação sob daltonismo no piso,
 *  a identidade não pode descansar só na cor. Cada série ganha padrão próprio, e o rótulo
 *  na ponta direita fecha a leitura sem depender de hover. */
const SLOT_DASH = ["0", "7 4", "2 3", "10 3 2 3"];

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
}: {
  data: PerformanceResponse;
  window: string;
  /** A janela é do SERVIDOR (ela recorta a série e reencadeia o TWR), então o estado
   *  mora na página e a troca refaz a busca — não é um filtro de exibição. */
  onWindow: (w: string) => void;
}) {
  const [on, setOn] = useState<string[]>(DEFAULT_ON);
  const [hover, setHover] = useState<number | null>(null);
  const [tabela, setTabela] = useState(false);

  // Idem: sem memo, os `?? []` refazem o useMemo das séries a cada render.
  const points = useMemo(() => data.points ?? [], [data.points]);
  const disponiveis = useMemo(() => data.benchmarks ?? [], [data.benchmarks]);

  const series: Serie[] = useMemo(() => {
    const carteira: Serie = {
      code: "PORTFOLIO",
      label: "Sua carteira",
      values: points.map((p) => p.twr_cumulative ?? null),
      color: "var(--perf-hero)",
      dash: "0",
      hero: true,
    };
    const escolhidas = disponiveis
      .filter((b) => on.includes(b.code))
      .slice(0, MAX_SERIES)
      .map((b, i) => ({
        code: b.code,
        label: b.label,
        values: b.values ?? [],
        color: SLOT_COLORS[i],
        dash: SLOT_DASH[i],
        proxy: b.proxy,
      }));
    return [carteira, ...escolhidas];
  }, [points, disponiveis, on]);

  const toggle = (code: string) =>
    setOn((s) =>
      s.includes(code) ? s.filter((c) => c !== code) : s.length >= MAX_SERIES ? s : [...s, code],
    );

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

  return (
    <div className="perf-stack">
      <section className="card perf">
        <div className="perf-head">
          <h3>Curva de rendimento</h3>
          <div className="seg perf-window" aria-label="Janela">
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
        </div>

        {/* Os dois números respondem perguntas diferentes e por isso ficam lado a lado, com
          rótulo curto e distinto — não são duas versões do mesmo.

          Abaixo de um ano nenhum dos dois é anualizado: o servidor manda `null` nos campos
          anuais e a tela diz o período. "+6% em 7 semanas" é o que aconteceu; "+57% a.a."
          era uma extrapolação com cara de projeção. */}
        <div className="perf-stats">
          <div className="perf-stat">
            <Tooltip metricKey="twr">
              <span className="muted">TWR</span>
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
          <div className="perf-stat">
            <Tooltip metricKey="xirr">
              <span className="muted">Seu dinheiro rendeu</span>
            </Tooltip>
            <strong className={(rendeu ?? 0) >= 0 ? "perf-up" : "perf-down"}>
              {signedPct(rendeu)}
            </strong>
            <span className="muted">
              {rendeu == null
                ? "não se compara a índice"
                : data.xirr != null
                  ? "ao ano · não se compara a índice"
                  : `em ${duracao(data.days ?? 0)} · não se compara a índice`}
            </span>
            {data.xirr_ambiguous && (
              <span className="muted">Mais de uma taxa fecha estes fluxos; mostramos a menor.</span>
            )}
          </div>
          <div className="perf-stat">
            <span className="muted">Patrimônio</span>
            <strong>{money(data.current_value)}</strong>
          </div>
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
              marginRight={50}
              active={lido}
              onActive={setHover}
              ariaLabel={`Retorno acumulado: sua carteira ${signedPct(data.twr)} em ${points.length} semanas`}
            >
              {({ x, y, right, top, bottom }) => {
                // Rótulo direto na ponta: identidade sem depender de cor nem de hover. Duas
                // séries que terminam juntas não podem escrever uma por cima da outra.
                const pontas = series.map((s) => [...s.values].reverse().find((v) => v != null));
                const ys = declutter(
                  pontas.map((v) => (v == null ? bottom : y(v))),
                  13,
                  top + 4,
                  bottom,
                );
                return (
                  <>
                    {series.map((s) => (
                      <path
                        key={s.code}
                        d={linePath(s.values, x, y)}
                        fill="none"
                        stroke={s.color}
                        strokeWidth={s.hero ? 3 : 2}
                        strokeDasharray={s.dash === "0" ? undefined : s.dash}
                        strokeLinecap="round"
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
                    {series.map((s, k) =>
                      pontas[k] == null ? null : (
                        <text
                          key={s.code}
                          x={right + 6}
                          y={ys[k] + 4}
                          className={`perf-label ${s.hero ? "perf-label-hero" : ""}`}
                        >
                          {signedPct(pontas[k])}
                        </text>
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
              <span>
                Semana de <strong>{shortWeek(points[ativo].week_end)}</strong>:
              </span>
              {series.map((s) => (
                <span key={s.code} className="perf-readout-item">
                  <span
                    className="perf-swatch"
                    style={{ background: s.color }}
                    aria-hidden="true"
                  />
                  {s.label} {signedPct(s.values[ativo])}
                </span>
              ))}
            </p>
          </>
        )}

        <ul className="perf-legend">
          <li className="perf-legend-item perf-legend-hero">
            <span
              className="perf-swatch"
              style={{ background: "var(--perf-hero)" }}
              aria-hidden="true"
            />
            <span>Sua carteira (TWR)</span>
          </li>
          {disponiveis.map((b) => {
            const ligada = on.includes(b.code);
            const slot = series.findIndex((s) => s.code === b.code);
            const cheio = !ligada && on.length >= MAX_SERIES;
            return (
              <li key={b.code}>
                <button
                  type="button"
                  className={`perf-legend-item ${ligada ? "perf-on" : ""}`}
                  aria-pressed={ligada}
                  disabled={cheio}
                  title={cheio ? `Máximo de ${MAX_SERIES} comparações` : b.source}
                  onClick={() => toggle(b.code)}
                >
                  <span
                    className="perf-swatch"
                    style={{ background: ligada && slot > 0 ? series[slot].color : "var(--muted)" }}
                    aria-hidden="true"
                  />
                  <span>{b.label}</span>
                  {b.proxy && <span className="muted perf-proxy">via {b.proxy}</span>}
                </button>
              </li>
            );
          })}
        </ul>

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

        <p className="muted perf-note">
          Séries partem de zero no início da janela.
          {series.some((s) => s.proxy) && " “via”: proxy por ETF, com taxa e desvio."}
        </p>

        {(data.warnings ?? []).map((w, i) => (
          <p className="muted perf-note" key={i}>
            {w}
          </p>
        ))}
      </section>

      {points.length > 1 && (
        <section className="card perf">
          <h3>Patrimônio e dinheiro que entrou</h3>
          {/* Numa carteira que recebe aporte todo mês o patrimônio cresce com a bolsa parada.
          Esta frase diz quanto do crescimento foi dinheiro novo e quanto foi a carteira. */}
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
              do mercado.
            </p>
            <p className="muted fine-print flush">
              Entrou: compras e depósitos, menos vendas e resgates
              {(data.dividends ?? 0) > 0 &&
                `, menos ${money(data.dividends ?? 0)} de proventos recebidos`}
              . O mercado inclui {(data.dividends ?? 0) > 0 ? "esses proventos e " : ""}o rendimento
              da renda fixa.
              {estimadoNoFim != null &&
                ` Inclui ${money(estimadoNoFim)} de rendimento estimado da RF na última semana.`}
            </p>
          </div>
          {!poucosPontos && <WealthChart points={points} active={lido} onActive={setHover} />}
        </section>
      )}

      {!poucosPontos && (
        <section className="card perf">
          <h3>Semana a semana</h3>
          <WeeklyBars
            points={points}
            cdi={disponiveis.find((b) => b.code === "CDI")?.values ?? null}
            active={lido}
            onActive={setHover}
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
            <th scope="col">Semana</th>
            <th scope="col">Patrimônio</th>
            <th scope="col">Aporte</th>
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
                {p.week_end}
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
