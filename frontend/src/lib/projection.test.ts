import { describe, expect, it } from "vitest";

import type { ContributionPace } from "../types";
import {
  contributed,
  defaultContribution,
  extraFor,
  horizonLabel,
  horizonMonths,
  horizonRows,
  horizonTicks,
  monthlyRate,
  projectValue,
  sustainableIncome,
} from "./projection";

/** Laço mês a mês, a definição que a forma fechada tem de reproduzir. */
function laco(p0: number, aporte: number, annual: number, meses: number): number {
  const i = monthlyRate(annual);
  let v = p0;
  for (let m = 0; m < meses; m++) v = v * (1 + i) + aporte;
  return v;
}

const pace = (p: Partial<ContributionPace>): ContributionPace =>
  ({
    months: [],
    pace: null,
    pace_months: 0,
    reference: null,
    slow: false,
    warnings: [],
    ...p,
  }) as ContributionPace;

describe("projectValue", () => {
  it("a forma fechada bate com o laço mês a mês", () => {
    for (const [p0, a, r, n] of [
      [46_075.98, 4_196.93, 0.035, 360],
      [10_000, 0, 0.05, 120],
      [0, 1_000, 0.02, 12],
    ] as const) {
      expect(projectValue(p0, a, r, n)).toBeCloseTo(laco(p0, a, r, n), 2);
    }
  });

  it("um ano a taxa real de 3,5% rende 3,5% sobre o patrimônio parado", () => {
    expect(projectValue(100_000, 0, 0.035, 12)).toBeCloseTo(103_500, 2);
  });

  it("taxa zero é só a soma do que entrou", () => {
    expect(projectValue(1_000, 250, 0, 24)).toBe(1_000 + 250 * 24);
    expect(projectValue(1_000, 250, 0, 24)).toBe(contributed(1_000, 250, 24));
  });

  it("devolve centavos", () => {
    const v = projectValue(12_345.67, 789.01, 0.035, 37);
    expect(Math.round(v * 100) / 100).toBe(v);
  });

  it("taxa maior nunca dá menos", () => {
    const [a, b, c] = [0.02, 0.035, 0.05].map((r) => projectValue(40_000, 3_000, r, 240));
    expect(a).toBeLessThan(b);
    expect(b).toBeLessThan(c);
  });
});

const ultimo = (xs: number[]) => xs[xs.length - 1];

describe("prazo", () => {
  it("mensal até 5 anos, anual depois", () => {
    expect(horizonMonths(1)).toHaveLength(13);
    expect(horizonMonths(5)).toHaveLength(61);
    expect(horizonMonths(10)).toEqual(Array.from({ length: 11 }, (_, k) => 12 * k));
    expect(ultimo(horizonMonths(30))).toBe(360);
  });

  it("as linhas da tabela cabem no prazo e terminam nele", () => {
    expect(horizonRows(1)).toEqual([3, 6, 12]);
    expect(horizonRows(5)).toEqual([12, 24, 36, 60]);
    expect(horizonRows(10)).toEqual([12, 60, 120]);
    expect(horizonRows(20)).toEqual([12, 60, 120, 240]);
    expect(horizonRows(30)).toEqual([12, 60, 120, 240, 360]);
    for (const a of [1, 5, 10, 20, 30]) {
      expect(ultimo(horizonRows(a))).toBe(12 * a);
      expect(horizonTicks(a)[0]).toBe(0);
      expect(ultimo(horizonTicks(a))).toBe(12 * a);
      // todo tick e toda linha caem num ponto do gráfico
      const pontos = new Set(horizonMonths(a));
      for (const m of [...horizonRows(a), ...horizonTicks(a)]) expect(pontos.has(m)).toBe(true);
    }
  });

  it("fala o prazo como gente", () => {
    expect(horizonLabel(0)).toBe("hoje");
    expect(horizonLabel(7)).toBe("7 meses");
    expect(horizonLabel(12)).toBe("1 ano");
    expect(horizonLabel(13)).toBe("1 ano e 1 mês");
    expect(horizonLabel(27)).toBe("2 anos e 3 meses");
  });
});

describe("sustainableIncome", () => {
  it("3,5% ao ano sobre o patrimônio SEM a reserva, por mês", () => {
    expect(sustainableIncome(1_030_000, 30_000)).toBeCloseTo((1_000_000 * 0.035) / 12, 2);
  });

  it("nunca negativa: patrimônio abaixo da reserva não paga renda", () => {
    expect(sustainableIncome(20_000, 30_000)).toBe(0);
  });
});

describe("defaultContribution", () => {
  it("o ritmo medido vem primeiro", () => {
    expect(defaultContribution(pace({ pace: 4_196.93, reference: 8_943.32 }))).toEqual({
      amount: 4_196.93,
      source: "ritmo",
    });
  });

  it("sem ritmo (Ghostfolio fora, ou nada entrando), o aporte habitual", () => {
    expect(defaultContribution(pace({ pace: null, reference: 5_000 }))).toEqual({
      amount: 5_000,
      source: "habitual",
    });
  });

  it("sem nenhum dos dois, zero: não inventa", () => {
    expect(defaultContribution(pace({}))).toEqual({ amount: 0, source: "nenhum" });
    expect(defaultContribution(undefined)).toEqual({ amount: 0, source: "nenhum" });
  });
});

describe("extraFor", () => {
  it("é a diferença entre projetar com e sem o extra", () => {
    const com = projectValue(46_000, 4_500, 0.035, 360);
    const sem = projectValue(46_000, 4_000, 0.035, 360);
    expect(extraFor(500, 0.035, 360)).toBeCloseTo(com - sem, 1);
  });
});
