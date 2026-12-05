import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

import { api } from "../../api/client";
import type { ContributionPace, PensionAccount, PensionHistory, PensionSummary } from "../../types";
import { projectValue } from "../../lib/projection";
import { moneyCompact } from "../../lib/format";
import { ProjectionView } from "../../components/ProjectionView";
import { PensionPage } from "./PensionPage";

const zero = { employee: 0, employer: 0, unknown: 0 };

function conta(over: Partial<PensionAccount> = {}): PensionAccount {
  return {
    id: 1,
    key: "banco-x",
    name: "Banco X · Empresa",
    institution: "Banco X",
    sponsor: "Empresa",
    plan_type: "PGBL",
    tax_regime: "progressivo",
    start_date: "2025-01-01",
    retirement_date: "2050-01-01",
    income_type: "Renda vitalícia",
    income_factor: 0.0033,
    archived: false,
    value: 12_000,
    by_origin: { employee: 6_000, employer: 6_000, unknown: 0 },
    opening: { employee: 2_000, employer: 2_000, unknown: 0 },
    contributed: { employee: 3_000, employer: 3_000, unknown: 0 },
    returns: 2_000,
    tracked_since: "2025-01-01",
    data_until: "2025-12-31",
    estimated: false,
    projected_contributions: 0,
    inferred_origin: false,
    monthly: { employee: 250, employer: 250, unknown: 0 },
    growth: {
      mode: "auto",
      used: 0,
      inferred: 0.04,
      custom: null,
      reason: "1 reajuste em 12 meses de aporte",
      reajustes: [
        {
          month: "2025-11",
          before: 460,
          after: 500,
          pct: 0.087,
          ipca_12m: 0.046,
          real: 0.039,
          rate_change: false,
        },
      ],
      months_of_data: 12,
    },
    funds: [],
    statements: [],
    ladder: null,
    ...over,
  };
}

function resumo(accounts: PensionAccount[]): PensionSummary {
  return {
    accounts,
    total: accounts.reduce((s, a) => s + a.value, 0),
    by_origin: zero,
    monthly: { employee: 250, employer: 250, unknown: 0 },
    tax_year: { year: 2025, employee: 3_000, inferred: 0 },
    quotes_refreshed_at: null,
    warnings: [],
  };
}

const historico: PensionHistory = {
  points: [
    {
      date: "2025-01-01",
      value: 4_000,
      opening: { employee: 2_000, employer: 2_000, unknown: 0 },
      contributed: zero,
      returns: 0,
      estimated: false,
      by_account: { "1": 4_000 },
    },
    {
      date: "2025-12-31",
      value: 12_000,
      opening: { employee: 2_000, employer: 2_000, unknown: 0 },
      contributed: { employee: 3_000, employer: 3_000, unknown: 0 },
      returns: 2_000,
      estimated: false,
      by_account: { "1": 9_000, "2": 3_000 },
    },
  ],
  contributions: [
    {
      month: "2025-11",
      by_origin: { employee: 250, employer: 250, unknown: 0 },
      by_account: { "1": 400, "2": 100 },
      projected: false,
      inferred: false,
    },
  ],
};

function montar(accounts: PensionAccount[]) {
  vi.spyOn(api, "pensionSummary").mockResolvedValue(resumo(accounts));
  vi.spyOn(api, "pensionHistory").mockResolvedValue(historico);
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>
        <PensionPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => vi.restoreAllMocks());

const semNbsp = (s: string) => s.replace(/\u00a0/g, " ");

describe("PensionPage", () => {
  it("separa o total em você, empresa, rendimento e o que veio antes do 1º extrato", async () => {
    montar([conta()]);
    expect(await screen.findByText("Total em previdência")).toBeInTheDocument();
    const resumoEl = screen.getByText("Total em previdência").closest(".pf-summary")!;
    const texto = semNbsp(resumoEl.textContent ?? "");
    expect(texto).toContain("R$ 12.000,00");
    // o saldo do 1º extrato tem rendimento dentro: não é "o que você pôs"
    expect(texto).toMatch(/Você\s*R\$ 3\.000,00/);
    expect(texto).toMatch(/Empresa\s*R\$ 3\.000,00/);
    expect(texto).toMatch(/Rendimento\s*R\$ 2\.000,00/);
    expect(texto).toMatch(/Antes do 1º extrato\s*R\$ 4\.000,00/);
    expect(texto).not.toMatch(/abertura/i);
  });

  it("em Todas, separa os gráficos por conta, cada uma na sua cor", async () => {
    localStorage.clear();
    montar([conta(), conta({ id: 2, key: "y", name: "Banco Y", value: 3_000 })]);
    await screen.findByText("Total em previdência");
    const evolucao = () => document.querySelector(".prev-evolution")!;
    expect(within(evolucao() as HTMLElement).queryByText("Banco Y")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Conta" }));
    const legenda = within(evolucao().querySelector(".prev-legend") as HTMLElement);
    expect(legenda.getByText(/Banco X · Empresa/)).toBeInTheDocument();
    expect(legenda.getByText(/Banco Y/)).toBeInTheDocument();
    const aportes = within(document.querySelector(".prev-contribs") as HTMLElement);
    expect(semNbsp(aportes.getByText(/Banco Y R\$/).textContent!)).toContain("R$ 100,00");
    expect(localStorage.getItem("pomar:previdencia:separar")).toBe("conta");
  });

  it("a escada aparece na conta e na projeção, com o número sem ela", async () => {
    montar([
      conta({
        ladder: {
          rate: 3,
          since: "2025-11",
          step: 1,
          cap: 8,
          now: 3,
          data_rate: 2,
          data_month: "2025-11",
          steps: [
            { month: "2026-11", rate: 4 },
            { month: "2030-11", rate: 8 },
          ],
        },
      }),
    ]);
    await screen.findByText("Total em previdência");
    expect(screen.getByText(/do salário hoje/).textContent).toMatch(/\+1 p\.p\. por ano até 8%/);
    expect(screen.getByText(/ainda saiu a 2%/)).toBeInTheDocument();
    expect(screen.getByText(/subindo na escada de 3% a 8%/)).toBeInTheDocument();
    expect(screen.getByText(/Sem a escada/)).toBeInTheDocument();
  });

  it("mostra o reajuste e a regra do crescimento usado na projeção", async () => {
    montar([conta()]);
    await screen.findByText("Total em previdência");
    expect(screen.getAllByText(/1 reajuste em 12 meses/).length).toBeGreaterThan(0);
    expect(screen.getByText(/acompanhando a inflação/)).toBeInTheDocument();
  });

  it("com várias contas, troca entre todas e uma", async () => {
    montar([conta(), conta({ id: 2, key: "y", name: "Banco Y", value: 3_000 })]);
    await screen.findByText("Total em previdência");
    await userEvent.click(screen.getByRole("button", { name: "Banco Y" }));
    expect(semNbsp(document.querySelector(".pf-total")!.textContent!)).toBe("R$ 3.000,00");
  });

  it("sem conta, oferece a importação", async () => {
    montar([]);
    expect(await screen.findByText(/Nenhuma conta ainda/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Importar extrato/ })).toBeInTheDocument();
  });

  it("a projeção para no prazo de saída e diz a renda pelo fator", async () => {
    montar([conta()]);
    await screen.findByText("Total em previdência");
    const proj = screen.getByRole("button", { name: "Saída" });
    expect(proj).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(/Renda vitalícia pelo fator do plano/)).toBeInTheDocument();
  });
});

describe("ProjectionView com a previdência", () => {
  it("soma o aporte da previdência ao ritmo e diz isso", () => {
    const ritmo = {
      months: [],
      pace: 4_000,
      pace_months: 12,
      reference: null,
      slow: false,
      warnings: [],
    } as unknown as ContributionPace;
    render(<ProjectionView total={50_000} pace={ritmo} floor={0} pensionMonthly={500} />);
    expect(screen.getByText(/Mais R\$\s500,00\/mês da previdência/)).toBeInTheDocument();
    const linha = screen.getByRole("rowheader", { name: /^30 anos/ }).closest("tr")!;
    const v = projectValue(50_000, 4_500, 0.035, 360);
    expect(semNbsp(within(linha).getAllByRole("cell")[1].textContent!)).toContain(
      semNbsp(moneyCompact(v)),
    );
  });
});
