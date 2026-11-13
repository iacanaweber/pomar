import { useState } from "react";
import { MutationError } from "../../components/MutationError";
import { usePreferences, useSavePreferences } from "../../api/queries";
import type { FloorStatus } from "../../types";
import { brToISO, isoToBR, money, monthBR, num, parseBRL, todayBR } from "../../lib/format";
import { Tooltip } from "../../components/Tooltip";

/** Piso da reserva: o mínimo que fica em renda fixa de RESGATE IMEDIATO.
 *
 *  Não é uma reserva separada da carteira — é um piso dentro da própria classe de renda
 *  fixa, então o mesmo dinheiro nunca aparece duas vezes no patrimônio. Aplicação travada
 *  soma no peso da classe e não conta aqui: o piso mede o que está disponível hoje.
 */
export function ReserveFloorCard({ floor }: { floor: FloorStatus | null | undefined }) {
  const prefs = usePreferences();
  const savePrefs = useSavePreferences();
  const [editing, setEditing] = useState(false);
  const [mode, setMode] = useState<"fixed" | "months">("fixed");
  const [amount, setAmount] = useState("");
  const [cost, setCost] = useState("");
  const [months, setMonths] = useState("");
  const [index, setIndex] = useState<"none" | "ipca">("none");
  const [date, setDate] = useState(todayBR());

  const dateInvalid = date.trim() !== "" && brToISO(date) === null;
  const costValue = parseBRL(cost);
  const monthsValue = parseBRL(months);
  const monthsOk = costValue > 0 && monthsValue > 0 && monthsValue <= 120;

  const decimal = (v: number | null | undefined) => (v ? String(v).replace(".", ",") : "");

  const open = () => {
    const saved = prefs.data;
    setMode(saved?.reserve_floor_mode ?? "fixed");
    setAmount(decimal(saved?.reserve_floor_amount));
    setCost(decimal(saved?.reserve_monthly_cost));
    setMonths(decimal(saved?.reserve_months));
    setIndex(saved?.reserve_floor_index ?? "none");
    setDate(saved?.reserve_floor_date ? isoToBR(saved.reserve_floor_date) : todayBR());
    setEditing(true);
  };

  const save = () => {
    if (dateInvalid) return;
    const correcao = {
      reserve_floor_index: index,
      reserve_floor_date: index === "ipca" ? brToISO(date) : null,
    };
    if (mode === "months") {
      if (!monthsOk) return;
      savePrefs.mutate(
        {
          reserve_floor_mode: "months",
          reserve_monthly_cost: costValue,
          reserve_months: monthsValue,
          ...correcao,
        },
        { onSuccess: () => setEditing(false) },
      );
      return;
    }
    const value = parseBRL(amount);
    if (!(value >= 0)) return;
    savePrefs.mutate(
      { reserve_floor_mode: "fixed", reserve_floor_amount: value, ...correcao },
      { onSuccess: () => setEditing(false) },
    );
  };

  if (editing) {
    return (
      <form
        className="controls reserve-goal"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        {/* Valor fixo ou meses de custo de vida. O segundo diz de onde o número vem, que
            é como uma reserva de emergência costuma ser dimensionada. */}
        <div className="seg" role="group" aria-label="Como definir o piso">
          <button
            type="button"
            aria-pressed={mode === "fixed"}
            className={`seg-btn ${mode === "fixed" ? "seg-on" : ""}`}
            onClick={() => setMode("fixed")}
          >
            Valor fixo
          </button>
          <button
            type="button"
            aria-pressed={mode === "months"}
            className={`seg-btn ${mode === "months" ? "seg-on" : ""}`}
            onClick={() => setMode("months")}
          >
            Meses de custo de vida
          </button>
        </div>
        {mode === "fixed" ? (
          <label className="field">
            <span>Piso da reserva (R$)</span>
            <div className="money">
              <span>R$</span>
              <input
                inputMode="decimal"
                placeholder="ex.: 30.000,00"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                autoFocus
              />
            </div>
          </label>
        ) : (
          <>
            {/* Um campo por linha: lado a lado, no celular o valor em R$ não cabia. */}
            <label className="field">
              <span>Custo de vida mensal (R$)</span>
              <div className="money">
                <span>R$</span>
                <input
                  inputMode="decimal"
                  placeholder="ex.: 5.000,00"
                  value={cost}
                  onChange={(e) => {
                    setCost(e.target.value);
                    // Custo novo é custo de HOJE: a correção pelo IPCA parte daqui.
                    if (index === "ipca") setDate(todayBR());
                  }}
                  autoFocus
                />
              </div>
            </label>
            <label className="field">
              <span>Meses de custo que o piso cobre</span>
              <input
                inputMode="decimal"
                placeholder="ex.: 6"
                value={months}
                onChange={(e) => setMonths(e.target.value)}
              />
            </label>
            <p className="muted fine-print flush">
              {monthsOk
                ? `Piso: ${money(Math.round(costValue * monthsValue * 100) / 100)} (${num(
                    monthsValue,
                    Number.isInteger(monthsValue) ? 0 : 1,
                  )} × ${money(costValue)}).`
                : "Informe o custo mensal e o número de meses (até 120)."}
            </p>
          </>
        )}
        <div className="adv-row">
          <label className="field">
            <span>Correção</span>
            <select value={index} onChange={(e) => setIndex(e.target.value as "none" | "ipca")}>
              <option value="none">Nenhuma (valor nominal)</option>
              <option value="ipca">IPCA a partir da data-base</option>
            </select>
          </label>
          {index === "ipca" && (
            <label className="field">
              <span>Data-base</span>
              <input
                inputMode="numeric"
                placeholder="dd/mm/aaaa"
                maxLength={10}
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
              {dateInvalid && <span className="field-error">Use o formato dd/mm/aaaa.</span>}
            </label>
          )}
        </div>
        <div className="reserve-actions">
          <button
            className="primary"
            type="submit"
            disabled={savePrefs.isPending || dateInvalid || (mode === "months" && !monthsOk)}
          >
            {savePrefs.isPending ? "Salvando" : "Salvar piso"}
          </button>
          <MutationError error={savePrefs.error} acao="salvar o piso da reserva" />
          <button className="link-button" type="button" onClick={() => setEditing(false)}>
            Cancelar
          </button>
        </div>
      </form>
    );
  }

  if (!floor || floor.floor_nominal <= 0) {
    return (
      <div className="alloc reserve-goal">
        <p className="muted flush">
          Sem piso definido. Nenhum aporte é desviado para a renda fixa.
        </p>
        <button className="link-button" onClick={open}>
          Definir piso da reserva
        </button>
      </div>
    );
  }

  const filled = Math.round(floor.pct_filled * 100);
  const corrigido = floor.index === "ipca" && floor.index_available;

  return (
    <div className={`alloc reserve-goal ${floor.deficit > 0 ? "" : "goal-met"}`}>
      <div className="goal-head">
        <h3 className="flush">
          <Tooltip metricKey="reserve_floor">
            <span>Piso da reserva</span>
          </Tooltip>
        </h3>
        <button className="link-button" onClick={open}>
          editar
        </button>
      </div>
      <div
        className="goal-bar"
        role="progressbar"
        aria-valuenow={filled}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={`Reserva líquida: ${filled}% do piso`}
      >
        <div className="alloc-track alloc-track-lg">
          {/* A cor sai do CSS (.goal-met), não de um style inline. */}
          <div className="alloc-cur" style={{ width: `${Math.min(100, filled)}%` }} />
        </div>
        <span className="goal-bar-label">{filled}% do piso</span>
      </div>
      <p className="goal-status flush-bottom">
        Piso <strong>{money(floor.floor_corrected)}</strong> · reserva líquida{" "}
        <strong>{money(floor.liquid_reserve)}</strong>
        {floor.deficit > 0 ? (
          <>
            {" "}
            · faltam <strong>{money(floor.deficit)}</strong>
          </>
        ) : (
          <> · cumprido</>
        )}
      </p>
      {floor.floor_mode === "months" && floor.monthly_cost != null && floor.months != null && (
        <p className="muted fine-print flush">
          {num(floor.months, Number.isInteger(floor.months) ? 0 : 1)} meses de custo de vida, a{" "}
          {money(floor.monthly_cost)} por mês.
        </p>
      )}
      {corrigido && (
        <p className="muted fine-print flush">
          {floor.index_through
            ? `Nominal ${money(floor.floor_nominal)}, corrigido pelo IPCA de ${
                floor.floor_date ? isoToBR(floor.floor_date) : "—"
              } até ${monthBR(floor.index_through)}.`
            : `Nominal ${money(floor.floor_nominal)}. Nenhum IPCA fechado desde a data-base: ainda sem correção.`}
        </p>
      )}
      {corrigido && floor.index_stale && (
        <p className="muted fine-print flush">
          {floor.index_through
            ? `Banco Central fora do ar agora: piso corrigido com o IPCA salvo, até ${monthBR(
                floor.index_through,
              )}.`
            : "Banco Central fora do ar agora; nenhum IPCA salvo depois da data-base."}
        </p>
      )}
      {floor.index === "ipca" && !floor.index_available && (
        <p className="muted fine-print flush">IPCA indisponível. Exibindo o piso nominal.</p>
      )}
      <p className="muted fine-print flush">Só resgate imediato, e só o que conta na carteira.</p>
    </div>
  );
}
