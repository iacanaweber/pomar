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
    last_yield_gain: 7.01,
    last_yield_from: "2026-12-05",
    last_yield_to: "2026-12-10",
    month_yield_gain: 80,
    month_yield_estimated: false,
    year_yield_gain: null,
    year_yield_estimated: false,
    last_balance_stale: false,
    ...over,
  };
}

function montar(account: AccountSummary) {
  vi.spyOn(api, "labels").mockResolvedValue([]);
  return render(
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

// Os rótulos da fileira de métricas, na ordem em que aparecem.
const rotulos = (container: HTMLElement) =>
  [...container.querySelectorAll(".reserve-metric > span:first-child")].map((el) => el.textContent);

const valor = (rotulo: string) => screen.getByText(rotulo).parentElement!.querySelector("strong")!;

describe("AccountCard — rendimentos recentes", () => {
  it("ano, mês e últimos N dias no mesmo formato, do mais longo ao mais curto, sem datas", () => {
    const { container } = montar(conta({ year_yield_gain: 1_234.5 }));
    expect(rotulos(container)).toEqual([
      "Rendimento",
      "vs. CDI",
      "Ganho acumulado",
      "Último ano",
      "Último mês",
      "Últimos 5 dias",
    ]);
    const fileira = container.querySelector<HTMLElement>(".reserve-metrics")!;
    expect(texto(fileira)).not.toMatch(/\d{2}\/\d{2}\/\d{4}/);
    expect(texto(valor("Último ano"))).toBe("R$ 1.234,50");
    expect(texto(valor("Últimos 5 dias"))).toBe("R$ 7,01");
  });

  it("sem histórico que cubra o período, o bloco não aparece", () => {
    montar(conta());
    expect(screen.queryByText("Último ano")).toBeNull();
    expect(screen.queryByText(/Última janela/)).toBeNull();
  });

  it('janela de um dia vira "Último dia"', () => {
    montar(conta({ last_yield_from: "2026-12-09" }));
    expect(screen.getByText("Último dia")).toBeTruthy();
  });

  it('o número estimado só muda de estilo; o leitor de tela ouve "estimado"', () => {
    montar(conta({ month_yield_estimated: true }));
    const mes = valor("Último mês");
    expect(mes.className).toBe("reserve-metric-estimated");
    expect(texto(mes)).toBe("R$ 80,00 (estimado)");
    expect(mes.querySelector(".sr-only")).not.toBeNull();
    expect(valor("Últimos 5 dias").className).toBe("");
  });

  it("valor negativo explica o IR; positivo, não", () => {
    montar(conta({ last_yield_gain: -40 }));
    const bloco = screen.getByText("Últimos 5 dias").parentElement!;
    expect(texto(bloco)).toContain("o IR retido num resgate cai aqui");
    expect(texto(screen.getByText("Último mês").parentElement!)).not.toContain("IR");
  });

  it("com o último saldo velho, os últimos N dias somem", () => {
    montar(conta({ last_balance_stale: true, month_yield_estimated: true }));
    expect(screen.queryByText(/Últimos \d+ dias/)).toBeNull();
    expect(screen.getByText("Último mês")).toBeTruthy();
  });

  it("janela que é o histórico inteiro não repete o ganho acumulado", () => {
    montar(conta({ last_yield_from: "2026-06-01" }));
    expect(screen.queryByText(/Últimos \d+ dias/)).toBeNull();
  });
});
