import { useState } from "react";
import type { PensionHistoryPoint } from "../../types";
import { monthTicks, shortDate } from "../../lib/chart";
import { money, moneyCompact, signedMoney } from "../../lib/format";
import { ORIGINS, ORIGIN_COLOR, ORIGIN_LABEL, type Origin } from "../../lib/pension";
import { hasValue, originLayers } from "./layers";
import { Icon } from "../../components/Icon";
import { Tooltip } from "../../components/Tooltip";
import { StackedArea, Swatch } from "./StackedArea";

/** Evolução da previdência: o que você pôs, o que a empresa pôs e o que rendeu. */
export function EvolutionChart({ points }: { points: PensionHistoryPoint[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const [tabela, setTabela] = useState(false);
  if (points.length === 0) return null;
  // Um ponto só não desenha área: repete-o para a faixa ter largura.
  const pts = points.length === 1 ? [points[0], points[0]] : points;
  const opening = pts.map((p) => p.opening as Record<Origin, number>);
  const contributed = pts.map((p) => p.contributed as Record<Origin, number>);
  const camadas = originLayers(opening, contributed);
  const returns = pts.map((p) => p.returns);
  const lido = hover != null && hover < pts.length ? hover : null;
  const ativo = lido ?? pts.length - 1;
  const p = pts[ativo];
  const origensVisiveis = ORIGINS.filter(
    (o) => hasValue(opening.map((x) => x[o])) || hasValue(contributed.map((x) => x[o])),
  );

  return (
    <section className="card perf prev-evolution">
      <h3>
        <Tooltip metricKey="prev_evolucao">
          <span>Evolução</span>
        </Tooltip>
      </h3>
      <ul className="prev-legend" aria-label="Legenda">
        {camadas.map((c) => (
          <li key={c.key}>
            <Swatch color={c.color} hatched={c.hatched} /> {c.label}
          </li>
        ))}
        <li>
          <Swatch color={ORIGIN_COLOR.returns} /> Rendimento
        </li>
      </ul>
      <StackedArea
        layers={camadas}
        returns={returns}
        returnsColor={ORIGIN_COLOR.returns}
        xTicks={(w) =>
          monthTicks(
            pts.map((x) => x.date),
            Math.max(2, Math.floor(w / 46)),
          )
        }
        active={lido}
        onActive={setHover}
        estimated={pts.map((x) => x.estimated)}
        ariaLabel={`Previdência: ${money(p.value)}, dos quais rendimento ${money(p.returns)}`}
      />
      <p className="perf-readout">
        <span>
          <strong>{shortDate(p.date)}</strong>
          {p.estimated && " (estimado)"}:
        </span>
        <span className="perf-readout-item">
          saldo <strong>{money(p.value)}</strong>
        </span>
        {origensVisiveis.map((o) => (
          <span key={o} className="perf-readout-item">
            <Swatch color={ORIGIN_COLOR[o]} />
            {ORIGIN_LABEL[o].toLowerCase()} {moneyCompact(p.opening[o] + p.contributed[o])}
          </span>
        ))}
        <span className="perf-readout-item">
          <Swatch color={ORIGIN_COLOR.returns} />
          rendimento{" "}
          <strong className={p.returns >= 0 ? "perf-up" : "perf-down"}>
            {signedMoney(p.returns)}
          </strong>
        </span>
      </p>
      <button
        type="button"
        className="link-button"
        aria-expanded={tabela}
        onClick={() => setTabela((v) => !v)}
      >
        <Icon name="chevron" size={16} /> {tabela ? "Ocultar os números" : "Ver os números"}
      </button>
      {tabela && (
        <div className="perf-table-wrap">
          <table className="perf-table">
            <thead>
              <tr>
                <th scope="col">Data</th>
                {origensVisiveis.map((o) => (
                  <th key={o} scope="col">
                    {ORIGIN_LABEL[o]}
                  </th>
                ))}
                <th scope="col">Rendimento</th>
                <th scope="col">Saldo</th>
              </tr>
            </thead>
            <tbody>
              {points.map((x) => (
                <tr key={x.date}>
                  <th scope="row">
                    {shortDate(x.date)}
                    {x.estimated ? "*" : ""}
                  </th>
                  {origensVisiveis.map((o) => (
                    <td key={o}>{money(x.opening[o] + x.contributed[o])}</td>
                  ))}
                  <td>{signedMoney(x.returns)}</td>
                  <td>{money(x.value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="muted perf-note">
        Hachurado: o saldo que já existia no primeiro extrato, sem separação entre aporte e
        rendimento.
        {points.some((x) => x.estimated) && " Anel vazado: cota projetada ou aporte previsto."}
      </p>
    </section>
  );
}
