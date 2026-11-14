import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ApiError } from "../api/client";
import {
  useContributionPace,
  useFixedIncome,
  usePlan,
  usePlanLatest,
  usePortfolio,
  usePreferences,
} from "../api/queries";
import { PlanControls } from "../components/PlanControls";
import { RankedList } from "../components/RankedList";
import { HojeVsAlvo } from "../components/HojeVsAlvo";
import { PaceCard } from "../components/PaceCard";
import { buildComparison, monthsAtPace } from "../lib/comparison";
import { HealthBanner } from "../components/HealthBanner";
import { FixedIncomeSuggestionCard } from "../components/FixedIncomeSuggestionCard";
import type { PlanRequest } from "../types";
import { classLabel } from "../lib/classes";
import { money, pct, shortDateTime } from "../lib/format";
import { Icon } from "../components/Icon";

export function PlanPage() {
  const preferences = usePreferences();
  const plan = usePlan();
  const latest = usePlanLatest();
  const portfolio = usePortfolio();
  const fixedIncome = useFixedIncome();
  const pace = useContributionPace();
  const [lastReq, setLastReq] = useState<PlanRequest | null>(null);
  // O teto do piso que está no slider agora: o diagnóstico responde ao ajuste na hora,
  // mesmo antes de salvar como padrão.
  const [ajustePiso, setAjustePiso] = useState<number | null>(null);

  // Plano recém-gerado tem prioridade; senão, o último plano PERSISTIDO — gerar plano,
  // ir à corretora e voltar não perde mais nada (nem repete o POST de 60s).
  const result = plan.data ?? latest.data;
  const isRestored = !plan.data && !!latest.data;

  // A MESMA conta que a Carteira faz. Deliberado: o desvio precisa bater entre as duas
  // telas, e `buildComparison` é a única implementação testada dele.
  const comparison = useMemo(
    () =>
      buildComparison(
        portfolio.data?.positions ?? [],
        portfolio.data?.total_value ?? 0,
        preferences.data?.targets ?? {},
        preferences.data?.class_targets ?? {},
        {
          rendaFixaValue: fixedIncome.data?.portfolio_balance ?? 0,
          legacyInTotal: preferences.data?.legacy_in_total ?? true,
        },
      ),
    [portfolio.data, preferences.data, fixedIncome.data],
  );

  const planError = plan.error instanceof ApiError ? plan.error : null;
  const portfolioUnavailable = planError?.status === 503;

  // O que o teto do piso faz, no ritmo medido: a frase embaixo do slider.
  const efeitoDoPiso = (share: number): string | null => {
    const deficit = fixedIncome.data?.floor?.deficit ?? 0;
    const ritmo = pace.data?.pace ?? null;
    if (deficit <= 0) return "O piso da reserva já está coberto: o teto não muda o plano agora.";
    if (ritmo == null) return null;
    if (share <= 0) return "Com 0%, o piso não recebe aporte e não fecha.";
    const meses = monthsAtPace(deficit, ritmo * Math.min(1, share));
    return `Com ${pct(share, 0)}, o piso (faltam ${money(deficit)}) fecha em ≈ ${
      meses === 1 ? "1 mês" : `${meses} meses`
    } no seu ritmo.`;
  };

  const submit = (req: PlanRequest) => {
    setLastReq(req);
    plan.mutate(req);
  };

  return (
    <main className="page">
      <HealthBanner />

      {/* Diagnóstico antes de ação: a distância entre as duas barras é a pergunta que o
          formulário abaixo responde. Esta tela não tinha título NENHUM — o primeiro
          heading era o h2 do RankedList, que só existe quando há compras a fazer. */}
      <h1 className="page-title">Plantar</h1>
      {/* No desktop (≥1024px) o diagnóstico vira coluna fixa à esquerda: a distância entre
          as barras continua à vista enquanto se rola o plano, que é o que ele justifica.
          No celular as duas colunas empilham na mesma ordem de antes. */}
      <div className="plan-layout">
        <aside className="plan-diag" aria-label="Hoje contra o alvo">
          {!portfolio.isPending && (
            <HojeVsAlvo
              comparison={comparison}
              coberturaLegado={result?.legacy?.gap_coverage}
              gapLegado={result?.legacy?.gap}
              paraOAlvo={{
                ritmo: pace.data,
                floorDeficit: fixedIncome.data?.floor?.deficit ?? 0,
                floorShare: ajustePiso ?? preferences.data?.reserve_floor_share ?? 1,
              }}
            />
          )}
          <PaceCard ritmo={pace.data} compact />
        </aside>

        <div className="plan-main">
          <PlanControls
            preferences={preferences.data}
            preferencesPending={preferences.isPending}
            loading={plan.isPending}
            onSubmit={submit}
            onFloorShareChange={setAjustePiso}
            floorEffect={efeitoDoPiso}
          />

          {/* O plano leva até 60 segundos. Sem região viva, quem usa leitor de tela aperta o
          botão e nada mais é anunciado — nem o fim do cálculo. */}
          <p className="sr-only" role="status">
            {plan.isPending
              ? "Calculando o plano de aporte."
              : plan.isSuccess
                ? "Plano pronto."
                : ""}
          </p>

          {plan.isError && (
            <div className="banner banner-error">
              <Icon name="alert" size={15} />{" "}
              {planError ? planError.userMessage : "Erro ao gerar o plano"}
              {portfolioUnavailable && lastReq && (
                <div className="follow-up">
                  <button
                    className="link-button"
                    onClick={() => plan.mutate({ ...lastReq, allow_empty_portfolio: true })}
                  >
                    Planejar sem a carteira (ignora posições existentes)
                  </button>
                </div>
              )}
            </div>
          )}

          {result && (
            <>
              {isRestored && (
                <p className="muted plan-restored">
                  Último plano{result.created_at ? `, de ${shortDateTime(result.created_at)}` : ""}.
                </p>
              )}
              {(result.classes_skipped ?? []).length > 0 && (
                <div className="banner banner-warn">
                  <Icon name="alert" size={15} /> Sem composição definida:{" "}
                  {(result.classes_skipped ?? []).map((c) => classLabel(c)).join(", ")}. Essas
                  classes ficaram de fora do plano.{" "}
                  <Link to={`/alvo#${(result.classes_skipped ?? [])[0]}`}>definir agora →</Link>
                </div>
              )}
              {(result.warnings ?? []).length > 0 && (
                <div className="banner banner-warn">
                  {(result.warnings ?? []).map((w, i) => (
                    <div key={i}>• {w}</div>
                  ))}
                </div>
              )}
              {/* O diagnóstico subiu para o canteiro, no topo. Aqui fica só a ação, e dentro
              dela a renda fixa vem antes por ser o primeiro degrau da cascata. */}
              {result.fixed_income && (
                <FixedIncomeSuggestionCard
                  suggestion={result.fixed_income}
                  reserve={result.reserve}
                  currency={result.currency}
                  planId={result.plan_id}
                />
              )}
              <RankedList plan={result} />
            </>
          )}
        </div>
      </div>
    </main>
  );
}
