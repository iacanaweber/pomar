// Geometria de gráfico — pura, sem React, para ser testada sem DOM.
//
// Os gráficos do app são SVG desenhados à mão. Antes, cada um tinha um viewBox fixo de
// 640 que o CSS esticava para a largura do card: no celular tudo encolhia pela metade e o
// texto de 11px virava 5px. Agora o desenho é feito em px reais, e o que muda com a
// largura (quantos ticks cabem, onde vai cada rótulo) sai daqui.

const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

/** Ticks "redondos" (1, 2, 2,5 ou 5 × 10^k) que cobrem [min, max] com cerca de `alvo`
 *  intervalos. O domínio do gráfico passa a ser o do primeiro ao último tick, para a
 *  grade fechar nas bordas em vez de cortar no meio de um passo. */
export function niceTicks(min: number, max: number, alvo = 4): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0];
  if (min > max) [min, max] = [max, min];
  if (max - min < 1e-12) {
    const folga = Math.abs(min) > 0 ? Math.abs(min) * 0.1 : 1;
    min -= folga;
    max += folga;
  }
  const bruto = (max - min) / Math.max(1, alvo);
  const ordem = 10 ** Math.floor(Math.log10(bruto));
  const passo = [1, 2, 2.5, 5, 10].map((m) => m * ordem).find((s) => s >= bruto * (1 - 1e-9))!;
  // Índices inteiros e não soma acumulada: 0,1 + 0,2 não pode virar 0,30000000000000004.
  const kLo = Math.floor(min / passo + 1e-9);
  const kHi = Math.ceil(max / passo - 1e-9);
  const ticks: number[] = [];
  for (let k = kLo; k <= kHi; k++) ticks.push(Number((k * passo).toPrecision(12)));
  return ticks;
}

/** Afasta rótulos empilhados na mesma ponta para que fiquem a pelo menos `gap` px um do
 *  outro, sem trocar a ordem vertical e sem sair de [topo, base]. Devolve as posições na
 *  ordem de entrada. Se não houver espaço para todos, o topo vence e a base cede. */
export function declutter(ys: number[], gap: number, topo: number, base: number): number[] {
  const ordem = ys.map((y, i) => ({ y, i })).sort((a, b) => a.y - b.y || a.i - b.i);
  const pos = ordem.map((o) => Math.min(base, Math.max(topo, o.y)));
  for (let k = 1; k < pos.length; k++) pos[k] = Math.max(pos[k], pos[k - 1] + gap);
  if (pos.length && pos[pos.length - 1] > base) {
    pos[pos.length - 1] = base;
    for (let k = pos.length - 2; k >= 0; k--) pos[k] = Math.min(pos[k], pos[k + 1] - gap);
    for (let k = 0; k < pos.length && pos[k] < topo; k++) pos[k] = topo;
  }
  const saida = new Array<number>(ys.length);
  ordem.forEach((o, k) => (saida[o.i] = pos[k]));
  return saida;
}

export interface XTick {
  i: number;
  label: string;
}

/** Ticks de mês numa série semanal: a primeira semana que fecha num mês novo ganha o nome
 *  dele ("set", "out"). O ano aparece só quando muda ("jan/27"), ou em todos os rótulos
 *  quando a série passa de um ano — aí "mar" sozinho seria ambíguo. Com mais meses do que
 *  cabem, desbasta em passo fixo, e o ano é decidido DEPOIS de desbastar: senão o tick que
 *  carregava o ano podia ser o descartado. */
export function monthTicks(weekEnds: string[], maxTicks: number): XTick[] {
  const viradas: { i: number; ano: number; mes: number }[] = [];
  for (let i = 1; i < weekEnds.length; i++) {
    if (weekEnds[i].slice(0, 7) !== weekEnds[i - 1].slice(0, 7)) {
      viradas.push({
        i,
        ano: Number(weekEnds[i].slice(0, 4)),
        mes: Number(weekEnds[i].slice(5, 7)),
      });
    }
  }
  const passo = Math.max(1, Math.ceil(viradas.length / Math.max(1, maxTicks)));
  const mantidas = viradas.filter((_, k) => k % passo === 0);
  const primeiro = weekEnds[0] ?? "";
  const ultimo = weekEnds[weekEnds.length - 1] ?? "";
  const longa =
    weekEnds.length > 1 && (Date.parse(ultimo) - Date.parse(primeiro)) / 86_400_000 > 366;
  let anoAnterior = Number(primeiro.slice(0, 4));
  return mantidas.map((v) => {
    const comAno = longa || v.ano !== anoAnterior;
    anoAnterior = v.ano;
    const nome = MESES[v.mes - 1];
    return { i: v.i, label: comAno ? `${nome}/${String(v.ano).slice(2)}` : nome };
  });
}

/** Índice do ponto mais próximo de uma posição horizontal em px, para o dedo e o mouse. */
export function nearestIndex(px: number, n: number, x0: number, x1: number): number {
  if (n <= 1 || x1 <= x0) return 0;
  const t = (px - x0) / (x1 - x0);
  return Math.min(n - 1, Math.max(0, Math.round(t * (n - 1))));
}

/** Índice da FAIXA sob uma posição em px, quando cada ponto ocupa uma faixa de largura
 *  igual (barras por mês): a primeira e a última barra ficam inteiras dentro da área. */
export function bandIndex(px: number, n: number, x0: number, x1: number): number {
  if (n <= 1 || x1 <= x0) return 0;
  return Math.min(n - 1, Math.max(0, Math.floor(((px - x0) / (x1 - x0)) * n)));
}

/** "yyyy-mm-dd" -> "dd/mm/aa", a data da tabela. */
export function shortDate(iso: string): string {
  const [a, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${a.slice(2)}`;
}

/** Domingo de fechamento ISO -> "dd/mm", o rótulo curto de semana. */
export function shortWeek(weekEnd: string): string {
  const [, m, d] = weekEnd.split("-");
  return `${d}/${m}`;
}

/** O dinheiro que entrou, acumulado semana a semana: parte do patrimônio do início da
 *  janela e soma o fluxo líquido de cada semana seguinte. É a mesma conta do `invested`
 *  do servidor (fluxos de `pontos[1:]`, provento como saída), então na ponta o vão até o
 *  patrimônio é o `market_gain`. Em centavos, para a soma não arrastar resíduo. */
export function enteredSeries(
  points: { total_value: number; flow_net?: number | null }[],
): number[] {
  let acc = Math.round((points[0]?.total_value ?? 0) * 100);
  return points.map((p, i) => {
    if (i > 0) acc += Math.round((p.flow_net ?? 0) * 100);
    return acc / 100;
  });
}

/** O CDI de cada semana, tirado do acumulado: (1+cᵢ)/(1+cᵢ₋₁) − 1. A primeira semana
 *  e as vizinhas de uma lacuna ficam sem valor, em vez de um número inventado. */
export function weeklyFromCumulative(acumulado: (number | null)[]): (number | null)[] {
  return acumulado.map((c, i) => {
    const antes = i > 0 ? acumulado[i - 1] : null;
    return c == null || antes == null ? null : (1 + c) / (1 + antes) - 1;
  });
}
