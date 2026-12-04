import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./client";
import type {
  AccountIn,
  AssignmentsIn,
  EntryIn,
  LabelDimension,
  PlanRequest,
  PreferencesBody,
} from "../types";

export const keys = {
  health: ["health"] as const,
  auth: ["auth"] as const,
  glossary: ["glossary"] as const,
  portfolio: ["portfolio"] as const,
  preferences: ["preferences"] as const,
  watchlist: ["watchlist"] as const,
  income: ["income"] as const,
  fixedIncome: ["fixed-income"] as const,
  contributionPace: ["contribution-pace"] as const,
  planLatest: ["plan-latest"] as const,
  watchlistRadar: ["watchlist-radar"] as const,
  labels: ["labels"] as const,
  assignments: ["label-assignments"] as const,
  indexers: ["indexers"] as const,
  performance: ["performance"] as const,
  pension: ["pension"] as const,
};

export const useHealth = () => useQuery({ queryKey: keys.health, queryFn: api.health });
export const useAuthStatus = () => useQuery({ queryKey: keys.auth, queryFn: api.authStatus });
// Nome distinto do hook de contexto `useGlossary` (hooks/useGlossary.ts).
export const useGlossaryQuery = () =>
  useQuery({ queryKey: keys.glossary, queryFn: api.glossary, staleTime: Infinity });
export const usePortfolio = () => useQuery({ queryKey: keys.portfolio, queryFn: api.portfolio });
/** Composição do patrimônio inteiro — inclui a renda fixa marcada, ao contrário de
 *  `usePortfolio`, que é a leitura crua do Ghostfolio. */
export const useExposure = () =>
  useQuery({ queryKey: [...keys.portfolio, "exposure"], queryFn: api.exposure });
export const usePreferences = () =>
  useQuery({ queryKey: keys.preferences, queryFn: api.preferences });
export const useWatchlist = () => useQuery({ queryKey: keys.watchlist, queryFn: api.watchlist });

export function useLogin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (password: string) => api.login(password),
    onSuccess: () => qc.invalidateQueries(),
  });
}

export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.logout(),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.auth }),
  });
}

export function useSavePreferences() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: PreferencesBody) => api.savePreferences(body),
    onSuccess: (data) => {
      qc.setQueryData(keys.preferences, data);
      // O piso da reserva vem resolvido no resumo da renda fixa (valor, IPCA, modo), e
      // ele depende das preferências: sem isto, o cartão seguia mostrando o piso antigo
      // depois de salvar.
      qc.invalidateQueries({ queryKey: keys.fixedIncome });
    },
  });
}

export function useAddWatchlist() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ ticker, note }: { ticker: string; note?: string }) =>
      api.addWatchlist(ticker, note),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.watchlist }),
  });
}

export function useRemoveWatchlist() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (ticker: string) => api.removeWatchlist(ticker),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.watchlist }),
  });
}

/** Gerar plano é uma ação (POST com efeito), por isso é uma mutation, não query.
 *  O resultado alimenta o cache de 'último plano': navegar para outra aba e voltar
 *  NÃO perde mais o plano (nem força um novo POST de até 60s). */
export function usePlan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: PlanRequest) => api.plan(req),
    onSuccess: (data) => qc.setQueryData(keys.planLatest, data),
  });
}

/** Último plano persistido no servidor (restaura a PlanPage ao montar). */
export const usePlanLatest = () =>
  useQuery({
    queryKey: keys.planLatest,
    queryFn: api.planLatest,
    staleTime: Infinity, // só muda quando um novo plano é gerado (setQueryData acima)
    retry: false, // 404 = nunca gerou plano; não é erro a repetir
  });

export const useIncome = () => useQuery({ queryKey: keys.income, queryFn: api.income });

export const useYocHistory = (ticker: string) =>
  useQuery({
    queryKey: ["yoc-history", ticker],
    queryFn: () => api.yocHistory(ticker),
    enabled: !!ticker,
  });

export const useWatchlistRadar = () =>
  useQuery({
    queryKey: keys.watchlistRadar,
    queryFn: api.watchlistRadar,
    staleTime: 5 * 60 * 1000, // radar é caro (varre a watchlist inteira)
  });

// --- Renda fixa (rastreador / reserva) ---
export const useFixedIncome = () =>
  useQuery({ queryKey: keys.fixedIncome, queryFn: api.fixedIncome });

export function useCreateAccount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: AccountIn) => api.createAccount(body),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.fixedIncome }),
  });
}

export function useAddEntry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: number; body: EntryIn }) => api.addEntry(id, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.fixedIncome }),
  });
}

export const useEntries = (id: number) =>
  useQuery({
    queryKey: [...keys.fixedIncome, "entries", id],
    queryFn: () => api.listEntries(id),
    enabled: id > 0,
  });

export function useDeleteEntry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ accountId, entryId }: { accountId: number; entryId: number }) =>
      api.deleteEntry(accountId, entryId),
    // invalida tudo sob ["fixed-income"] (resumo + listas de lançamentos)
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.fixedIncome }),
  });
}

export function useArchiveAccount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api.archiveAccount(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.fixedIncome }),
  });
}

/** PATCH parcial da conta: renomear, trocar instituição/tipo e DESARQUIVAR. */
export function useUpdateAccount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: number; body: Parameters<typeof api.updateAccount>[1] }) =>
      api.updateAccount(id, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.fixedIncome }),
  });
}

// --- Rótulos por dimensão e cesta de indexadores ---

/** Os rótulos mudam raramente (os embutidos são fixos), então valem uma cache longa. */
export const useLabels = (dimension: LabelDimension) =>
  useQuery({
    queryKey: [...keys.labels, dimension],
    queryFn: () => api.labels(dimension),
    staleTime: 10 * 60 * 1000,
  });

export const useAssignments = (params: Parameters<typeof api.assignments>[0]) =>
  useQuery({
    queryKey: [...keys.assignments, params],
    queryFn: () => api.assignments(params),
    enabled: !!params.dimension,
  });

export function useSetAssignments() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: AssignmentsIn) => api.setAssignments(body),
    // rótulo de bucket muda a classificação da carteira inteira; o de indexador muda a
    // cesta de renda fixa. Invalidar de menos aqui deixa a tela mentindo até o F5.
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.assignments });
      qc.invalidateQueries({ queryKey: keys.indexers });
      qc.invalidateQueries({ queryKey: keys.portfolio });
    },
  });
}

export const useIndexers = () => useQuery({ queryKey: keys.indexers, queryFn: api.indexers });

/** Curva de rendimento. A série é semanal, então cache longo: ela não muda entre visitas.
 *
 *  Trocar de janela mantém a anterior na tela até a nova chegar. Sem isso o esqueleto
 *  desmontava os gráficos, e as séries ligadas e a semana lida voltavam ao padrão. */
export const usePerformance = (window = "all", includePension = false) =>
  useQuery({
    queryKey: [...keys.performance, window, includePension],
    queryFn: () => api.performance(window, includePension),
    staleTime: 30 * 60 * 1000,
    placeholderData: keepPreviousData,
  });

/** Ritmo de aporte dos últimos meses completos. Só muda quando entra transação nova, e o
 *  mês corrente nem conta: cache de 30 minutos. */
export const useContributionPace = () =>
  useQuery({
    queryKey: keys.contributionPace,
    queryFn: api.contributionPace,
    staleTime: 30 * 60 * 1000,
  });

export const useAsset = (ticker: string) =>
  useQuery({ queryKey: ["asset", ticker], queryFn: () => api.asset(ticker), enabled: !!ticker });

// --- Previdência privada ---

/** Resumo de todas as contas. A cota da CVM é atualizada em segundo plano a cada leitura
 *  (no máximo uma vez por dia), então o cache aqui é curto. */
export const usePensionSummary = () =>
  useQuery({ queryKey: [...keys.pension, "summary"], queryFn: api.pensionSummary });

export const usePensionHistory = (accountId?: number) =>
  useQuery({
    queryKey: [...keys.pension, "history", accountId ?? "all"],
    queryFn: () => api.pensionHistory(accountId),
    placeholderData: keepPreviousData,
  });

export const usePensionEntries = (accountId: number, enabled: boolean) =>
  useQuery({
    queryKey: [...keys.pension, "entries", accountId],
    queryFn: () => api.pensionEntries(accountId),
    enabled,
  });

/** Tudo da previdência mais o que a Carteira soma dela (Rendimento com o interruptor). */
function invalidatePension(qc: ReturnType<typeof useQueryClient>) {
  qc.invalidateQueries({ queryKey: keys.pension });
  qc.invalidateQueries({ queryKey: keys.performance });
}

export function usePensionImport() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ doc, dryRun }: { doc: unknown; dryRun: boolean }) =>
      api.pensionImport(doc, dryRun),
    onSuccess: (r, { dryRun }) => {
      if (!dryRun && r.ok) invalidatePension(qc);
    },
  });
}

export function useUpdatePensionAccount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      body,
    }: {
      id: number;
      body: Parameters<typeof api.updatePensionAccount>[1];
    }) => api.updatePensionAccount(id, body),
    onSuccess: () => invalidatePension(qc),
  });
}

export function useUpdatePensionFund() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: number; body: Parameters<typeof api.updatePensionFund>[1] }) =>
      api.updatePensionFund(id, body),
    onSuccess: () => invalidatePension(qc),
  });
}

export function useAddPensionEntry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (
      p:
        | { type: "balance"; fundId: number; body: Parameters<typeof api.addPensionBalance>[1] }
        | { type: "movement"; fundId: number; body: Parameters<typeof api.addPensionMovement>[1] },
    ) =>
      p.type === "balance"
        ? api.addPensionBalance(p.fundId, p.body)
        : api.addPensionMovement(p.fundId, p.body),
    onSuccess: () => invalidatePension(qc),
  });
}

export function useDeletePensionEntry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ type, id }: { type: "balance" | "movement"; id: number }) =>
      api.deletePensionEntry(type, id),
    onSuccess: () => invalidatePension(qc),
  });
}

export function useDeletePensionStatement() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api.deletePensionStatement(id),
    onSuccess: () => invalidatePension(qc),
  });
}
