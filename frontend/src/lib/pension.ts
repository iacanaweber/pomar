// Previdência — projeção e rótulos. Puro, em R$ de HOJE, como a Projeção da Carteira.
//
// Mesmas premissas de lib/projection: faixas FIXAS de retorno real, nunca o rendimento
// realizado do fundo. O que muda é o aporte, que aqui pode crescer: o salário sobe, e
// com ele a contribuição. O crescimento é REAL (acima da inflação) e vem do backend já
// escolhido: 0% até a conta ter dois reajustes ou 24 meses de dado, e o inferido depois
// (ver services/pension.py). Com crescimento 0 a conta é exatamente a da Projeção.

import type { PensionAccount, PensionByOrigin } from "../types";
import { monthlyRate } from "./projection";

export const ORIGINS = ["employee", "employer", "unknown"] as const;
export type Origin = (typeof ORIGINS)[number];

export const ORIGIN_LABEL: Record<Origin, string> = {
  employee: "Você",
  employer: "Empresa",
  unknown: "Não informado",
};

/** Cor fixa por série (validada no claro e no escuro; ver index.css). */
export const ORIGIN_COLOR: Record<Origin | "returns", string> = {
  employee: "var(--prev-voce)",
  employer: "var(--prev-empresa)",
  unknown: "var(--prev-ninf)",
  returns: "var(--prev-rend)",
};

const cents = (v: number) => Math.round(v * 100) / 100;

export const zero = (): Record<Origin, number> => ({ employee: 0, employer: 0, unknown: 0 });

export function sumOrigins(o: Partial<PensionByOrigin> | null | undefined): number {
  return ORIGINS.reduce((s, k) => s + (o?.[k] ?? 0), 0);
}

/** Uma conta como a projeção a enxerga: onde está hoje, quanto entra por mês, até quando. */
export interface PensionBase {
  /** Abertura + aportes até hoje, por origem: o que saiu do bolso (seu ou da empresa). */
  contributed: Record<Origin, number>;
  /** Rendimento acumulado até hoje (pode ser negativo). */
  returns: number;
  monthly: Record<Origin, number>;
  /** Crescimento REAL do aporte, ao ano. */
  growth: number;
  /** Meses até a saída do plano; depois dela o aporte para e o saldo só rende. */
  stopAfter: number | null;
}

export function baseOf(a: PensionAccount, today = new Date()): PensionBase {
  const contributed = zero();
  for (const o of ORIGINS) contributed[o] = (a.opening?.[o] ?? 0) + (a.contributed?.[o] ?? 0);
  const monthly = zero();
  for (const o of ORIGINS) monthly[o] = a.monthly?.[o] ?? 0;
  return {
    contributed,
    returns: a.returns ?? 0,
    monthly,
    growth: a.growth.used,
    stopAfter: a.retirement_date ? monthsUntil(a.retirement_date, today) : null,
  };
}

export interface PensionPoint {
  month: number;
  value: number;
  contributed: Record<Origin, number>;
  returns: number;
}

/** Saldo mês a mês: rende `annual` real, o aporte entra no FIM do mês e cresce `growth`
 *  ao ano (contínuo, mês a mês). O que entra é separado por origem; o resto é rendimento.
 *  Com `growth` 0 e sem saída, dá o mesmo que `projectValue`. */
export function projectPension(b: PensionBase, annual: number, months: number): PensionPoint[] {
  const i = monthlyRate(annual);
  const g = (1 + b.growth) ** (1 / 12) - 1;
  const contrib = { ...b.contributed };
  let value = sumOrigins(b.contributed) + b.returns;
  const out: PensionPoint[] = [
    { month: 0, value: cents(value), contributed: { ...contrib }, returns: cents(b.returns) },
  ];
  for (let m = 1; m <= months; m++) {
    value *= 1 + i;
    const ativo = b.stopAfter == null || m <= b.stopAfter;
    if (ativo) {
      const fator = (1 + g) ** (m - 1);
      for (const o of ORIGINS) {
        const c = b.monthly[o] * fator;
        contrib[o] += c;
        value += c;
      }
    }
    const aportado = sumOrigins(contrib);
    out.push({
      month: m,
      value: cents(value),
      contributed: {
        employee: cents(contrib.employee),
        employer: cents(contrib.employer),
        unknown: cents(contrib.unknown),
      },
      returns: cents(value - aportado),
    });
  }
  return out;
}

/** Soma ponto a ponto de projeções de mesmo comprimento (a visão "Todas"). */
export function sumProjections(ps: PensionPoint[][]): PensionPoint[] {
  if (!ps.length) return [];
  return ps[0].map((_, k) => {
    const contributed = zero();
    let value = 0;
    let returns = 0;
    for (const p of ps) {
      value += p[k].value;
      returns += p[k].returns;
      for (const o of ORIGINS) contributed[o] += p[k].contributed[o];
    }
    for (const o of ORIGINS) contributed[o] = cents(contributed[o]);
    return { month: ps[0][k].month, value: cents(value), contributed, returns: cents(returns) };
  });
}

/** Meses inteiros de hoje até a data (0 se já passou). */
export function monthsUntil(iso: string, today = new Date()): number {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  let meses = (y - today.getFullYear()) * 12 + (m - 1 - today.getMonth());
  if (d < today.getDate()) meses -= 1;
  return Math.max(0, meses);
}

/** Pontos do gráfico: mensal até 5 anos, anual depois, sempre com o último mês. */
export function gridMonths(months: number): number[] {
  const passo = months <= 60 ? 1 : 12;
  const out: number[] = [];
  for (let m = 0; m <= months; m += passo) out.push(m);
  if (out[out.length - 1] !== months) out.push(months);
  return out;
}

/** Renda mensal vitalícia que o saldo compra pelo FATOR do plano (o extrato do Santander
 *  traz algo como 0,003: R$ 3,00 por mês a cada R$ 1.000). É a tábua contratada hoje; a seguradora
 *  pode mudá-la até a saída. Antes do IR. */
export function annuityIncome(value: number, factor: number | null | undefined): number | null {
  return factor ? cents(value * factor) : null;
}
