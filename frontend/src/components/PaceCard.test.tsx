import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";

import type { ContributionPace } from "../types";
import { PaceCard } from "./PaceCard";

/** Mês de aporte de 27 a 26, com o nome do mês em que termina. */
const mes = (month: string, net: number) => {
  const [a, m] = month.split("-").map(Number);
  const pa = m === 1 ? a - 1 : a;
  const pm = m === 1 ? 12 : m - 1;
  return {
    month,
    start: `${pa}-${String(pm).padStart(2, "0")}-27`,
    end: `${month}-26`,
    net,
    dividends: 0,
    gross: net,
  };
};

/** Os meses reais de abr a out/2026. */
const reais: ContributionPace = {
  months: [
    mes("2026-04", 1_266.62),
    mes("2026-05", 9_993.85),
    mes("2026-06", 8_838.67),
    mes("2026-07", 9_026.03),
    mes("2026-08", -255.39),
    mes("2026-09", 9_778.99),
    mes("2026-10", 4_196.93),
  ],
  pace: 6_120.81,
  pace_months: 7,
  recent_median: 4_196.93,
  recent_median_months: 3,
  reference: null,
  slow: false,
  cycle_start_day: 27,
  in_progress: { month: "2026-11", start: "2026-10-27", end: "2026-11-26" },
  warnings: [],
} as ContributionPace;

const txt = (s: string | null) => (s ?? "").replace(/\u00a0/g, " ");

describe("PaceCard", () => {
  it("com menos de um ano: a média dos meses que existem, e quando ela vira anual", () => {
    render(<PaceCard ritmo={reais} />);
    expect(txt(screen.getByText(/R\$/, { selector: ".pace-valor" }).textContent)).toBe(
      "R$ 6.120,81",
    );
    expect(
      screen.getByText(/média dos 7 meses completos, abr\/2026 a out\/2026/),
    ).toHaveTextContent("vira média móvel de 12 meses em 27/03/2027");
    expect(screen.getByText(/Ritmo recente/)).toHaveTextContent("R$ 4.196,93/mês");
    expect(screen.getByText(/mediana dos últimos 3 meses/)).toBeInTheDocument();
  });

  it("a leitura parte do último mês, com as datas dele; o negativo aparece como negativo", () => {
    const { container } = render(<PaceCard ritmo={reais} />);
    expect(screen.getByText("out/2026").parentElement).toHaveTextContent(
      "out/2026 · 27/09 a 26/10:",
    );
    expect(container.querySelectorAll("rect.bar-down")).toHaveLength(1);
    expect(container.querySelectorAll("rect.bar-up")).toHaveLength(6);
  });

  it("com doze meses, a média móvel e sem promessa de virar anual", () => {
    const meses = Array.from({ length: 12 }, (_, k) =>
      mes(`${k < 2 ? 2025 : 2026}-${String(((k + 10) % 12) + 1).padStart(2, "0")}`, 1_000),
    );
    render(<PaceCard ritmo={{ ...reais, months: meses, pace: 1_000, pace_months: 12 }} />);
    expect(
      screen.getByText(/média dos últimos 12 meses, nov\/2025 a out\/2026/),
    ).not.toHaveTextContent("vira");
  });

  it("explica a janela de 27 a 26 e diz qual mês está em andamento", () => {
    render(<PaceCard ritmo={reais} />);
    const nota = screen.getByText(/Dinheiro líquido/);
    expect(nota).toHaveTextContent("Cada mês vai do dia 27 do mês anterior ao dia 26");
    expect(nota).toHaveTextContent("nov/2026 (27/10 a 26/11) ainda está em andamento");
  });

  it("sem ritmo, diz por quê em vez de mostrar zero", () => {
    render(
      <PaceCard
        ritmo={{ ...reais, months: [], pace: null, pace_months: 0, recent_median: null }}
      />,
    );
    expect(screen.getByText(/Ainda não há mês completo/)).toBeInTheDocument();
    expect(screen.queryByText(/Ritmo recente/)).toBeNull();
  });
});
