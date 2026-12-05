// Previdência — projeção e rótulos. Puro, em R$ de HOJE, como a Projeção da Carteira.
//
// Mesmas premissas de lib/projection: faixas FIXAS de retorno real, nunca o rendimento
// realizado do fundo. O que muda é o aporte, que aqui pode crescer: o salário sobe, e
// com ele a contribuição. O crescimento é REAL (acima da inflação) e vem do backend já
// escolhido: 0% até a conta ter dois reajustes ou 24 meses de dado, e o inferido depois
// (ver services/pension.py). Com crescimento 0 a conta é exatamente a da Projeção.
//
// Conta com ESCADA (o plano sobe 1 p.p. do salário por ano até 8%) tem o aporte escalado
// em cada degrau: de 3% para 4% ele cresce 4/3, e assim até o teto.

import type { PensionAccount, PensionByOrigin, PensionLadder } from "../types";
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

/** Cor fixa por CONTA, na ordem do id: a cor segue a conta, não a posição na tela (o
 *  filtro "Todas"/uma conta não repinta nada). Da 5ª conta em diante, o neutro — nunca
 *  um matiz inventado. */
const ACCOUNT_COLORS = [
  "var(--prev-conta-1)",
  "var(--prev-conta-2)",
  "var(--prev-conta-3)",
  "var(--prev-conta-4)",
];

export function accountColors(ids: number[]): Record<number, string> {
  const ordem = [...ids].sort((a, b) => a - b);
  return Object.fromEntries(ordem.map((id, k) => [id, ACCOUNT_COLORS[k] ?? "var(--prev-ninf)"]));
}

const cents = (v: number) => Math.round(v * 100) / 100;

export const zero = (): Record<Origin, number> => ({ employee: 0, employer: 0, unknown: 0 });

export function sumOrigins(o: Partial<PensionByOrigin> | null | undefined): number {
  return ORIGINS.reduce((s, k) => s + (o?.[k] ?? 0), 0);
}

/** Uma conta como a projeção a enxerga: onde está hoje, quanto entra por mês, até quando. */
export interface PensionBase {
  /** O que já estava no 1º extrato, por origem: aporte e rendimento de antes dele, que o
   *  extrato não separa. Não é "o que saiu do bolso" — tem rendimento dentro. */
  before: Record<Origin, number>;
  /** Aportes desde o 1º extrato, por origem (seus ou da empresa). */
  contributed: Record<Origin, number>;
  /** Rendimento desde o 1º extrato (pode ser negativo). */
  returns: number;
  /** Aporte de agora, por origem — já no percentual de hoje, quando há escada. */
  monthly: Record<Origin, number>;
  /** Crescimento REAL do aporte, ao ano (o do salário; a escada vai à parte). */
  growth: number;
  /** Fator do aporte no mês `m` daqui (1 = o de agora). Sem escada, sempre 1. */
  ladder: ((m: number) => number) | null;
  /** Meses até a saída do plano; depois dela o aporte para e o saldo só rende. */
  stopAfter: number | null;
}

const ym = (k: string) => Number(k.slice(0, 4)) * 12 + Number(k.slice(5, 7)) - 1;

/** A escada como fator do aporte: no mês `m` daqui, o percentual do último degrau já
 *  alcançado sobre o de hoje. */
export function ladderFactor(l: PensionLadder | null | undefined, today = new Date()) {
  if (!l || !l.now || !l.steps.length) return null;
  const hoje = today.getFullYear() * 12 + today.getMonth();
  return (m: number) => {
    let rate = l.now;
    for (const s of l.steps) if (ym(s.month) <= hoje + m) rate = s.rate;
    return rate / l.now;
  };
}

export function baseOf(a: PensionAccount, today = new Date()): PensionBase {
  const before = zero();
  const contributed = zero();
  const monthly = zero();
  for (const o of ORIGINS) {
    before[o] = a.opening?.[o] ?? 0;
    contributed[o] = a.contributed?.[o] ?? 0;
    monthly[o] = a.monthly?.[o] ?? 0;
  }
  return {
    before,
    contributed,
    returns: a.returns ?? 0,
    monthly,
    growth: a.growth.used,
    ladder: ladderFactor(a.ladder, today),
    stopAfter: a.retirement_date ? monthsUntil(a.retirement_date, today) : null,
  };
}

export interface PensionPoint {
  month: number;
  value: number;
  before: Record<Origin, number>;
  contributed: Record<Origin, number>;
  returns: number;
}

/** Saldo mês a mês: rende `annual` real, o aporte entra no FIM do mês e cresce `growth`
 *  ao ano (contínuo, mês a mês) e nos degraus da escada. O que entra é separado por
 *  origem; o resto é rendimento. Com `growth` 0, sem escada e sem saída, dá o mesmo que
 *  `projectValue`. */
export function projectPension(b: PensionBase, annual: number, months: number): PensionPoint[] {
  const i = monthlyRate(annual);
  const g = (1 + b.growth) ** (1 / 12) - 1;
  const contrib = { ...b.contributed };
  const antes = sumOrigins(b.before);
  let value = antes + sumOrigins(b.contributed) + b.returns;
  const out: PensionPoint[] = [
    {
      month: 0,
      value: cents(value),
      before: { ...b.before },
      contributed: { ...contrib },
      returns: cents(b.returns),
    },
  ];
  for (let m = 1; m <= months; m++) {
    value *= 1 + i;
    const ativo = b.stopAfter == null || m <= b.stopAfter;
    if (ativo) {
      const fator = (1 + g) ** (m - 1) * (b.ladder ? b.ladder(m) : 1);
      for (const o of ORIGINS) {
        const c = b.monthly[o] * fator;
        contrib[o] += c;
        value += c;
      }
    }
    const aportado = antes + sumOrigins(contrib);
    out.push({
      month: m,
      value: cents(value),
      before: { ...b.before },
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
    const before = zero();
    const contributed = zero();
    let value = 0;
    let returns = 0;
    for (const p of ps) {
      value += p[k].value;
      returns += p[k].returns;
      for (const o of ORIGINS) {
        before[o] += p[k].before[o];
        contributed[o] += p[k].contributed[o];
      }
    }
    for (const o of ORIGINS) {
      before[o] = cents(before[o]);
      contributed[o] = cents(contributed[o]);
    }
    return {
      month: ps[0][k].month,
      value: cents(value),
      before,
      contributed,
      returns: cents(returns),
    };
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
