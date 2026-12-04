import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

import type { PerformanceResponse } from "../types";
import { PerformanceChart } from "./PerformanceChart";
import { enteredSeries, weeklyFromCumulative } from "../lib/chart";

type Point = NonNullable<PerformanceResponse["points"]>[number];

/** Série semanal sintética: aporte de 1.000 por semana e o mercado somando 1%. */
function serie(n: number, indices: string[] = ["CDI"]): PerformanceResponse {
  const points: Point[] = [];
  let valor = 10_000;
  let acc = 0;
  for (let i = 0; i < n; i++) {
    const fluxo = i === 0 ? 0 : 1_000;
    const r = i === 0 ? null : 0.01;
    if (i > 0) {
      valor = valor * 1.01 + fluxo;
      acc = (1 + acc) * 1.01 - 1;
    }
    const d = new Date(Date.UTC(2026, 7, 23 + 7 * i)).toISOString().slice(0, 10);
    points.push({
      week_of: `2026-W${34 + i}`,
      week_end: d,
      captured_at: `${d}T03:00:00Z`,
      late: false,
      total_value: Math.round(valor * 100) / 100,
      flow_net: fluxo,
      twr_period: r,
      twr_cumulative: i === 0 ? 0 : acc,
      rf_estimates: [],
    });
  }
  const inicio = points[0].total_value;
  const fim = points[n - 1].total_value;
  const investido = 1_000 * (n - 1);
  return {
    points,
    benchmarks: indices.map((code, k) => ({
      code,
      label: code === "COMPOSITE" ? "Sua estratégia" : code,
      source: "teste",
      values: points.map((_, i) => (1.0025 + k / 1000) ** i - 1),
    })),
    composite_weights: {},
    twr: acc,
    current_value: fim,
    start_value: inicio,
    invested: investido,
    market_gain: Math.round((fim - inicio - investido) * 100) / 100,
    dividends: 0,
    xirr_ambiguous: false,
    currency: "BRL",
    days: 7 * (n - 1),
    window: "all",
    pension_included: false,
    gaps: [],
    warnings: [],
  } as PerformanceResponse;
}

describe("enteredSeries", () => {
  it("parte do patrimônio inicial e fecha no vão do market_gain", () => {
    const d = serie(6);
    const entrou = enteredSeries(d.points!);
    expect(entrou[0]).toBe(d.start_value);
    const ultimo = entrou[entrou.length - 1];
    expect(ultimo).toBeCloseTo(d.start_value! + d.invested!, 2);
    expect(d.current_value - ultimo).toBeCloseTo(d.market_gain!, 2);
  });

  it("provento é saída: o fluxo negativo da semana desce a linha do que entrou", () => {
    const d = serie(3);
    d.points![2].flow_net = -50;
    expect(enteredSeries(d.points!)[2]).toBe(d.points![0].total_value + 1_000 - 50);
  });
});

// As séries ligadas ficam no localStorage: cada teste parte do padrão.
beforeEach(() => localStorage.clear());

describe("PerformanceChart", () => {
  it("com quatro pontos ou mais, desenha a curva e o patrimônio", () => {
    render(<PerformanceChart data={serie(6)} window="all" onWindow={() => {}} />);
    expect(screen.getByRole("heading", { name: "Sua carteira × referências" })).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Quanto foi aporte, quanto foi rendimento" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Semana a semana" })).toBeInTheDocument();
    expect(screen.getAllByRole("img")).toHaveLength(3);
  });

  it("a semana lida não sobrevive a uma janela mais curta", () => {
    const { container, rerender } = render(
      <PerformanceChart data={serie(8)} window="all" onWindow={() => {}} />,
    );
    // Arrasta até a última semana: no jsdom a caixa do SVG mede zero, então um clientX
    // grande cai no último índice.
    fireEvent.pointerDown(container.querySelector(".chart-capture")!, {
      clientX: 10_000,
      pointerType: "touch",
    });
    expect(screen.getAllByText(/Semana até/)[0]).toHaveTextContent(/Semana até \d{2}\/\d{2}/);
    // No toque a leitura fica presa: o link devolve à última semana, nos três cards.
    fireEvent.click(screen.getAllByRole("button", { name: "voltar à última semana" })[0]);
    expect(screen.queryAllByRole("button", { name: "voltar à última semana" })).toHaveLength(0);
    expect(screen.getAllByText(/Última semana, até/)).toHaveLength(3);
    fireEvent.pointerDown(container.querySelector(".chart-capture")!, {
      clientX: 10_000,
      pointerType: "touch",
    });
    // A janela curta chega já em cache: mesmo componente, série menor.
    rerender(<PerformanceChart data={serie(5)} window="3m" onWindow={() => {}} />);
    expect(screen.getByRole("heading", { name: "Semana a semana" })).toBeInTheDocument();
  });

  it("as séries ligadas sobrevivem à troca de janela e a uma visita nova", () => {
    const dados = serie(6, ["IBOV", "CDI", "COMPOSITE"]);
    const { container, rerender, unmount } = render(
      <PerformanceChart data={dados} window="all" onWindow={() => {}} />,
    );
    fireEvent.click(container.querySelector('button[data-code="CDI"]')!);
    rerender(
      <PerformanceChart
        data={serie(5, ["IBOV", "CDI", "COMPOSITE"])}
        window="3m"
        onWindow={() => {}}
      />,
    );
    expect(container.querySelector('path[data-code="CDI"]')).toBeNull();
    unmount();
    const outra = render(<PerformanceChart data={dados} window="all" onWindow={() => {}} />);
    expect(outra.container.querySelector('path[data-code="CDI"]')).toBeNull();
    expect(outra.container.querySelector('path[data-code="IBOV"]')).not.toBeNull();
  });

  it("diz quanto a carteira ficou contra a estratégia, em p.p.", () => {
    const d = serie(6, ["COMPOSITE"]);
    // estratégia sempre 1 p.p. abaixo da carteira
    d.benchmarks![0].values = d.points!.map((p) => (p.twr_cumulative ?? 0) - 0.01);
    render(<PerformanceChart data={d} window="all" onWindow={() => {}} />);
    expect(screen.getByText("Contra sua estratégia").parentElement).toHaveTextContent("+1,0 p.p.");
  });

  it("com menos de quatro pontos, nenhuma linha: só a tabela e a frase", () => {
    render(<PerformanceChart data={serie(3)} window="all" onWindow={() => {}} />);
    expect(screen.queryAllByRole("img")).toHaveLength(0);
    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(screen.getByText(/No período o patrimônio variou/)).toBeInTheDocument();
  });
});

describe("cores fixas por série", () => {
  const cor = (c: HTMLElement, code: string) =>
    c.querySelector(`path[data-code="${code}"]`)?.getAttribute("stroke");

  it("desligar o CDI ou ligar o IPCA não repinta a estratégia nem o Ibovespa", () => {
    const { container } = render(
      <PerformanceChart
        data={serie(6, ["IBOV", "CDI", "IPCA", "COMPOSITE"])}
        window="all"
        onWindow={() => {}}
      />,
    );
    const antes = { est: cor(container, "COMPOSITE"), ibov: cor(container, "IBOV") };
    expect(antes.est).toBe("var(--perf-hero)");
    expect(antes.ibov).toBe("var(--perf-1)");
    expect(cor(container, "CDI")).toBe("var(--perf-2)");

    fireEvent.click(container.querySelector('button[data-code="CDI"]')!);
    expect(cor(container, "CDI")).toBeUndefined();
    expect(cor(container, "COMPOSITE")).toBe(antes.est);
    expect(cor(container, "IBOV")).toBe(antes.ibov);

    fireEvent.click(container.querySelector('button[data-code="IPCA"]')!);
    expect(cor(container, "IPCA")).toBe("var(--perf-3)");
    expect(cor(container, "COMPOSITE")).toBe(antes.est);
    expect(cor(container, "IBOV")).toBe(antes.ibov);
  });

  it("a estratégia vem logo depois da carteira na legenda, e a carteira é pintada por cima", () => {
    const { container } = render(
      <PerformanceChart
        data={serie(6, ["IBOV", "CDI", "COMPOSITE"])}
        window="all"
        onWindow={() => {}}
      />,
    );
    const legenda = [...container.querySelectorAll(".perf-legend li")].map((li) =>
      li.textContent?.trim(),
    );
    expect(legenda.slice(0, 2)).toEqual(["Sua carteira", "Sua estratégia"]);
    const caminhos = [...container.querySelectorAll("path[data-code]")];
    expect(caminhos[caminhos.length - 1].getAttribute("data-code")).toBe("PORTFOLIO");
  });
});

describe("weeklyFromCumulative", () => {
  it("tira a semana do acumulado e não inventa valor na lacuna", () => {
    const w = weeklyFromCumulative([0, 0.01, null, 0.0302]);
    expect(w[0]).toBeNull();
    expect(w[1]).toBeCloseTo(0.01, 10);
    expect(w[2]).toBeNull();
    expect(w[3]).toBeNull();
    expect(weeklyFromCumulative([0, 0.01, 0.0201])[2]).toBeCloseTo(0.01, 10);
  });
});
