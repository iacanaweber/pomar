import { useHealth } from "../api/queries";

/** dd/mm de uma data ISO. */
const diaMes = (iso: string) => {
  const [, m, d] = iso.split("-");
  return `${d}/${m}`;
};

/** Aviso de saúde das fontes: avisa quando Ghostfolio/brapi não respondem, com orientação
 *  acionável, e quando a captura semanal do rendimento passou do prazo sem acontecer. */
export function HealthBanner() {
  const { data } = useHealth();
  const atrasada = data?.weekly?.capture_overdue ? data.weekly : null;
  if (!data || (data.ghostfolio && data.brapi && !atrasada)) return null;
  return (
    <div className="banner banner-warn">
      {!data.ghostfolio && (
        <div>
          <strong>Ghostfolio desconectado.</strong> Confira <code>GHOSTFOLIO_URL</code> e o token. O
          plano segue com carteira vazia, mirando as metas.
        </div>
      )}
      {!data.brapi && (
        <div>
          <strong>brapi indisponível.</strong> Confira <code>BRAPI_TOKEN</code>.
        </div>
      )}
      {atrasada && (
        <div>
          <strong>Captura semanal atrasada.</strong>{" "}
          {atrasada.last_week_end
            ? `A última semana gravada fecha em ${diaMes(atrasada.last_week_end)}; a de ${diaMes(
                atrasada.expected_week_end,
              )} ainda não entrou.`
            : `A semana de ${diaMes(atrasada.expected_week_end)} ainda não entrou.`}{" "}
          O app tenta de novo a cada 6 horas e não grava enquanto o Ghostfolio não responde.
        </div>
      )}
    </div>
  );
}
