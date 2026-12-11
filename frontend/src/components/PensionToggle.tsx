import { useSavePreferences } from "../api/queries";
import { money } from "../lib/format";
import { MutationError } from "./MutationError";

/** Liga a previdência privada no total da Carteira, no Rendimento e na Projeção.
 *
 *  Preferência do servidor, como a do legado na base: vale no celular e no computador.
 *  Nasce desligada. Não muda o Alvo nem o Plantar — dentro do plano não dá para
 *  rebalancear por aporte. */
export function PensionToggle({
  value,
  on,
  onTarget,
}: {
  value: number;
  on: boolean;
  onTarget: boolean;
}) {
  const save = useSavePreferences();
  return (
    <>
      <label className="class-chip class-chip-wide pf-pension-toggle">
        <input
          type="checkbox"
          checked={on}
          disabled={save.isPending}
          onChange={(e) => save.mutate({ pension_in_portfolio: e.target.checked })}
        />
        <span>
          <span className="class-chip-name">Incluir a previdência ({money(value)})</span>
          {/* Sempre presente, com o texto variando: some-e-aparece por sub-aba fazia o
              seletor logo abaixo descer 20px depois do toque. */}
          <span className="class-chip-meta">
            {onTarget
              ? "No total, no Rendimento e na Projeção. O Atual × alvo segue sem ela."
              : "No total, no Rendimento e na Projeção. Fora do Alvo e do Plantar."}
          </span>
        </span>
      </label>
      <MutationError error={save.error} acao="salvar a preferência" />
    </>
  );
}
