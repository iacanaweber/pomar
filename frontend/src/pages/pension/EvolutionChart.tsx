import { useState } from "react";
import type { PensionHistoryPoint } from "../../types";
import { monthTicks, shortDate } from "../../lib/chart";
import { money, moneyCompact, signedMoney } from "../../lib/format";
import { ORIGINS, ORIGIN_COLOR, ORIGIN_LABEL, sumOrigins, type Origin } from "../../lib/pension";
import { hasValue, originLayers, type Layer } from "./layers";
import { Icon } from "../../components/Icon";
import { Tooltip } from "../../components/Tooltip";
import { StackedArea, Swatch } from "./StackedArea";

/** Uma conta no modo "por conta": a cor é a da conta, fixa. */
export interface AccountSeries {
  id: number;
  name: string;
  color: string;
}

/** Evolução da previdência. Por origem (padrão): o que você pôs, o que a empresa pôs e o
 *  que rendeu. Por conta: o saldo de cada plano empilhado, cada um na cor dele. */
export function EvolutionChart({
  points,
  byAccount,
}: {
  points: PensionHistoryPoint[];
  byAccount?: AccountSeries[] | null;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const [tabela, setTabela] = useState(false);
  if (points.length === 0) return null;
  // Um ponto só não desenha área: repete-o para a faixa ter largura.
  const pts = points.length === 1 ? [points[0], points[0]] : points;
  const lido = hover != null && hover < pts.length ? hover : null;
  const ativo = lido ?? pts.length - 1;
  const p = pts[ativo];

  const opening = pts.map((x) => x.opening as Record<Origin, number>);
  const contributed = pts.map((x) => x.contributed as Record<Origin, number>);
  const contas = byAccount?.length ? byAccount : null;
  const valorDa = (x: PensionHistoryPoint, id: number) => x.by_account[String(id)] ?? 0;
  const camadas: (Layer & { label: string })[] = contas
    ? contas.map((c) => ({
        key: `c${c.id}`,
        label: c.name,
        color: c.color,
        values: pts.map((x) => valorDa(x, c.id)),
      }))
    : originLayers(opening, contributed);
  const returns = pts.map((x) => (contas ? 0 : x.returns));
  const origensVisiveis = ORIGINS.filter((o) => hasValue(contributed.map((x) => x[o])));
  const temAntes = hasValue(opening.map(sumOrigins));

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
        {!contas && (
          <li>
            <Swatch color={ORIGIN_COLOR.returns} /> Rendimento
          </li>
        )}
      </ul>
      <StackedArea
        layers={camadas}
        returns={returns}
        returnsColor={ORIGIN_COLOR.returns}
        xTicks={(w) =>
          monthTicks(
            pts.map((x) => x.date),
            // a ponta da direita alinha pelo fim: com 46px por rótulo, os dois últimos encostavam
            Math.max(2, Math.floor(w / 58)),
          )
        }
        active={lido}
        onActive={setHover}
        estimated={pts.map((x) => x.estimated)}
        ariaLabel={
          contas
            ? `Previdência por conta: ${contas.map((c) => `${c.name} ${money(valorDa(p, c.id))}`).join(", ")}`
            : `Previdência: ${money(p.value)}, dos quais rendimento ${money(p.returns)}`
        }
      />
      <p className="perf-readout">
        <span>
          <strong>{shortDate(p.date)}</strong>
          {p.estimated && " (estimado)"}:
        </span>
        <span className="perf-readout-item">
          saldo <strong>{money(p.value)}</strong>
        </span>
        {contas ? (
          contas.map((c) => (
            <span key={c.id} className="perf-readout-item">
              <Swatch color={c.color} />
              {c.name} {moneyCompact(valorDa(p, c.id))}
            </span>
          ))
        ) : (
          <>
            {origensVisiveis.map((o) => (
              <span key={o} className="perf-readout-item">
                <Swatch color={ORIGIN_COLOR[o]} />
                {ORIGIN_LABEL[o].toLowerCase()} {moneyCompact(p.contributed[o])}
              </span>
            ))}
            {temAntes && (
              <span className="perf-readout-item">
                <Swatch color="var(--muted)" hatched />
                antes do 1º extrato {moneyCompact(sumOrigins(p.opening))}
              </span>
            )}
            <span className="perf-readout-item">
              <Swatch color={ORIGIN_COLOR.returns} />
              rendimento{" "}
              <strong className={p.returns >= 0 ? "perf-up" : "perf-down"}>
                {signedMoney(p.returns)}
              </strong>
            </span>
          </>
        )}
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
                {contas ? (
                  contas.map((c) => (
                    <th key={c.id} scope="col">
                      {c.name}
                    </th>
                  ))
                ) : (
                  <>
                    {origensVisiveis.map((o) => (
                      <th key={o} scope="col">
                        {ORIGIN_LABEL[o]}
                      </th>
                    ))}
                    {temAntes && <th scope="col">Antes do 1º extrato</th>}
                    <th scope="col">Rendimento</th>
                  </>
                )}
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
                  {contas ? (
                    contas.map((c) => <td key={c.id}>{money(valorDa(x, c.id))}</td>)
                  ) : (
                    <>
                      {origensVisiveis.map((o) => (
                        <td key={o}>{money(x.contributed[o])}</td>
                      ))}
                      {temAntes && <td>{money(sumOrigins(x.opening))}</td>}
                      <td>{signedMoney(x.returns)}</td>
                    </>
                  )}
                  <td>{money(x.value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="muted perf-note">
        {!contas &&
          temAntes &&
          "Hachurado: o que já estava no 1º extrato — aportes e rendimento de antes dele, que o extrato não separa. "}
        {points.some((x) => x.estimated) && "Anel vazado: cota projetada ou aporte previsto."}
      </p>
    </section>
  );
}
