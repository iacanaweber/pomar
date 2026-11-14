import { describe, expect, it } from "vitest";

import { bandIndex, declutter, monthTicks, nearestIndex, niceTicks } from "./chart";

describe("niceTicks", () => {
  it("cobre o domínio com passos redondos", () => {
    expect(niceTicks(0, 0.049)).toEqual([0, 0.02, 0.04, 0.06]);
    expect(niceTicks(-0.013, 0.031)).toEqual([-0.02, 0, 0.02, 0.04]);
    expect(niceTicks(41_200, 45_400)).toEqual([40_000, 42_000, 44_000, 46_000]);
    expect(niceTicks(0, 1, 4)).toEqual([0, 0.25, 0.5, 0.75, 1]);
  });

  it("não acumula erro de ponto flutuante", () => {
    for (const t of niceTicks(0, 0.7)) expect(String(t).length).toBeLessThan(6);
  });

  it("abre um domínio degenerado em vez de dividir por zero", () => {
    const t = niceTicks(0, 0);
    expect(t[0]).toBeLessThan(0);
    expect(t[t.length - 1]).toBeGreaterThan(0);
  });

  it("o primeiro tick fica no mínimo ou abaixo, o último no máximo ou acima", () => {
    const t = niceTicks(123, 987, 5);
    expect(t[0]).toBeLessThanOrEqual(123);
    expect(t[t.length - 1]).toBeGreaterThanOrEqual(987);
  });
});

describe("declutter", () => {
  it("afasta rótulos colados mantendo a ordem de entrada", () => {
    const ys = declutter([100, 102, 50], 13, 0, 200);
    expect(ys[2]).toBe(50);
    expect(ys[1] - ys[0]).toBeGreaterThanOrEqual(13);
    expect(ys[0]).toBe(100);
  });

  it("não deixa nada passar da base: empurra para cima", () => {
    const ys = declutter([195, 198, 199], 13, 0, 200);
    expect(Math.max(...ys)).toBe(200);
    const ordenados = [...ys].sort((a, b) => a - b);
    for (let k = 1; k < ordenados.length; k++)
      expect(ordenados[k] - ordenados[k - 1]).toBeGreaterThanOrEqual(13);
  });

  it("deixa em paz quem já está separado", () => {
    expect(declutter([10, 60, 120], 13, 0, 200)).toEqual([10, 60, 120]);
  });
});

describe("monthTicks", () => {
  const semanas = (inicio: string, n: number) => {
    const d0 = new Date(`${inicio}T12:00:00Z`).getTime();
    return Array.from({ length: n }, (_, k) =>
      new Date(d0 + k * 7 * 86_400_000).toISOString().slice(0, 10),
    );
  };

  it("marca a primeira semana de cada mês novo", () => {
    const w = semanas("2026-08-23", 12); // 23/08 … 08/11
    expect(monthTicks(w, 10)).toEqual([
      { i: 2, label: "set" },
      { i: 6, label: "out" },
      { i: 10, label: "nov" },
    ]);
  });

  it("põe o ano na virada", () => {
    const labels = monthTicks(semanas("2026-11-01", 16), 10).map((t) => t.label);
    expect(labels).toEqual(["dez", "jan/27", "fev"]);
  });

  it("série de mais de um ano: ano em todo rótulo", () => {
    const ticks = monthTicks(semanas("2026-01-04", 70), 6);
    expect(ticks.length).toBeLessThanOrEqual(6);
    for (const t of ticks) expect(t.label).toMatch(/^[a-z]{3}\/\d{2}$/);
  });

  it("desbasta sem perder o ano que mudou", () => {
    const ticks = monthTicks(semanas("2026-06-07", 40), 3);
    expect(ticks.length).toBeLessThanOrEqual(3);
    expect(ticks.some((t) => t.label.endsWith("/27"))).toBe(true);
  });
});

describe("nearestIndex", () => {
  it("arredonda para o ponto mais próximo e prende nas bordas", () => {
    expect(nearestIndex(0, 5, 10, 110)).toBe(0);
    expect(nearestIndex(500, 5, 10, 110)).toBe(4);
    expect(nearestIndex(60, 5, 10, 110)).toBe(2);
    expect(nearestIndex(48, 5, 10, 110)).toBe(2);
    expect(nearestIndex(30, 1, 10, 110)).toBe(0);
  });
});

describe("bandIndex", () => {
  it("cada ponto é uma faixa inteira, inclusive nas bordas", () => {
    expect(bandIndex(0, 7, 0, 70)).toBe(0);
    expect(bandIndex(9.9, 7, 0, 70)).toBe(0);
    expect(bandIndex(10, 7, 0, 70)).toBe(1);
    expect(bandIndex(69, 7, 0, 70)).toBe(6);
    expect(bandIndex(500, 7, 0, 70)).toBe(6);
    expect(bandIndex(-5, 7, 0, 70)).toBe(0);
  });
});
