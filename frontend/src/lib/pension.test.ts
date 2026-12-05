import { describe, expect, it } from "vitest";
import {
  annuityIncome,
  gridMonths,
  ladderFactor,
  monthsUntil,
  projectPension,
  sumOrigins,
  sumProjections,
  type PensionBase,
} from "./pension";
import { projectValue } from "./projection";

const base = (over: Partial<PensionBase> = {}): PensionBase => ({
  before: { employee: 0, employer: 0, unknown: 0 },
  contributed: { employee: 10_000, employer: 10_000, unknown: 0 },
  returns: 2_000,
  monthly: { employee: 800, employer: 800, unknown: 0 },
  growth: 0,
  ladder: null,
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

  it("o que estava no 1º extrato fica à parte: não vira aporte nem rendimento", () => {
    const b = base({ before: { employee: 3_000, employer: 1_000, unknown: 0 } });
    const pts = projectPension(b, 0, 12);
    expect(pts[0].value).toBe(26_000);
    expect(pts[12].before.employee).toBe(3_000);
    expect(pts[12].returns).toBe(2_000);
    expect(pts[12].contributed.employee).toBe(10_000 + 800 * 12);
  });

  it("a escada escala o aporte em cada degrau, até o teto", () => {
    // hoje 3%, degraus em nov/27 (4%) e nov/28 (5%), contados de dez/26
    const lad = ladderFactor(
      {
        rate: 3,
        since: "2026-11",
        step: 1,
        cap: 5,
        now: 3,
        data_rate: 2,
        data_month: "2026-11",
        steps: [
          { month: "2027-11", rate: 4 },
          { month: "2028-11", rate: 5 },
        ],
      },
      new Date(2026, 11, 5),
    )!;
    expect([lad(1), lad(10), lad(11), lad(23), lad(60)]).toEqual([1, 1, 4 / 3, 5 / 3, 5 / 3]);
    const sem = projectPension(base(), 0, 24)[24];
    const com = projectPension(base({ ladder: lad }), 0, 24)[24];
    // 10 meses a 800, 12 a 800 × 4/3 e 2 a 800 × 5/3, por origem
    // a saída vem em centavos
    expect(com.contributed.employee - 10_000).toBeCloseTo(
      800 * (10 + 12 * (4 / 3) + 2 * (5 / 3)),
      1,
    );
    expect(com.value).toBeGreaterThan(sem.value);
  });

  it("sem degrau pela frente, a escada não muda nada", () => {
    expect(ladderFactor(null)).toBeNull();
    expect(
      ladderFactor({
        rate: 8,
        since: "2020-11",
        step: 1,
        cap: 8,
        now: 8,
        data_rate: 8,
        data_month: "2026-11",
        steps: [],
      }),
    ).toBeNull();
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
