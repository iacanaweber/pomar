import { useState } from "react";
import type { PensionGrowth, PensionMonth } from "../../types";
import { niceTicks } from "../../lib/chart";
import { money, moneyCompact, monthBR, signedPct } from "../../lib/format";
import { ORIGINS, ORIGIN_COLOR, ORIGIN_LABEL, sumOrigins } from "../../lib/pension";
import { Plot } from "../../components/chart/Plot";
import { Tooltip } from "../../components/Tooltip";
import type { AccountSeries } from "./EvolutionChart";
import { Swatch } from "./StackedArea";

type Reajuste = PensionGrowth["reajustes"][number] & {
  /** Nome da conta, quando a tela soma mais de uma: o reajuste é de uma conta só. */
  account?: string | null;
};

const mesCurto = (k: string) => monthBR(k).replace(/\/\d{2}(\d{2})$/, "/$1");

/** Aportes por mês, empilhados por origem (ou por conta). O mês previsto (depois do último
 *  extrato) sai hachurado; o reajuste ganha a variação escrita em cima da barra. */
export function ContributionsChart({
  months,
  reajustes,
  byAccount,
}: {
  months: PensionMonth[];
  reajustes: Reajuste[];
  byAccount?: AccountSeries[] | null;
}) {
  const [hover, setHover] = useState<number | null>(null);
  if (months.length === 0) return null;
  const totais = months.map((m) => sumOrigins(m.by_origin));
  const yTicks = niceTicks(0, Math.max(...totais, 1), 3);
  // As pilhas: por origem, ou por conta quando a tela pede.
  const series = byAccount?.length
    ? byAccount.map((c) => ({
        key: `c${c.id}`,
        label: c.name,
        color: c.color,
        get: (m: PensionMonth) => m.by_account[String(c.id)] ?? 0,
      }))
    : ORIGINS.filter((o) => months.some((m) => (m.by_origin[o] ?? 0) > 0)).map((o) => ({
        key: o as string,
        label: ORIGIN_LABEL[o],
        color: ORIGIN_COLOR[o],
        get: (m: PensionMonth) => m.by_origin[o] ?? 0,
      }));
  const porMes = new Map<string, Reajuste[]>();
  for (const r of reajustes) porMes.set(r.month, [...(porMes.get(r.month) ?? []), r]);
  const lido = hover != null && hover < months.length ? hover : null;
  const ativo = lido ?? months.length - 1;
  const m = months[ativo];
  const doMes = porMes.get(m.month) ?? [];

  return (
    <section className="card perf prev-contribs">
      <h3>
        <Tooltip metricKey="prev_aportes">
          <span>Aportes por mês</span>
        </Tooltip>
      </h3>
      <ul className="prev-legend" aria-label="Legenda">
        {series.map((sr) => (
          <li key={sr.key}>
            <Swatch color={sr.color} /> {sr.label}
          </li>
        ))}
        {months.some((x) => x.projected) && (
          <li>
            <Swatch color="var(--muted)" hatched /> Previsto
          </li>
        )}
      </ul>
      <Plot
        n={months.length}
        size="sm"
        band
        yTicks={yTicks}
        yFormat={(v) => (v === 0 ? "" : moneyCompact(v))}
        xTicks={(w) => {
          const passo = Math.max(1, Math.ceil(months.length / Math.max(2, Math.floor(w / 58))));
          return months
            .map((x, i) => ({ i, label: mesCurto(x.month) }))
            .filter((_, i) => (months.length - 1 - i) % passo === 0);
        }}
        active={lido}
        onActive={(i) => setHover(i)}
        ariaLabel={`Aportes por mês: ${months
          .map((x, i) => `${monthBR(x.month)} ${money(totais[i])}`)
          .join(", ")}`}
      >
        {({ x, y, left, right }) => {
          const larg = Math.max(6, Math.min(26, ((right - left) / months.length) * 0.6));
          return (
            <>
              <defs>
                <pattern
                  id="prev-previsto"
                  width={5}
                  height={5}
                  patternUnits="userSpaceOnUse"
                  patternTransform="rotate(45)"
                >
                  <line x1={0} y1={0} x2={0} y2={5} className="prev-hatch-line" />
                </pattern>
              </defs>
              {months.map((mm, i) => {
                let base = 0;
                const dim = lido != null && lido !== i ? "bar-dim" : "";
                const segs = series.map((sr) => {
                  const v = sr.get(mm);
                  const y0 = y(base);
                  const y1 = y(base + v);
                  base += v;
                  return (
                    <rect
                      key={sr.key}
                      x={x(i) - larg / 2}
                      width={larg}
                      y={y1}
                      // 2px de fio entre segmentos, da cor do card
                      height={Math.max(0, y0 - y1 - (v > 0 ? 1 : 0))}
                      style={{ fill: sr.color }}
                      className={`prev-bar ${dim}`}
                    />
                  );
                });
                // Só reajuste vai escrito na barra: mudança de percentual não é
                // crescimento de salário, e o rótulo a faria parecer um.
                const reaj = (porMes.get(mm.month) ?? []).find((x) => !x.rate_change);
                return (
                  <g key={mm.month}>
                    {segs}
                    {mm.projected && (
                      <rect
                        x={x(i) - larg / 2}
                        width={larg}
                        y={y(totais[i])}
                        height={Math.max(0, y(0) - y(totais[i]))}
                        fill="url(#prev-previsto)"
                        className="prev-bar-projected"
                      />
                    )}
                    {reaj && (
                      <text
                        x={x(i)}
                        y={y(totais[i]) - 5}
                        textAnchor="middle"
                        className="chart-tick chart-tick-y prev-reajuste"
                      >
                        {signedPct(reaj.pct, 0)}
                      </text>
                    )}
                  </g>
                );
              })}
            </>
          );
        }}
      </Plot>
      <p className="perf-readout">
        <span>
          <strong>{monthBR(m.month)}</strong>
          {m.projected && " (previsto)"}:
        </span>
        <span className="perf-readout-item">
          <strong>{money(totais[ativo])}</strong>
        </span>
        {series.map((sr) => (
          <span key={sr.key} className="perf-readout-item">
            <Swatch color={sr.color} />
            {byAccount?.length ? sr.label : sr.label.toLowerCase()} {money(sr.get(m))}
          </span>
        ))}
        {m.inferred && <span className="perf-readout-item muted">origem inferida pelo saldo</span>}
        {doMes.map((r) => (
          <span key={`${r.account}-${r.month}`} className="perf-readout-item">
            {r.account && `${r.account}: `}
            {r.rate_change ? "mudança de percentual" : "reajuste"} {signedPct(r.pct)}
            {!r.rate_change && r.real != null && ` (${signedPct(r.real)} acima do IPCA)`}
          </span>
        ))}
      </p>
    </section>
  );
}
