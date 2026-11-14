import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

import type { Preferences } from "../types";
import { PlanControls } from "./PlanControls";

const prefs = {
  min_ticket: 100,
  reserve_floor_share: 0.15,
  aporte_default: null,
  targets: {},
  class_targets: {},
} as unknown as Preferences;

function montar(onFloorShareChange = vi.fn(), floorEffect?: (share: number) => string | null) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <PlanControls
          preferences={prefs}
          preferencesPending={false}
          loading={false}
          onSubmit={() => {}}
          onFloorShareChange={onFloorShareChange}
          floorEffect={floorEffect}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return onFloorShareChange;
}

describe("PlanControls: o teto do piso", () => {
  it("avisa o valor salvo ao chegar e cada movimento do slider, ao vivo", () => {
    const cb = montar();
    expect(cb).toHaveBeenLastCalledWith(0.15);
    fireEvent.click(screen.getByRole("button", { name: /Ajustes avançados/ }));
    fireEvent.change(screen.getByRole("slider"), { target: { value: "20" } });
    expect(cb).toHaveBeenLastCalledWith(0.2);
  });

  it("diz que o ajuste vale só para este plano enquanto não for salvo", () => {
    montar();
    fireEvent.click(screen.getByRole("button", { name: /Ajustes avançados/ }));
    expect(screen.queryByText(/Vale só para este plano/)).toBeNull();
    fireEvent.change(screen.getByRole("slider"), { target: { value: "20" } });
    expect(screen.getByText(/Vale só para este plano/)).toHaveTextContent("padrão salvo (15%)");
  });

  it("o efeito do teto aparece logo abaixo do slider e acompanha o valor", () => {
    montar(vi.fn(), (share) => `teto ${Math.round(share * 100)}%`);
    fireEvent.click(screen.getByRole("button", { name: /Ajustes avançados/ }));
    expect(screen.getByText("teto 15%")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("slider"), { target: { value: "30" } });
    expect(screen.getByText("teto 30%")).toBeInTheDocument();
  });
});
