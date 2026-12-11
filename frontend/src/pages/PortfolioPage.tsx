import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ApiError } from "../api/client";
import {
  useExposure,
  useContributionPace,
  useFixedIncome,
  usePensionSummary,
  usePerformance,
  usePortfolio,
  usePreferences,
} from "../api/queries";
import type { Position } from "../types";
import { PieChart, type Slice } from "../components/PieChart";
import { AssetLink } from "../components/AssetLink";
import { Tooltip } from "../components/Tooltip";
import { money, pct, signedPp } from "../lib/format";
import { categoricalHue, classHue, step } from "../lib/viz";
import { PortfolioVsTarget } from "../components/PortfolioVsTarget";
import { HojeVsAlvo } from "../components/HojeVsAlvo";
import { PaceCard } from "../components/PaceCard";
import { HealthBanner } from "../components/HealthBanner";
import { PerformanceChart } from "../components/PerformanceChart";
import { ProjectionView } from "../components/ProjectionView";
import { buildComparison } from "../lib/comparison";
import { Icon } from "../components/Icon";
import { Skeleton } from "../components/Skeleton";
import { PensionToggle } from "../components/PensionToggle";
import { sumOrigins } from "../lib/pension";

type GroupBy = "target" | "rendimento" | "projecao" | "asset" | "class" | "geography";

/** `param` é o valor de `?ver=` na URL (a primeira visão não tem): a sub-aba sobrevive ao
 *  "voltar" de um ativo e vira endereço. `leitura` é o nome para o leitor de tela, que
 *  antes ouvia "Distribuição da carteira por Por ativo". */
const GROUPS: { key: GroupBy; label: string; param: string; leitura: string }[] = [
  { key: "target", label: "Atual × alvo", param: "", leitura: "atual contra alvo" },
  { key: "rendimento", label: "Rendimento", param: "rendimento", leitura: "rendimento" },
  { key: "projecao", label: "Projeção", param: "projecao", leitura: "projeção" },
  { key: "asset", label: "Por ativo", param: "ativo", leitura: "ativo" },
  { key: "class", label: "Por classe", param: "classe", leitura: "classe" },
  { key: "geography", label: "Por geografia", param: "geografia", leitura: "geografia" },
];

/** Dimensões cuja composição vem do backend: elas incluem a renda fixa marcada, e a
 *  aritmética (rateio de exposição parcial, metas, desvios) é testada lá. */
const FROM_EXPOSURE: GroupBy[] = ["class", "geography"];

// Desvio em p.p. com sinal (`signedPp`, importado de lib/format): a meta secundária é
// informativa, então o número aparece do lado do valor em vez de virar barra ou alerta.

interface Member {
  ticker: string;
  name: string | null;
  value: number; // contribuição da posição para este grupo
}
interface Group {
  label: string;
  /** Código da fatia: a classe em "por classe", o ticker em "por ativo". */
  code?: string;
  value: number;
  /** Só as dimensões vindas do backend (classe, geografia) têm composição e painel de
   *  detalhe. Em "por ativo" o grupo É o ativo — não há o que abrir. */
  members?: Member[];
  targetPct?: number | null;
  deviationPp?: number | null;
}

/** Agrega as POSIÇÕES por ticker — usado só na visão "por ativo".
 *
 *  Não monta `members`: montava, e todo objeto era descartado. O painel de detalhe é
 *  vedado por `by !== "asset"` e `aggregate` só roda quando `by === "asset"`, então o
 *  conteúdo do grupo "Outros" era inalcançável por construção. Em "por ativo" a lista
 *  completa aparece abaixo do gráfico de qualquer jeito. */
function aggregate(positions: Position[]): Group[] {
  const map = new Map<string, Group>();
  for (const p of positions) {
    const g = map.get(p.ticker);
    if (g) g.value += p.value;
    else map.set(p.ticker, { label: p.ticker, code: p.ticker, value: p.value });
  }

  const items = Array.from(map.values()).sort((a, b) => b.value - a.value);
  if (items.length <= 12) return items;
  const head = items.slice(0, 11);
  const cauda = items.slice(11);
  head.push({
    label: `Outros (${cauda.length})`,
    value: cauda.reduce((s, x) => s + x.value, 0),
  });
  return head;
}

export function PortfolioPage() {
  const { data: pf, isLoading, error } = usePortfolio();
  const exposure = useExposure();
  const [perfWindow, setPerfWindow] = useState<string>("all");
  const fixedIncome = useFixedIncome(); // CDI de referência e déficit do piso
  const pace = useContributionPace();
  const preferences = usePreferences();
  // Previdência: só entra no topo, no Rendimento e na Projeção, e só com o interruptor
  // ligado. Alvo, roscas e "% por ativo" seguem sobre a carteira que se rebalanceia.
  const pension = usePensionSummary();
  const previdencia = pension.data?.total ?? 0;
  const comPrevidencia = !!preferences.data?.pension_in_portfolio && previdencia > 0;
  const previdenciaMensal = sumOrigins(pension.data?.monthly);
  // Pela preferência, e não por `comPrevidencia`: esperar o resumo da previdência faria o
  // Rendimento buscar duas vezes. Sem previdência o backend devolve a curva de sempre.
  const performance = usePerformance(perfWindow, !!preferences.data?.pension_in_portfolio);
  // Abre na comparação: "como estou em relação ao que planejei" é a pergunta da aba.
  // A sub-aba mora na URL (`?ver=`), com `replace`: trocar de visão não empilha histórico,
  // mas abrir um ativo e voltar devolve a visão de onde se saiu.
  const [params, setParams] = useSearchParams();
  const by: GroupBy = GROUPS.find((g) => g.param && g.param === params.get("ver"))?.key ?? "target";
  const setBy = (key: GroupBy) => {
    const param = GROUPS.find((g) => g.key === key)?.param ?? "";
    setParams(param ? { ver: param } : {}, { replace: true });
  };
  const [active, setActive] = useState<number | null>(null);

  // `?? []` cria um array novo a cada render e desestabiliza os useMemo abaixo.
  const positions = useMemo(() => pf?.positions ?? [], [pf?.positions]);
  const groups = useMemo(() => {
    if (by === "asset") return aggregate(positions);
    if (!FROM_EXPOSURE.includes(by)) return [];
    const dim = (exposure.data?.dimensions ?? []).find((d) => d.dimension === by);
    return (dim?.items ?? []).map((i) => ({
      label: i.name,
      code: i.code,
      value: i.value,
      targetPct: i.target_pct,
      deviationPp: i.deviation_pp,
      members: (i.members ?? []).map((m) => ({
        ticker: m.label,
        name: m.name ?? null,
        value: m.value,
      })),
    }));
  }, [positions, by, exposure.data]);

  // Um total só para a página inteira: o patrimônio com a renda fixa que conta na carteira.
  // Enquanto a renda fixa vivia só na aba Reserva os dois números coincidiam; hoje, mostrar
  // o do Ghostfolio como "patrimônio" esconderia justamente o que o usuário acabou de marcar.
  const total = exposure.data?.total ?? pf?.total_value ?? 0;

  // A renda fixa das CONTAS vem do resumo da aba Reserva; a das posições atribuídas ao
  // bucket já está em `positions` e é somada dentro de `buildComparison`.
  const rendaFixaContas = fixedIncome.data?.portfolio_balance ?? 0;

  const comparison = useMemo(
    () =>
      buildComparison(
        positions,
        pf?.total_value ?? 0,
        preferences.data?.targets ?? {},
        preferences.data?.class_targets ?? {},
        {
          rendaFixaValue: rendaFixaContas,
          legacyInTotal: preferences.data?.legacy_in_total ?? true,
        },
      ),
    [positions, pf?.total_value, preferences.data, rendaFixaContas],
  );

  // A cor segue a ENTIDADE, nunca a posição (`lib/viz.ts`): por classe, a matiz da classe;
  // por ativo, a matiz da classe dele na cesta, clareando do maior para o menor dentro da
  // classe — a mesma rampa da barra do Alvo. Só a geografia, que não tem classe para
  // seguir, fica com a paleta categórica.
  const slices: Slice[] = useMemo(() => {
    if (by === "class") {
      return groups.map((g) => ({ label: g.label, value: g.value, color: classHue(g.code ?? "") }));
    }
    if (by === "asset") {
      const clsDe = new Map<string, string>();
      for (const p of positions) clsDe.set(p.ticker.toUpperCase(), p.asset_class);
      for (const r of [...comparison.rows, ...comparison.legacy]) {
        clsDe.set(r.ticker, r.cls);
        // O legado agrupado (`also`) conta na cesta do ticker de compra: mesma classe.
        for (const g of r.grouped ?? []) clsDe.set(g, r.cls);
      }
      const cls = groups.map((g) => (g.code ? (clsDe.get(g.code.toUpperCase()) ?? "") : ""));
      return groups.map((g, i) => {
        const doMesmo = cls.filter((c) => c === cls[i]);
        const posicao = cls.slice(0, i).filter((c) => c === cls[i]).length;
        return {
          label: g.label,
          value: g.value,
          color: cls[i] ? step(classHue(cls[i]), posicao, doMesmo.length) : "var(--muted)",
        };
      });
    }
    return groups.map((g, i) => ({ label: g.label, value: g.value, color: categoricalHue(i) }));
  }, [groups, by, positions, comparison]);

  // O denominador da rosca é a soma do que ela DESENHA, e a legenda usa o mesmo.
  // Antes a legenda dividia por `total` (patrimônio, com renda fixa) enquanto a rosca
  // dividia pela soma das fatias (só renda variável em "Por ativo"): dois totais a 100px
  // um do outro, e porcentagens que não fechavam 100%.
  const slicesTotal = useMemo(() => slices.reduce((s, x) => s + x.value, 0), [slices]);

  if (isLoading)
    return (
      <main className="page">
        <Skeleton blocks={["title", "md", "line", "lg"]} />
      </main>
    );

  if (error)
    return (
      <main className="page">
        <div className="banner banner-error">
          <Icon name="alert" size={15} /> Carteira indisponível:{" "}
          {error instanceof ApiError ? error.userMessage : "erro desconhecido"}
        </div>
      </main>
    );

  if (positions.length === 0)
    return (
      <main className="page">
        <div className="banner banner-warn">Nenhuma posição no Ghostfolio.</div>
      </main>
    );

  const selected = active != null ? groups[active] : null;

  // Falha de rede não pode se disfarçar de configuração ausente: sem as preferências,
  // `buildComparison` recebe {} e a comparação anuncia "Defina sua carteira alvo".
  const falhasDeLeitura = [
    preferences.isError && "as metas da carteira alvo",
    exposure.isError && "a exposição por classe e geografia",
  ].filter(Boolean) as string[];

  const ariaLabel = `Distribuição da carteira por ${
    GROUPS.find((g) => g.key === by)?.leitura ?? by
  }: ${slices.map((s) => `${s.label} ${pct(s.value / slicesTotal)}`).join(", ")}`;
  // A rosca por ativo soma só a renda variável; por classe e geografia, o patrimônio.
  // Com o mesmo "Total" no centro, o mesmo ativo parecia pesar duas coisas diferentes.
  const baseDaRosca = by === "asset" ? "Renda variável" : "Patrimônio";

  return (
    <main className="page">
      {/* A curva de rendimento mora aqui: é nesta tela que a captura atrasada importa. */}
      <HealthBanner />
      <h1 className="page-title">Carteira</h1>
      <div className="pf-summary">
        <span className="muted">Patrimônio total</span>
        <strong className="pf-total">{money(total + (comPrevidencia ? previdencia : 0))}</strong>
        <span className="muted">
          {positions.length} posições
          {(exposure.data?.rf_total ?? 0) > 0 && (
            <>
              {" "}
              · renda variável {money(exposure.data!.rv_total)} · renda fixa{" "}
              {money(exposure.data!.rf_total)}
            </>
          )}
          {comPrevidencia && <> · previdência {money(previdencia)}</>}
        </span>
        {fixedIncome.data?.cdi_annual != null && (
          <span className="muted">CDI referência {pct(fixedIncome.data.cdi_annual)} a.a.</span>
        )}
        {previdencia > 0 && (
          <PensionToggle
            value={previdencia}
            on={!!preferences.data?.pension_in_portfolio}
            onTarget={by === "target"}
          />
        )}
      </div>

      {falhasDeLeitura.length > 0 && (
        <div className="banner banner-warn" role="status">
          <Icon name="alert" size={15} /> Não foi possível carregar {falhasDeLeitura.join(" e ")}.
          Os números abaixo estão incompletos.
        </div>
      )}

      {/* `aria-pressed`, e não o contrato de abas: `role="tablist"` exige tabpanel,
          aria-controls e navegação por setas, e nada disso existia — meio contrato é
          pior que nenhum, porque promete ao leitor de tela um comportamento ausente. */}
      <div className="seg pf-seg" aria-label="Como agrupar a carteira">
        {GROUPS.map((g) => (
          <button
            key={g.key}
            aria-pressed={by === g.key}
            className={`seg-btn ${by === g.key ? "seg-on" : ""}`}
            onClick={() => {
              setBy(g.key);
              setActive(null);
            }}
          >
            {g.label}
          </button>
        ))}
      </div>

      {by === "target" && (
        <>
          {/* As barras resumem; a lista por ativo abaixo detalha. Mesmo objeto do
              Plantar, mesma conta — o desvio tem de bater entre as duas telas. */}
          <div className="pf-target-layout">
            <div className="pf-target-diag">
              <HojeVsAlvo
                comparison={comparison}
                paraOAlvo={{
                  ritmo: pace.data,
                  floorDeficit: fixedIncome.data?.floor?.deficit ?? 0,
                  floorShare: preferences.data?.reserve_floor_share ?? 1,
                }}
              />
              <PaceCard ritmo={pace.data} />
            </div>
            <PortfolioVsTarget comparison={comparison} />
          </div>
        </>
      )}

      {by === "rendimento" &&
        (performance.isLoading ? (
          <Skeleton blocks={["lg"]} label="Carregando a curva de rendimento" />
        ) : performance.data ? (
          <PerformanceChart
            data={performance.data}
            window={perfWindow}
            onWindow={setPerfWindow}
            updating={performance.isPlaceholderData}
          />
        ) : (
          <p className="muted">Curva de rendimento indisponível.</p>
        ))}

      {/* O patrimônio de partida é o total desta página; o aporte, o ritmo medido. */}
      {by === "projecao" &&
        // Sem esperar a exposição, o total sairia sem a renda fixa das contas e a projeção
        // pularia de valor ao terminar de carregar.
        (isLoading ||
        pace.isLoading ||
        exposure.isLoading ||
        fixedIncome.isLoading ||
        (!!preferences.data?.pension_in_portfolio && pension.isLoading) ? (
          <Skeleton blocks={["lg"]} label="Carregando a projeção" />
        ) : (
          <ProjectionView
            total={total + (comPrevidencia ? previdencia : 0)}
            pace={pace.data}
            floor={fixedIncome.data?.floor?.floor_corrected ?? 0}
            pensionMonthly={comPrevidencia ? previdenciaMensal : 0}
          />
        ))}

      {by !== "target" && by !== "rendimento" && by !== "projecao" && (
        <div className="pf-chart">
          <div className="pf-chart-pie">
            <PieChart
              slices={slices}
              active={active}
              onActive={setActive}
              ariaLabel={ariaLabel}
              totalLabel={baseDaRosca}
            />
          </div>
          {/* Um <button> de verdade dentro do <li>: Enter e Espaço vêm de graça, o papel
            é anunciado certo, e some o par role="list"/role="listitem" redundante. */}
          <ul className="legend">
            {slices.map((s, i) => (
              <li key={s.label}>
                <button
                  type="button"
                  aria-pressed={active === i}
                  aria-label={`${s.label}: ${money(s.value)}, ${pct(s.value / slicesTotal)}`}
                  className={`legend-item ${active != null && active !== i ? "dim" : ""} ${active === i ? "legend-on" : ""}`}
                  onClick={() => setActive(active === i ? null : i)}
                >
                  <span className="legend-dot" style={{ background: s.color }} />
                  <span className="legend-label">{s.label}</span>
                  <span className="legend-val">
                    {money(s.value)} <span className="muted">· {pct(s.value / slicesTotal)}</span>
                    {groups[i]?.deviationPp != null && (
                      <span className="muted legend-target">
                        {" "}
                        · meta {pct(groups[i].targetPct ?? 0)} ({signedPp(groups[i].deviationPp!)})
                      </span>
                    )}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {by === "geography" && (
        <p className="muted pf-note">Por domicílio do ativo, não por origem da receita.</p>
      )}
      {FROM_EXPOSURE.includes(by) && (exposure.data?.rf_total ?? 0) > 0 && (
        <p className="muted pf-note">
          Inclui {money(exposure.data!.rf_total)} de renda fixa marcada como parte da carteira.
        </p>
      )}

      {by === "asset" && (
        <div className="pf-drill">
          <h3>Por ativo · valor, % do patrimônio e retorno</h3>
          <ul className="pf-drill-list">
            {[...positions]
              .sort((a, b) => b.value - a.value)
              .map((p) => {
                return (
                  <li key={p.ticker} className="pf-drill-item pf-asset-row">
                    <span className="pf-drill-ticker">
                      <AssetLink ticker={p.ticker} />
                    </span>
                    <span className="pf-asset-val">
                      {money(p.value)} <span className="muted">· {pct(p.value / total)}</span>
                    </span>
                    {p.net_performance_pct != null && (
                      <Tooltip metricKey="net_performance">
                        <span
                          className={`pf-perf ${p.net_performance_pct >= 0 ? "pf-perf-up" : "pf-perf-down"}`}
                        >
                          {p.net_performance_pct >= 0 ? "+" : "−"}
                          {pct(Math.abs(p.net_performance_pct))}
                        </span>
                      </Tooltip>
                    )}
                  </li>
                );
              })}
          </ul>
          <p className="muted fine-print">
            Retorno = valorização + proventos desde a compra (Ghostfolio).
          </p>
        </div>
      )}

      {selected && by !== "asset" && (selected.members?.length ?? 0) > 0 && (
        <div className="pf-drill">
          <h3>
            Ativos em <span className="pf-drill-group">{selected.label}</span>{" "}
            <span className="muted">
              · {selected.members!.length} {selected.members!.length === 1 ? "ativo" : "ativos"} ·{" "}
              {money(selected.value)}
            </span>
          </h3>
          <ul className="pf-drill-list">
            {selected.members!.map((m) => (
              <li key={m.ticker} className="pf-drill-item">
                <span className="pf-drill-ticker">
                  <AssetLink ticker={m.ticker} />
                </span>
                {m.name && <span className="pf-drill-name">{m.name}</span>}
                <span className="pf-drill-val">
                  {money(m.value)} <span className="muted">· {pct(m.value / total)}</span>
                </span>
              </li>
            ))}
          </ul>
          <button className="link-button" onClick={() => setActive(null)}>
            Fechar detalhamento
          </button>
        </div>
      )}
    </main>
  );
}
