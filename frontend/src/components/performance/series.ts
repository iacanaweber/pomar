// Identidade FIXA de cada série da curva de rendimento: cor, traço e nome curto.
//
// A cor segue a série, nunca a posição dela entre as ligadas. Antes era `SLOT_COLORS[i]`
// depois do filtro, e desligar o CDI pintava a estratégia de azul.
//
// Nove séries não cabem em matizes distintos (validate_palette.js, skill dataviz):
// azul × violeta, laranja × amarelo e magenta × verde-azulado não se separam para
// daltônicos, e o verde-azulado encosta no verde da carteira no escuro. Por isso:
//   * quem divide matiz é de grupo diferente (IRF-M/IFIX, IMA-B/Dólar) e tem traço
//     oposto;
//   * nos pares que falham, os traços nunca coincidem;
//   * o nome escrito na ponta da linha fecha a identificação sem depender de cor.

export interface SeriesStyle {
  color: string;
  /** "0" = sólido. Tracejado em ponta reta; pontilhado ("0 …") em ponta redonda. */
  dash: string;
  /** Nome na ponta da linha, onde não cabe o rótulo inteiro. */
  short: string;
}

const ESTILOS: Record<string, SeriesStyle> = {
  PORTFOLIO: { color: "var(--perf-hero)", dash: "0", short: "Carteira" },
  // O plano ao lado da execução: o mesmo verde, tracejado.
  COMPOSITE: { color: "var(--perf-hero)", dash: "8 4", short: "Estratégia" },
  CDI: { color: "var(--perf-2)", dash: "0", short: "CDI" },
  IBOV: { color: "var(--perf-1)", dash: "0", short: "Ibov" },
  SP500BRL: { color: "var(--perf-6)", dash: "0", short: "S&P 500" },
  IPCA: { color: "var(--perf-3)", dash: "0 5", short: "IPCA" },
  IMAB: { color: "var(--perf-4)", dash: "10 3 2 3", short: "IMA-B" },
  IRFM: { color: "var(--perf-5)", dash: "7 4", short: "IRF-M" },
  IFIX: { color: "var(--perf-5)", dash: "0 5", short: "IFIX" },
  USDBRL: { color: "var(--perf-4)", dash: "0 5", short: "Dólar" },
};

/** Ordem de legenda, leitura, tabela e rótulos: a estratégia logo depois da carteira. */
export const SERIES_ORDER = [
  "PORTFOLIO",
  "COMPOSITE",
  "CDI",
  "IBOV",
  "IPCA",
  "SP500BRL",
  "IFIX",
  "IMAB",
  "IRFM",
  "USDBRL",
];

/** Estilo de uma série. Código desconhecido (índice novo no backend) sai neutro, com
 *  traço próprio, em vez de roubar a cor de alguém. */
export function seriesStyle(code: string, label = code): SeriesStyle {
  return ESTILOS[code] ?? { color: "var(--muted)", dash: "3 3", short: label };
}

/** Posição de uma série na ordem fixa; desconhecidas vão para o fim. */
export function seriesRank(code: string): number {
  const i = SERIES_ORDER.indexOf(code);
  return i < 0 ? SERIES_ORDER.length : i;
}

/** Pontilhado precisa de ponta redonda para virar ponto; tracejado, de ponta reta, ou o
 *  arredondado de 2px fecha os vãos e a linha parece contínua no celular. */
export function lineCap(dash: string): "round" | "butt" {
  return dash === "0" || dash.startsWith("0 ") ? "round" : "butt";
}
