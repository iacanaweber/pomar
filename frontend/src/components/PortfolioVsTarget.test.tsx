import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import { buildComparison } from "../lib/comparison";
import { PortfolioVsTarget } from "./PortfolioVsTarget";

describe("PortfolioVsTarget", () => {
  it("o desvio tem o sinal da tabela do Hoje vs Alvo: negativo é o que falta", () => {
    // ETF 40% hoje contra 60% de alvo; FII 60% contra 40%
    const c = buildComparison(
      [
        { ticker: "EEE11", asset_class: "ETF", value: 400 },
        { ticker: "FFF11", asset_class: "FII", value: 600 },
      ],
      1000,
      { ETF: 0.6, FII: 0.4, STOCK: 0, BDR: 0 },
      { ETF: { EEE11: 1.0 }, FII: { FFF11: 1.0 } },
    );
    render(
      <MemoryRouter>
        <PortfolioVsTarget comparison={c} />
      </MemoryRouter>,
    );
    expect(screen.getAllByText("−20,00 p.p.").length).toBeGreaterThan(0);
    expect(screen.getAllByText("+20,00 p.p.").length).toBeGreaterThan(0);
  });
});
