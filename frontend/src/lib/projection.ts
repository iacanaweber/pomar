// Projeção do patrimônio — pura, em R$ de HOJE.
//
// Tudo aqui é real: o aporte é constante em poder de compra (sobe com a inflação) e a
// taxa é o que sobra ACIMA da inflação. Assim um número de 30 anos se lê como "isto
// compraria hoje", e não como uma cifra nominal inflada que parece riqueza e não é.
//
// As taxas são FIXAS e baixas, nunca o rendimento realizado da carteira: semanas de série
// não dizem nada sobre décadas, e quem planeja a aposentadoria com uma projeção otimista
// descobre o erro tarde demais (avaliação de outubro, roteiro 22).

import type { ContributionPace } from "../types";

/** Cenários de retorno real ao ano. */
export const REAL_RATES = [0.02, 0.035, 0.05] as const;
export const DEFAULT_RATE = 0.035;

/** Retirada anual sobre o patrimônio: convenção internacional conservadora (3–4%). Não
 *  há estudo brasileiro verificável; é régua, não garantia. */
export const WITHDRAWAL_RATE = 0.035;

export const HORIZON_YEARS = [1, 5, 10, 20, 30] as const;
export const MAX_YEARS = 30;

const cents = (v: number) => Math.round(v * 100) / 100;

/** Taxa mensal equivalente a uma anual: (1+a)^(1/12) − 1. */
export function monthlyRate(annual: number): number {
  return (1 + annual) ** (1 / 12) - 1;
}

/** Patrimônio depois de `meses`, com o aporte no FIM de cada mês. Forma fechada:
 *  p0·(1+i)^n + A·((1+i)^n − 1)/i; com taxa zero, p0 + n·A. */
export function projectValue(p0: number, aporte: number, annual: number, meses: number): number {
  const i = monthlyRate(annual);
  if (Math.abs(i) < 1e-12) return cents(p0 + aporte * meses);
  const f = (1 + i) ** meses;
  return cents(p0 * f + (aporte * (f - 1)) / i);
}

/** O que saiu do bolso até lá: o patrimônio de hoje mais os aportes. O vão até o
 *  `projectValue` é o rendimento. */
export function contributed(p0: number, aporte: number, meses: number): number {
  return cents(p0 + aporte * meses);
}

/** Um ponto por ano, de hoje (0) até `anos`. */
export function yearlySeries(p0: number, aporte: number, annual: number, anos = MAX_YEARS) {
  return Array.from({ length: anos + 1 }, (_, k) => projectValue(p0, aporte, annual, 12 * k));
}

/** Renda mensal que o patrimônio sustenta, a `WITHDRAWAL_RATE` ao ano, SEM a reserva:
 *  o piso é dinheiro de emergência e não paga aposentadoria. Antes de IR. */
export function sustainableIncome(valor: number, piso: number): number {
  return cents((Math.max(0, valor - Math.max(0, piso)) * WITHDRAWAL_RATE) / 12);
}

export type ContributionSource = "ritmo" | "habitual" | "nenhum";

/** O aporte que a projeção usa de partida, do lado conservador: o ritmo medido (mediana
 *  do dinheiro líquido dos últimos meses) e, sem ele, o aporte habitual. Nunca inventa:
 *  sem nenhum dos dois, zero, e a tela pede um valor. */
export function defaultContribution(pace: ContributionPace | null | undefined): {
  amount: number;
  source: ContributionSource;
} {
  if (pace?.pace != null && pace.pace > 0) return { amount: cents(pace.pace), source: "ritmo" };
  if (pace?.reference != null && pace.reference > 0)
    return { amount: cents(pace.reference), source: "habitual" };
  return { amount: 0, source: "nenhum" };
}

/** Quanto um aporte EXTRA por mês vira em `meses`: a frase da alavanca. */
export function extraFor(extra: number, annual: number, meses: number): number {
  return projectValue(0, extra, annual, meses);
}
