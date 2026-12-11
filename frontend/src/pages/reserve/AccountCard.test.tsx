import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { api } from "../../api/client";
import type { AccountSummary } from "../../types";
import { AccountCard } from "./AccountCard";

function conta(over: Partial<AccountSummary> = {}): AccountSummary {
  return {
    id: 1,
    name: "Caixinha",
    archived: false,
    counts_in_portfolio: true,
    purpose: "investment",
    liquidity: "immediate",
    in_portfolio: true,
    current_balance: 10_100,
    history_yield_annual: 0.14,
    history_yield_gain: 300,
    history_yield_from: "2026-06-01",
    history_yield_to: "2026-12-10",
    history_yield_business_days: 133,
    month_yield_gain: 80,
    month_yield_from: "2026-11-07",
    year_yield_gain: null,
    year_yield_from: null,
    ...over,
  };
}

function montar(account: AccountSummary) {
  vi.spyOn(api, "labels").mockResolvedValue([]);
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <AccountCard account={account} />
    </QueryClientProvider>,
  );
}

// `money` separa o R$ com espaço não separável.
const texto = (el: HTMLElement) => el.textContent?.replace(/\u00a0/g, " ");

afterEach(() => vi.restoreAllMocks());

describe("AccountCard — último mês e último ano", () => {
  it("mostra o ganho do último mês com a janela entre saldos lançados", () => {
    montar(conta());
    const bloco = screen.getByText("Último mês").parentElement!;
    expect(texto(bloco)).toContain("R$ 80,00");
    expect(texto(bloco)).toContain("07/11/2026 → 10/12/2026");
  });

  it("sem histórico que cubra o período, o bloco não aparece", () => {
    montar(conta());
    expect(screen.queryByText("Último ano")).toBeNull();
  });

  it("com um ano de histórico, os dois aparecem", () => {
    montar(conta({ year_yield_gain: 1_234.5, year_yield_from: "2025-12-08" }));
    const bloco = screen.getByText("Último ano").parentElement!;
    expect(texto(bloco)).toContain("R$ 1.234,50");
    expect(texto(bloco)).toContain("08/12/2025 → 10/12/2026");
    expect(screen.getByText("Último mês")).toBeTruthy();
  });
});
