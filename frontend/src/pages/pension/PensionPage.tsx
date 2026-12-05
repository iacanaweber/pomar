import { useState } from "react";
import { ApiError } from "../../api/client";
import { usePensionHistory, usePensionSummary } from "../../api/queries";
import { isoToBR, money, shortDateTime } from "../../lib/format";
import { ORIGINS, ORIGIN_COLOR, ORIGIN_LABEL, accountColors, sumOrigins } from "../../lib/pension";
import { Icon } from "../../components/Icon";
import { Skeleton } from "../../components/Skeleton";
import { ContributionsChart } from "./ContributionsChart";
import { EvolutionChart, type AccountSeries } from "./EvolutionChart";
import { ImportButton } from "./ImportButton";
import { PensionAccountCard } from "./PensionAccountCard";
import { PensionProjection } from "./PensionProjection";
import { Swatch } from "./StackedArea";

const SPLIT_KEY = "pomar:previdencia:separar";

/** Lembra, neste navegador, se os gráficos de "Todas" separam por origem ou por conta. */
function useSplit(): ["origem" | "conta", (v: "origem" | "conta") => void] {
  const [v, setV] = useState<"origem" | "conta">(() => {
    try {
      return localStorage.getItem(SPLIT_KEY) === "conta" ? "conta" : "origem";
    } catch {
      return "origem";
    }
  });
  const set = (nv: "origem" | "conta") => {
    setV(nv);
    try {
      localStorage.setItem(SPLIT_KEY, nv);
    } catch {
      /* sem armazenamento: vale só nesta visita */
    }
  };
  return [v, set];
}

/** Previdência privada: as contas (Santander, Itaú…), a evolução separada em você, empresa
 *  e rendimento (ou por conta, cada uma na cor dela), os aportes e a projeção até a saída.
 *
 *  Os dados vêm de extratos lidos e importados (previdencia/README.md); entre um extrato e
 *  outro, a cota da CVM move o saldo e os aportes seguem previstos — a tela diz quando um
 *  número é estimado. Esta aba não mexe no Alvo nem no Plantar: dentro do plano não dá
 *  para rebalancear por aporte. A Carteira a inclui quando o interruptor de lá está ligado. */
export function PensionPage() {
  const summary = usePensionSummary();
  const [conta, setConta] = useState<number | null>(null);
  const history = usePensionHistory(conta ?? undefined);
  const [separar, setSeparar] = useSplit();

  const contas = summary.data?.accounts ?? [];
  const cores = accountColors(contas.map((a) => a.id));
  const todas = contas.filter((a) => !a.archived);
  const selecionadas = conta == null ? todas : todas.filter((a) => a.id === conta);
  const porConta: AccountSeries[] | null =
    conta == null && todas.length > 1 && separar === "conta"
      ? todas.map((a) => ({ id: a.id, name: a.name, color: cores[a.id] }))
      : null;
  const aportado = Object.fromEntries(
    ORIGINS.map((o) => [o, selecionadas.reduce((s, a) => s + a.contributed[o], 0)]),
  ) as Record<(typeof ORIGINS)[number], number>;
  // O que já estava no 1º extrato: aporte e rendimento de antes dele, sem separar. Não é
  // "o que saiu do bolso", e por isso fica fora de Você/Empresa.
  const antes = selecionadas.reduce((s, a) => s + sumOrigins(a.opening), 0);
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
              {antes > 0.005 && (
                <span>
                  <Swatch color="var(--muted)" hatched /> Antes do 1º extrato{" "}
                  <strong>{money(antes)}</strong>
                </span>
              )}
            </span>
            {antes > 0.005 && (
              <span className="muted">
                Antes do 1º extrato: aporte e rendimento que o extrato não separa.
              </span>
            )}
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
                  <Swatch color={cores[a.id]} /> {a.name}
                </button>
              ))}
            </div>
          )}
          {conta == null && todas.length > 1 && (
            <div className="prev-split-by">
              <span className="muted fine-print">Separar os gráficos por</span>
              <div className="seg flush" role="group" aria-label="Separar os gráficos por">
                {(["origem", "conta"] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    aria-pressed={separar === v}
                    className={`seg-btn ${separar === v ? "seg-on" : ""}`}
                    onClick={() => setSeparar(v)}
                  >
                    {v === "origem" ? "Origem" : "Conta"}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="perf-stack">
            {history.isLoading ? (
              <Skeleton blocks={["lg"]} label="Carregando a evolução" />
            ) : (
              history.data && <EvolutionChart points={history.data.points} byAccount={porConta} />
            )}
            {history.data && history.data.contributions.length > 0 && (
              <ContributionsChart
                months={history.data.contributions}
                reajustes={reajustes}
                byAccount={porConta}
              />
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
              <PensionAccountCard key={a.id} account={a} color={cores[a.id]} />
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
