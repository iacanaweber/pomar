import { useState } from "react";
import { ApiError } from "../../api/client";
import { usePensionHistory, usePensionSummary } from "../../api/queries";
import { isoToBR, money, shortDateTime } from "../../lib/format";
import { ORIGINS, ORIGIN_COLOR, ORIGIN_LABEL, sumOrigins } from "../../lib/pension";
import { Icon } from "../../components/Icon";
import { Skeleton } from "../../components/Skeleton";
import { ContributionsChart } from "./ContributionsChart";
import { EvolutionChart } from "./EvolutionChart";
import { ImportButton } from "./ImportButton";
import { PensionAccountCard } from "./PensionAccountCard";
import { PensionProjection } from "./PensionProjection";
import { Swatch } from "./StackedArea";

/** Previdência privada: as contas (Santander, Itaú…), a evolução separada em você, empresa
 *  e rendimento, os aportes e a projeção até a saída.
 *
 *  Os dados vêm de extratos lidos e importados (previdencia/README.md); entre um extrato e
 *  outro, a cota da CVM move o saldo e os aportes seguem previstos — a tela diz quando um
 *  número é estimado. Esta aba não mexe no Alvo nem no Plantar: dentro do plano não dá
 *  para rebalancear por aporte. A Carteira a inclui quando o interruptor de lá está ligado. */
export function PensionPage() {
  const summary = usePensionSummary();
  const [conta, setConta] = useState<number | null>(null);
  const history = usePensionHistory(conta ?? undefined);

  const todas = (summary.data?.accounts ?? []).filter((a) => !a.archived);
  const selecionadas = conta == null ? todas : todas.filter((a) => a.id === conta);
  const aportado = Object.fromEntries(
    ORIGINS.map((o) => [o, selecionadas.reduce((s, a) => s + a.opening[o] + a.contributed[o], 0)]),
  ) as Record<(typeof ORIGINS)[number], number>;
  const rendimento = selecionadas.reduce((s, a) => s + a.returns, 0);
  const total = selecionadas.reduce((s, a) => s + a.value, 0);
  const mensal = selecionadas.reduce((s, a) => s + sumOrigins(a.monthly), 0);
  const previstos = selecionadas.reduce((s, a) => s + a.projected_contributions, 0);
  const estimado = selecionadas.some((a) => a.estimated);
  const reajustes = selecionadas.flatMap((a) =>
    a.growth.reajustes.map((r) => ({ ...r, account: selecionadas.length > 1 ? a.name : null })),
  );
  const ir = summary.data?.tax_year;

  return (
    <main className="page">
      <h1 className="page-title">Previdência</h1>

      {summary.isLoading && <Skeleton blocks={["md", "line", "lg", "lg"]} />}
      {summary.error && (
        <div className="banner banner-error">
          <Icon name="alert" size={15} />{" "}
          {summary.error instanceof ApiError
            ? summary.error.userMessage
            : "Erro ao ler a previdência."}
        </div>
      )}

      {summary.data && todas.length === 0 && (
        <div className="card prev-empty">
          <p className="flush">
            Nenhuma conta ainda. Leia o extrato seguindo <code>previdencia/README.md</code>, gere o
            JSON e importe aqui.
          </p>
          <ImportButton />
        </div>
      )}

      {todas.length > 0 && (
        <>
          <div className="pf-summary">
            <span className="muted">
              {conta == null ? "Total em previdência" : selecionadas[0]?.name}
            </span>
            <strong className="pf-total">{money(total)}</strong>
            <span className="prev-split">
              {ORIGINS.filter((o) => aportado[o] > 0).map((o) => (
                <span key={o}>
                  <Swatch color={ORIGIN_COLOR[o]} /> {ORIGIN_LABEL[o]}{" "}
                  <strong>{money(aportado[o])}</strong>
                </span>
              ))}
              <span>
                <Swatch color={ORIGIN_COLOR.returns} /> Rendimento{" "}
                <strong className={rendimento >= 0 ? "" : "perf-down"}>{money(rendimento)}</strong>
              </span>
            </span>
            {mensal > 0 && (
              <span className="muted">
                Entra por mês: {money(mensal)}, somando você e a empresa.
              </span>
            )}
            {(estimado || previstos > 0) && (
              <span className="muted">
                {previstos > 0
                  ? `Inclui ${money(previstos)} de aportes previstos depois do último extrato.`
                  : "O valor de hoje anda pela cota projetada desde o último dado."}
              </span>
            )}
          </div>

          {todas.length > 1 && (
            <div className="seg prev-seg-wrap" role="group" aria-label="Conta">
              <button
                aria-pressed={conta == null}
                className={`seg-btn ${conta == null ? "seg-on" : ""}`}
                onClick={() => setConta(null)}
              >
                Todas
              </button>
              {todas.map((a) => (
                <button
                  key={a.id}
                  aria-pressed={conta === a.id}
                  className={`seg-btn ${conta === a.id ? "seg-on" : ""}`}
                  onClick={() => setConta(a.id)}
                >
                  {a.name}
                </button>
              ))}
            </div>
          )}

          <div className="perf-stack">
            {history.isLoading ? (
              <Skeleton blocks={["lg"]} label="Carregando a evolução" />
            ) : (
              history.data && <EvolutionChart points={history.data.points} />
            )}
            {history.data && history.data.contributions.length > 0 && (
              <ContributionsChart months={history.data.contributions} reajustes={reajustes} />
            )}
            <PensionProjection key={conta ?? "todas"} accounts={selecionadas} />
          </div>

          {ir && ir.employee > 0 && (
            <p className="card prev-ir flush">
              <strong>IR {ir.year}:</strong> suas contribuições somam {money(ir.employee)}
              {ir.inferred > 0 && ` (${money(ir.inferred)} com origem inferida)`}. No PGBL, elas
              abatem até 12% da renda bruta tributável na declaração completa.
            </p>
          )}

          <ul className="cards prev-accounts">
            {selecionadas.map((a) => (
              <PensionAccountCard key={a.id} account={a} />
            ))}
          </ul>

          <ImportButton />

          <p className="disclaimer">
            {summary.data?.quotes_refreshed_at
              ? `Cotas da CVM lidas em ${shortDateTime(summary.data.quotes_refreshed_at)}. `
              : ""}
            Último extrato:{" "}
            {selecionadas
              .map((a) => `${a.name} ${a.data_until ? isoToBR(a.data_until) : "—"}`)
              .join(" · ")}
            . Valores antes do IR.
          </p>
        </>
      )}
    </main>
  );
}
