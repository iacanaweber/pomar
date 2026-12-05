// Geometria das camadas empilhadas da previdência — pura, testável sem DOM.
import { ORIGINS, ORIGIN_COLOR, ORIGIN_LABEL, type Origin } from "../../lib/pension";

export interface Layer {
  key: string;
  color: string;
  /** Hachurado: o que já estava no 1º extrato — é da origem, mas o extrato não separa o
   *  que foi aporte do que foi rendimento. Mesma cor, outra textura, para a identidade
   *  não depender só da cor. */
  hatched?: boolean;
  values: number[];
}

/** Limites de cada camada (de baixo para cima) e o topo do que entrou. */
export function stackBands(layers: Layer[], n: number) {
  const bands: (Layer & { lo: number[]; hi: number[] })[] = [];
  let base = new Array<number>(n).fill(0);
  for (const l of layers) {
    const hi = base.map((a, i) => a + l.values[i]);
    bands.push({ ...l, lo: base, hi });
    base = hi;
  }
  return { bands, top: base };
}

export const hasValue = (vs: number[]) => vs.some((v) => Math.abs(v) >= 0.005);

/** Camadas do saldo, de baixo para cima: por origem, o que veio antes do 1º extrato
 *  (hachurado) e o que entrou depois; o rendimento vai por cima, fora daqui. Camada toda
 *  zerada não entra. */
export function originLayers(
  opening: Record<Origin, number>[],
  contributed: Record<Origin, number>[],
): (Layer & { label: string })[] {
  const out: (Layer & { label: string })[] = [];
  for (const o of ORIGINS) {
    const ab = opening.map((p) => p[o]);
    const ap = contributed.map((p) => p[o]);
    if (hasValue(ab))
      out.push({
        key: `${o}-ab`,
        label: `${ORIGIN_LABEL[o]}: antes do 1º extrato`,
        color: ORIGIN_COLOR[o],
        hatched: true,
        values: ab,
      });
    if (hasValue(ap))
      out.push({ key: o, label: ORIGIN_LABEL[o], color: ORIGIN_COLOR[o], values: ap });
  }
  return out;
}
