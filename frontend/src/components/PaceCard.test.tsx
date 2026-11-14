import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";

import type { ContributionPace } from "../types";
import { PaceCard } from "./PaceCard";

/** Mês de aporte de 28 a 27, com o nome do mês em que termina. */
const mes = (month: string, net: number) => {
  const [a, m] = month.split("-").map(Number);
  const pa = m === 1 ? a - 1 : a;
  const pm = m === 1 ? 12 : m - 1;
  return {
    month,
    start: `${pa}-${String(pm).padStart(2, "0")}-28`,
    end: `${month}-27`,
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
  cycle_start_day: 28,
  in_progress: { month: "2026-11", start: "2026-10-28", end: "2026-11-27" },
  warnings: [],
} as ContributionPace;

const txt = (s: string | null) => (s ?? "").replace(/\u00a0/g, " ");

describe("PaceCard", () => {
  it("o número e o ritmo recente, sem as notas de rodapé", () => {
    render(<PaceCard ritmo={{ ...reais, slow: true, reference: 4_981.2 }} />);
    expect(txt(screen.getByText(/R\$/, { selector: ".pace-valor" }).textContent)).toBe(
      "R$ 6.120,81",
    );
    expect(screen.getByText(/Ritmo recente/)).toHaveTextContent("R$ 4.196,93/mês");
    // tiradas a pedido: a origem da média, a nota da janela e o "abaixo do habitual"
    expect(screen.queryByText(/meses completos/)).toBeNull();
    expect(screen.queryByText(/Dinheiro líquido/)).toBeNull();
    expect(screen.queryByText(/abaixo do habitual/)).toBeNull();
  });

  it("a leitura parte do último mês, com as datas dele; o negativo aparece como negativo", () => {
    const { container } = render(<PaceCard ritmo={reais} />);
    expect(screen.getByText("out/2026").parentElement).toHaveTextContent(
      "out/2026 · 28/09 a 27/10:",
    );
    expect(container.querySelectorAll("rect.bar-down")).toHaveLength(1);
    expect(container.querySelectorAll("rect.bar-up")).toHaveLength(6);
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
