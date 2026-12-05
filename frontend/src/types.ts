// Tipos do contrato da API — fonte ÚNICA, derivada de /openapi.json.
// NÃO editar à mão os DTOs: regenerar o schema com `npm run gen:api` (precisa do
// backend acessível) e estes re-exports passam a refletir o contrato automaticamente.
import type { components } from "./api/schema";

type Schemas = components["schemas"];

// --- DTOs gerados do backend ---
export type PlanRequest = Schemas["PlanRequest"];
export type PlanResponse = Schemas["PlanResponse"];
export type PlanAsset = Schemas["PlanAsset"];
export type Portfolio = Schemas["Portfolio"];
export type Position = Schemas["Position"];
export type ExposureResponse = Schemas["ExposureResponse"];
export type PreferencesBody = Schemas["PreferencesBody"];
export type IncomeResponse = Schemas["IncomeResponse"];
export type AssetDetailResponse = Schemas["AssetDetailResponse"];
export type Fundamentals = Schemas["Fundamentals"];
export type ReserveSuggestion = Schemas["ReserveSuggestion"];
export type FixedIncomeSuggestion = Schemas["FixedIncomeSuggestion"];

// --- Yield on Cost (dos snapshots mensais) ---
export type YocPoint = Schemas["YocPoint"];

// --- curva de rendimento (TWR semanal) ---
export type PerformanceResponse = Schemas["PerformanceResponse"];
export type ContributionPace = Schemas["ContributionPace"];

// --- Previdência privada ---
/** O OpenAPI marca como opcional todo campo com valor padrão, mas a API serializa todos.
 *  Para as respostas da previdência, o tipo diz a verdade: tudo presente (null continua
 *  sendo null). */
type Full<T> = T extends (infer U)[]
  ? Full<U>[]
  : T extends object
    ? { [K in keyof T]-?: Full<Exclude<T[K], undefined>> }
    : T;
export type PensionSummary = Full<Schemas["PensionSummary"]>;
export type PensionAccount = Full<Schemas["PensionAccountOut"]>;
export type PensionFund = Full<Schemas["PensionFundOut"]>;
export type PensionHistory = Full<Schemas["PensionHistory"]>;
export type PensionHistoryPoint = Full<Schemas["PensionHistoryPoint"]>;
export type PensionMonth = Full<Schemas["PensionMonthContribution"]>;
export type PensionByOrigin = Full<Schemas["PensionByOrigin"]>;
export type PensionGrowth = Full<Schemas["PensionGrowth"]>;
export type PensionLadder = Full<Schemas["PensionLadder"]>;
export type PensionLadderIn = Schemas["PensionLadderIn"];
export type PensionImportReport = Full<Schemas["PensionImportReport"]>;
export type PensionAccountPatch = Schemas["PensionAccountPatch"];
export type PensionEntry = Full<Schemas["PensionEntryOut"]>;
export type PensionManualBalance = Schemas["PensionManualBalance"];
export type PensionManualMovement = Schemas["PensionManualMovement"];
export type PensionOrigin = PensionManualBalance["origin"];

// --- Planos salvos e radar da watchlist (v4) ---
export type RadarResponse = Schemas["RadarResponse"];
export type RadarItem = Schemas["RadarItem"];

// --- Renda fixa (rastreador) ---
export type FixedIncomeSummary = Schemas["FixedIncomeSummary"];
export type FloorStatus = Schemas["FloorStatus"];
export type AccountSummary = Schemas["AccountSummary"];
export type AccountIn = Schemas["AccountIn"];
export type AccountPatch = Schemas["AccountPatch"];
export type EntryIn = Schemas["EntryIn"];
// Literals são inlinados pelo OpenAPI (não viram schema próprio): derivam do DTO.
export type Purpose = AccountSummary["purpose"];
export type Liquidity = AccountSummary["liquidity"];
export type NewLiquidity = AccountIn["liquidity"];

// --- Cesta de RENDA_FIXA: os itens são tags de indexador, não tickers ---
export type IndexersResponse = Schemas["IndexersResponse"];

// --- Rótulos por dimensão (bucket / indexer / geography) ---
export type LabelOut = Schemas["LabelOut"];
export type LabelIn = Schemas["LabelIn"];
export type AssignmentOut = Schemas["AssignmentOut"];
export type AssignmentsIn = Schemas["AssignmentsIn"];
export type LabelDimension = "bucket" | "indexer" | "geography";

/** Lançamento de renda fixa (a rota GET .../entries devolve { items: FixedIncomeEntry[] }). */
export interface FixedIncomeEntry {
  id: number;
  account_id: number;
  kind: "balance" | "deposit" | "withdrawal";
  amount: number;
  entry_date: string;
  note?: string | null;
}

// --- Tipos de respostas que o FastAPI devolve como dict livre (sem response_model),
//     portanto não vêm tipados no OpenAPI; declarados aqui manualmente. ---
export interface GlossaryEntry {
  label: string;
  definition: string;
  source: string;
  interpretation: string;
}
export type Glossary = Record<string, GlossaryEntry>;

export interface Preferences {
  aporte_default: number | null;
  targets: Record<string, number>;
  min_ticket: number;
  lot_mode: string;
  /** @deprecated Virou o peso da classe RENDA_FIXA + o piso em R$. Não é mais lido. */
  reserve_target: number;
  bazin_target_mode: string;
  bazin_target_yield?: number | null;
  /** Carteira alvo: peso (0..1) de cada item dentro da sua classe. Em RENDA_FIXA o item
   *  é uma tag de indexador (CDI, IPCA…); nas demais, um ticker.
   *  Um item pode ser `number` (peso simples) ou `{weight, also}` (grupo com legados). */
  class_targets: Record<string, Record<string, number | { weight: number; also: string[] }>>;
  /** Piso da reserva: o mínimo que fica em renda fixa de resgate imediato. */
  reserve_floor_amount: number;
  reserve_floor_date: string | null;
  reserve_floor_index: "none" | "ipca";
  /** Se os ativos fora da carteira alvo entram na base dos alvos em R$ das demais classes. */
  legacy_in_total: boolean;
  /** Teto do aporte para o PISO da reserva (0..1). 1 = prioridade absoluta. */
  reserve_floor_share: number;
  /** 'fixed': o piso é `reserve_floor_amount`. 'months': custo mensal × meses. */
  reserve_floor_mode: "fixed" | "months";
  /** `null` = não configurado (diferente de zero). */
  reserve_monthly_cost: number | null;
  reserve_months: number | null;
  /** A previdência entra no total, no Rendimento e na Projeção da Carteira. */
  pension_in_portfolio: boolean;
}

export interface WatchlistItem {
  ticker: string;
  asset_class: string;
  note: string | null;
  added_at: string | null;
  last_validated_at: string | null;
  valid: number;
}

/** Captura semanal em dia? Só datas e flags: `/health` é rota aberta. */
export interface WeeklyCaptureStatus {
  last_week_of: string | null;
  last_week_end: string | null;
  captured_at: string | null;
  expected_week_end: string;
  capture_overdue: boolean;
}

export interface HealthStatus {
  status?: string;
  ghostfolio: boolean;
  brapi: boolean;
  /** `null` quando o status da captura não pôde ser lido. */
  weekly?: WeeklyCaptureStatus | null;
}

export interface AuthStatus {
  auth_required: boolean;
  authenticated: boolean;
}
