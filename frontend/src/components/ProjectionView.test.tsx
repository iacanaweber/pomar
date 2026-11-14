import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import type { ContributionPace } from "../types";
import { moneyCompact } from "../lib/format";
import { projectValue, sustainableIncome } from "../lib/projection";
import { ProjectionView } from "./ProjectionView";

const pace = (p: Partial<ContributionPace>): ContributionPace =>
  ({
    months: [],
    pace: null,
    pace_months: 3,
    reference: null,
    slow: false,
    warnings: [],
    ...p,
  }) as ContributionPace;

/** O jest-dom normaliza espaços do texto lido, inclusive o não-quebrável do `money`. */
const txt = (v: number) => moneyCompact(v).replace(/\u00a0/g, " ");

const linha = (nome: string) =>
  screen.getByRole("rowheader", { name: new RegExp(`^${nome}`) }).closest("tr")!;

describe("ProjectionView", () => {
  it("uma linha por horizonte, com a renda sem a reserva", () => {
    render(<ProjectionView total={46_000} pace={pace({ pace: 4_000 })} floor={30_000} />);
    for (const h of ["1 ano", "5 anos", "10 anos", "20 anos", "30 anos"]) linha(h);
    const v30 = projectValue(46_000, 4_000, 0.035, 360);
    const celulas = within(linha("30 anos")).getAllByRole("cell");
    expect(celulas[1]).toHaveTextContent(txt(v30));
    expect(celulas[2]).toHaveTextContent(txt(sustainableIncome(v30, 30_000)));
  });

  it("trocar o cenário muda o patrimônio projetado", async () => {
    render(<ProjectionView total={46_000} pace={pace({ pace: 4_000 })} floor={0} />);
    const antes = within(linha("30 anos")).getAllByRole("cell")[1].textContent;
    await userEvent.click(screen.getByRole("button", { name: "5%" }));
    const depois = within(linha("30 anos")).getAllByRole("cell")[1];
    expect(depois.textContent).not.toBe(antes);
    expect(depois).toHaveTextContent(txt(projectValue(46_000, 4_000, 0.05, 360)));
  });

  it("o aporte digitado vale até voltar ao ritmo", async () => {
    render(<ProjectionView total={10_000} pace={pace({ pace: 1_000 })} floor={0} />);
    const campo = screen.getByRole("textbox");
    await userEvent.clear(campo);
    await userEvent.type(campo, "2000");
    expect(within(linha("10 anos")).getAllByRole("cell")[0]).toHaveTextContent(
      txt(10_000 + 2_000 * 120),
    );
    await userEvent.click(screen.getByRole("button", { name: "Voltar à média" }));
    expect(within(linha("10 anos")).getAllByRole("cell")[0]).toHaveTextContent(
      txt(10_000 + 1_000 * 120),
    );
  });

  it("o prazo encurta o gráfico e a tabela: em 5 anos, quatro linhas até 5 anos", async () => {
    render(<ProjectionView total={46_000} pace={pace({ pace: 4_000 })} floor={0} />);
    await userEvent.click(
      within(screen.getByRole("group", { name: "Prazo, em anos" })).getByRole("button", {
        name: "5",
      }),
    );
    const linhas = screen.getAllByRole("rowheader").map((th) => th.textContent ?? "");
    expect(linhas).toHaveLength(4);
    expect(linhas.map((l) => l.split(/[a-z]{3}\//)[0])).toEqual([
      "1 ano",
      "2 anos",
      "3 anos",
      "5 anos",
    ]);
    expect(within(linha("5 anos")).getAllByRole("cell")[1]).toHaveTextContent(
      txt(projectValue(46_000, 4_000, 0.035, 60)),
    );
    expect(screen.getByText(/a mais por mês soma/)).toHaveTextContent("em 5 anos");
  });

  it("em 1 ano, as linhas são de 3, 6 e 12 meses", async () => {
    render(<ProjectionView total={46_000} pace={pace({ pace: 4_000 })} floor={0} />);
    await userEvent.click(
      within(screen.getByRole("group", { name: "Prazo, em anos" })).getByRole("button", {
        name: "1",
      }),
    );
    expect(within(linha("6 meses")).getAllByRole("cell")[0]).toHaveTextContent(
      txt(46_000 + 4_000 * 6),
    );
    linha("3 meses");
    linha("1 ano");
  });

  it("o ritmo recente fica a um toque e preenche o campo", async () => {
    render(
      <ProjectionView
        total={46_000}
        pace={pace({ pace: 6_120.81, pace_months: 7, recent_median: 4_196.93 })}
        floor={0}
      />,
    );
    expect(screen.getByText(/Seu ritmo: média de/)).toHaveTextContent("(7 meses)");
    await userEvent.click(screen.getByRole("button", { name: /Usar o ritmo recente/ }));
    expect(screen.getByRole("textbox")).toHaveValue("4.196,93");
    expect(within(linha("10 anos")).getAllByRole("cell")[0]).toHaveTextContent(
      txt(46_000 + 4_196.93 * 120),
    );
    expect(screen.queryByRole("button", { name: /Usar o ritmo recente/ })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Voltar à média" }));
    expect(screen.getByRole("textbox")).toHaveValue("6.120,81");
  });

  it("sem ritmo, parte do aporte habitual e diz isso", () => {
    render(
      <ProjectionView total={10_000} pace={pace({ pace: null, reference: 3_000 })} floor={0} />,
    );
    expect(screen.getByText(/partindo do aporte habitual/)).toBeInTheDocument();
  });

  it("sem patrimônio nem aporte, não desenha nada", () => {
    render(<ProjectionView total={0} pace={pace({})} floor={0} />);
    expect(screen.getByText("Sem patrimônio nem aporte para projetar.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
  });
});
