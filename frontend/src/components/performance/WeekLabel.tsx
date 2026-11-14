import { shortWeek } from "../../lib/chart";

/** O começo da leitura dos três gráficos semanais.
 *
 *  A data é o DOMINGO de fechamento, então "semana até", e não "semana de", que soava
 *  como o início dela. Sem semana lida, diz que é a última. No toque a leitura fica
 *  presa depois que o dedo sai; o link devolve à última semana. */
export function WeekLabel({ weekEnd, lida }: { weekEnd: string; lida: boolean }) {
  return (
    <span>
      {lida ? "Semana até " : "Última semana, até "}
      <strong>{shortWeek(weekEnd)}</strong>:
    </span>
  );
}

/** O link de volta vai DEPOIS dos valores: logo após os dois-pontos, ele parecia ser o
 *  que eles apresentavam. */
export function VoltarUltima({ onVoltar }: { onVoltar?: () => void }) {
  if (!onVoltar) return null;
  return (
    <button type="button" className="link-button perf-voltar" onClick={onVoltar}>
      voltar à última semana
    </button>
  );
}
