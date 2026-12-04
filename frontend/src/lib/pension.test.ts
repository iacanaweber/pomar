import { describe, expect, it } from "vitest";
import {
  annuityIncome,
  gridMonths,
  monthsUntil,
  projectPension,
  sumOrigins,
  sumProjections,
  type PensionBase,
} from "./pension";
import { projectValue } from "./projection";

const base = (over: Partial<PensionBase> = {}): PensionBase => ({
  contributed: { employee: 10_000, employer: 10_000, unknown: 0 },
  returns: 2_000,
  monthly: { employee: 800, employer: 800, unknown: 0 },
  growth: 0,
  stopAfter: null,
  ...over,
});

describe("projectPension", () => {
  it("com crescimento zero é a mesma conta da Projeção da Carteira", () => {
    const pts = projectPension(base(), 0.035, 240);
    expect(pts[240].value).toBeCloseTo(projectValue(22_000, 1_600, 0.035, 240), 0);
  });

  it("separa o que entrou por origem do que rendeu, e fecha no total", () => {
    const fim = projectPension(base(), 0.05, 120)[120];
    expect(fim.contributed.employee).toBeCloseTo(10_000 + 800 * 120, 2);
    expect(fim.contributed.employer).toBeCloseTo(10_000 + 800 * 120, 2);
    expect(sumOrigins(fim.contributed) + fim.returns).toBeCloseTo(fim.value, 1);
  });

  it("aporte que cresce dá mais que o parado, e só no aporte", () => {
    const parado = projectPension(base(), 0.035, 120)[120];
    const cresce = projectPension(base({ growth: 0.02 }), 0.035, 120)[120];
    expect(cresce.value).toBeGreaterThan(parado.value);
    expect(cresce.contributed.employee).toBeGreaterThan(parado.contributed.employee);
  });

  it("depois da saída o aporte para e o saldo só rende", () => {
    const pts = projectPension(base({ stopAfter: 12 }), 0.035, 24);
    expect(pts[24].contributed.employee).toBe(pts[12].contributed.employee);
    expect(pts[24].value).toBeGreaterThan(pts[12].value);
  });

  it("taxa zero e sem aporte não inventa rendimento", () => {
    const pts = projectPension(base({ monthly: { employee: 0, employer: 0, unknown: 0 } }), 0, 12);
    expect(pts[12].value).toBe(22_000);
    expect(pts[12].returns).toBe(2_000);
  });
});

describe("apoio", () => {
  it("soma contas ponto a ponto", () => {
    const a = projectPension(base(), 0.035, 12);
    const s = sumProjections([a, a]);
    expect(s[12].value).toBeCloseTo(2 * a[12].value, 1);
  });

  it("meses até a saída", () => {
    const hoje = new Date(2026, 11, 4);
    expect(monthsUntil("2050-03-10", hoje)).toBe(279);
    expect(monthsUntil("2026-12-03", hoje)).toBe(0);
  });

  it("grade mensal até 5 anos e anual depois, sempre com o fim", () => {
    expect(gridMonths(3)).toEqual([0, 1, 2, 3]);
    const g = gridMonths(320);
    expect(g[1]).toBe(12);
    expect(g[g.length - 1]).toBe(320);
  });

  it("renda pelo fator do plano", () => {
    expect(annuityIncome(100_000, 0.0031)).toBe(310);
    expect(annuityIncome(100_000, null)).toBeNull();
  });
});
