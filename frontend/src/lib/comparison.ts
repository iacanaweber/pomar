/** Carteira ATUAL × carteira PLANEJADA — aritmética pura, longe do React.
 *
 *  Cada posição tem um ESTADO derivado (nunca armazenado):
 *
 *  * `IN_TARGET` — está na cesta alvo com peso > 0.
 *  * `LEGACY`  — a posição existe, mas o peso alvo é zero ou o ativo não está em cesta
 *                nenhuma. É o caso real de quem mudou de estratégia e ainda não vendeu.
 *  * `NEW`     — está no alvo e ainda não foi comprado.
 *
 *  **`LEGACY` não tem razão ao alvo.** Com alvo zero, "desvio percentual" e "quanto falta"
 *  não são números pequenos: não existem. Por isso `targetPct`, `deltaPp` e `deltaBrl` são
 *  `null` nessas linhas — o tipo é que impede a tela de inventar uma barra de progresso
 *  contra um denominador zero. O que essas posições têm é valor em R$ e participação no
 *  patrimônio, e é só isso que a tela mostra.
 *
 *  **Duas escalas, de propósito, e cada uma responde uma pergunta diferente.**
 *
 *  Por ATIVO (`rows`), o denominador exclui o legado: "dentro do capital que segue a
 *  estratégia, este ticker está no peso?". Diluir os pesos pelo que está de saída
 *  responderia outra coisa. O legado sai das linhas e aparece somado à parte.
 *
 *  Por CLASSE (`byClass`), o denominador é o PATRIMÔNIO INTEIRO, legado incluído: ali a
 *  pergunta é descritiva — "como minha carteira está composta hoje, e como eu queria que
 *  estivesse?". Foi assim que uma classe inteira em legado (ações de uma estratégia
 *  anterior) sumia da tela: `byClass` somava só `rows`, então a classe vinha com valor
 *  zero, indistinguível de uma que nunca existiu. Pior: como o denominador também excluía
 *  o legado, as classes restantes INFLAVAM até somar 100% e preenchiam o trilho —
 *  o buraco não ficava visível, e os ETFs pareciam mais perto do alvo do que estavam.
 *
 *  **Os alvos em R$ usam outra base**, escolhida por `legacyInTotal` (default `true`): o
 *  legado entra no patrimônio que serve de base para os alvos das demais classes. Isso
 *  aumenta o que falta comprar e mantém a carteira subalocada até a venda, que é o retrato
 *  honesto. Com `false`, os alvos são calculados só sobre o capital alinhado. As duas
 *  leituras convivem de propósito: a de p.p. compara FORMA, a de R$ compara TAMANHO — e
 *  quando elas discordam, a diferença é exatamente o dinheiro que está fora da estratégia.
 */
import { round2, shareOfTotal } from "./basket";
import { ALLOCATION_CLASSES, INVESTABLE_CLASSES, RENDA_FIXA } from "./classes";

/** Desvio abaixo do qual o ativo é considerado "no alvo" (p.p.). */
export const AT_TARGET_PP = 0.5;

/** Estado da posição em relação à carteira alvo. */
export type PositionState = "IN_TARGET" | "LEGACY" | "NEW";

/** Direção do desvio — só existe para quem TEM alvo. */
export type TargetStatus = "ok" | "below" | "above";

export interface ComparisonRow {
  ticker: string;
  cls: string;
  state: PositionState;
  currentValue: number;
  /** % do capital ALINHADO (o legado fica fora do denominador). */
  currentPct: number;
  /** % do PATRIMÔNIO — a leitura que faz sentido para o legado. */
  portfolioPct: number;
  /** `null` em LEGACY: não há alvo contra o qual medir. */
  targetPct: number | null;
  targetBrl: number | null;
  deltaPp: number | null;
  deltaBrl: number | null;
  status: TargetStatus | null;
  /** Tickers de legado agrupados nesta linha (o `also` da cesta) e que existem na
   *  carteira: o valor deles está somado aqui, e a tela precisa dizer isso. */
  grouped?: string[];
}

export interface ComparisonClassRow {
  cls: string;
  /** Valor da classe INTEIRA, legado incluído. */
  currentValue: number;
  /** % do PATRIMÔNIO — diferente de `ComparisonRow.currentPct`, que é % do alinhado. */
  currentPct: number;
  targetPct: number;
  deltaPp: number;
  deltaBrl: number;
}

export interface Comparison {
  /** Linhas com alvo: `IN_TARGET` e `NEW`. O legado sai daqui e vive em `legacy`. */
  rows: ComparisonRow[];
  legacy: ComparisonRow[];
  byClass: ComparisonClassRow[];
  /** Patrimônio: renda variável + renda fixa que conta na carteira. */
  totalValue: number;
  /** Capital que segue a estratégia (patrimônio − legado). */
  alignedValue: number;
  legacyValue: number;
  /** Fatia do PATRIMÔNIO que está fora do alvo (0..100). */
  legacyPct: number;
  /** Base sobre a qual os alvos em R$ foram calculados. */
  targetBase: number;
  legacyInTotal: boolean;
  /** Soma das metas por classe (100 quando bem configurada). */
  targetSumPct: number;
  hasTarget: boolean;
}

interface PositionLike {
  ticker: string;
  asset_class: string;
  value: number;
}

interface Options {
  /** Saldo das contas de renda fixa que contam na carteira (sem as posições de RV). */
  rendaFixaValue?: number;
  legacyInTotal?: boolean;
}

/** Divisão que devolve 0 quando não há denominador — nunca `Infinity` nem `NaN`. */
const share = (value: number, total: number): number =>
  total > 0 ? round2((value / total) * 100) : 0;

function statusOf(deltaPp: number): TargetStatus {
  if (Math.abs(deltaPp) < AT_TARGET_PP) return "ok";
  return deltaPp > 0 ? "below" : "above";
}

export function buildComparison(
  positions: PositionLike[],
  totalValue: number,
  targets: Record<string, number>,
  classTargets: Record<string, Record<string, number | { weight: number; also: string[] }>>,
  options: Options = {},
): Comparison {
  const rendaFixaAccounts = Math.max(0, options.rendaFixaValue ?? 0);
  const legacyInTotal = options.legacyInTotal ?? true;
  const rvTotal = totalValue > 0 ? totalValue : 0;

  // peso-alvo de cada ticker sobre a carteira INTEIRA (meta da classe × peso na cesta)
  const targetPctByTicker = new Map<string, { cls: string; pct: number }>();
  const alsoOf = new Map<string, string>(); // legacy ticker → buy ticker
  for (const cls of INVESTABLE_CLASSES) {
    const classPct = round2((targets[cls] ?? 0) * 100);
    for (const [ticker, entry] of Object.entries(classTargets[cls] ?? {})) {
      const weight = typeof entry === "number" ? entry : entry.weight;
      targetPctByTicker.set(ticker.toUpperCase(), {
        cls,
        pct: shareOfTotal(classPct, round2(weight * 100)),
      });
      // Legacy tickers in `also` are grouped with the buy ticker — they must not
      // appear as legacy positions. We record them with a special marker.
      if (typeof entry === "object" && entry.also) {
        for (const leg of entry.also) {
          alsoOf.set(leg.toUpperCase(), ticker.toUpperCase());
        }
      }
    }
  }

  // Posições atribuídas à cesta de renda fixa não são tickers da comparação: os itens
  // daquela cesta são indexadores. Elas somam no valor da classe, junto com as contas.
  const rvPositions = positions.filter((p) => p.asset_class !== RENDA_FIXA);
  const rendaFixaValue =
    rendaFixaAccounts +
    positions.filter((p) => p.asset_class === RENDA_FIXA).reduce((s, p) => s + p.value, 0);

  const currentByTicker = new Map<string, PositionLike>();
  for (const p of rvPositions) currentByTicker.set(p.ticker.toUpperCase(), p);

  // Fold legacy (also) tickers' value into their buy ticker for comparison purposes
  const groupedInto = new Map<string, string[]>(); // buy ticker → legados somados nele
  for (const [legTicker, buyTicker] of alsoOf) {
    const legPos = currentByTicker.get(legTicker);
    if (!legPos) continue;
    groupedInto.set(buyTicker, [...(groupedInto.get(buyTicker) ?? []), legTicker]);
    const buyPos = currentByTicker.get(buyTicker);
    if (buyPos) {
      currentByTicker.set(buyTicker, { ...buyPos, value: buyPos.value + legPos.value });
    } else {
      const target = targetPctByTicker.get(buyTicker);
      currentByTicker.set(buyTicker, {
        ticker: buyTicker,
        asset_class: target?.cls ?? legPos.asset_class,
        value: legPos.value,
      });
    }
    currentByTicker.delete(legTicker);
  }

  const patrimonio = round2(rvTotal + rendaFixaAccounts);
  const legacyValue = round2(
    [...currentByTicker.values()]
      .filter((p) => (targetPctByTicker.get(p.ticker.toUpperCase())?.pct ?? 0) <= 0)
      .reduce((s, p) => s + p.value, 0),
  );
  const alignedValue = round2(Math.max(0, patrimonio - legacyValue));
  const targetBase = legacyInTotal ? patrimonio : alignedValue;

  const rows: ComparisonRow[] = [];
  const legacy: ComparisonRow[] = [];
  const tickers = new Set([...targetPctByTicker.keys(), ...currentByTicker.keys()]);
  for (const ticker of tickers) {
    const target = targetPctByTicker.get(ticker);
    const position = currentByTicker.get(ticker);
    const currentValue = position?.value ?? 0;
    const targetPct = target?.pct ?? 0;
    const base = {
      ticker,
      ...(groupedInto.has(ticker) ? { grouped: groupedInto.get(ticker) } : {}),
      cls: target?.cls ?? position?.asset_class ?? "UNKNOWN",
      currentValue,
      currentPct: share(currentValue, alignedValue),
      portfolioPct: share(currentValue, patrimonio),
    };

    if (targetPct <= 0) {
      // Sem alvo não há razão ao alvo: os campos de desvio ficam nulos de propósito.
      legacy.push({
        ...base,
        currentPct: 0, // o legado não participa do denominador alinhado
        state: "LEGACY",
        targetPct: null,
        targetBrl: null,
        deltaPp: null,
        deltaBrl: null,
        status: null,
      });
      continue;
    }

    const targetBrl = round2((targetPct / 100) * targetBase);
    const deltaPp = round2(targetPct - base.currentPct);
    rows.push({
      ...base,
      state: currentValue > 0 ? "IN_TARGET" : "NEW",
      targetPct,
      targetBrl,
      deltaPp,
      deltaBrl: round2(targetBrl - currentValue),
      status: statusOf(deltaPp),
    });
  }

  // maior desvio primeiro: o topo da lista é o que precisa de decisão
  rows.sort(
    (a, b) =>
      Math.abs(b.deltaPp ?? 0) - Math.abs(a.deltaPp ?? 0) || a.ticker.localeCompare(b.ticker),
  );
  legacy.sort((a, b) => b.currentValue - a.currentValue || a.ticker.localeCompare(b.ticker));

  // `[...rows, ...legacy]`, e não só `rows`: a leitura por classe é DESCRITIVA e tem de
  // mostrar a carteira inteira. Uma classe cujas posições são todas legado precisa
  // aparecer com o valor que ela realmente tem. `RENDA_FIXA` sempre foi correta aqui —
  // `rendaFixaValue` já era o total da classe — e era a única.
  const todasAsLinhas = [...rows, ...legacy];
  const byClass: ComparisonClassRow[] = ALLOCATION_CLASSES.map((cls) => {
    const currentValue =
      cls === RENDA_FIXA
        ? rendaFixaValue
        : round2(
            todasAsLinhas.filter((r) => r.cls === cls).reduce((s, r) => s + r.currentValue, 0),
          );
    // Patrimônio, não capital alinhado: é o que faz Σ currentPct fechar 100% e o que faz
    // as colunas Hoje / Alvo / Desvio da tabela subtraírem de fato.
    const currentPct = share(currentValue, patrimonio);
    const targetPct = round2((targets[cls] ?? 0) * 100);
    const deltaPp = round2(targetPct - currentPct);
    return {
      cls,
      currentValue,
      currentPct,
      targetPct,
      deltaPp,
      deltaBrl: round2((targetPct / 100) * targetBase - currentValue),
    };
  });

  const rfTargetPct = round2((targets[RENDA_FIXA] ?? 0) * 100);
  return {
    rows,
    legacy,
    byClass,
    totalValue: patrimonio,
    alignedValue,
    legacyValue,
    legacyPct: share(legacyValue, patrimonio),
    targetBase,
    legacyInTotal,
    targetSumPct: round2(ALLOCATION_CLASSES.reduce((s, c) => s + (targets[c] ?? 0) * 100, 0)),
    hasTarget: targetPctByTicker.size > 0 || rfTargetPct > 0,
  };
}

/** Quanto aporte, sem vender nada, leva TODAS as classes com meta até ela. */
export interface ToTarget {
  /** Aporte mínimo (R$), a preço constante. Zero quando já está no alvo. */
  amount: number;
  /** Classe que define o valor: a mais acima do alvo, ou a renda fixa quando é o piso da
   *  reserva que manda. `null` quando já está no alvo. */
  bindingCls: string | null;
  /** O piso da reserva é que define o valor (e não o peso da renda fixa). */
  floorBinds: boolean;
  /** Capital fora do alvo, deixado de lado na conta (R$). */
  excluded: number;
}

/** Aporte mínimo, sem vender, para cada classe com meta chegar ao seu peso.
 *
 *  Com capital alinhado `a_i` por classe e peso `w_i`, o patrimônio alinhado final `B`
 *  precisa satisfazer `a_i ≤ w_i·B` para toda classe, porque nada é vendido: quem já
 *  está acima do peso só volta a ele quando o resto cresce. Então `B = max(a_i / w_i)`,
 *  e o aporte é `B − Σa_i`. A classe do máximo é a que DITA o prazo, e a tela a nomeia:
 *  sem isso, um número grande parece "carteira muito longe do alvo" quando é uma classe
 *  só, acima do peso, esperando o resto crescer.
 *
 *  **O piso da reserva** exige que a renda fixa receba pelo menos o déficit dele, o que
 *  entra como `(a_rf + déficit) / w_rf` no máximo. É o mesmo limite do motor de aporte;
 *  o teto do piso por aporte só muda o RITMO em que ele se cumpre, não o total.
 *
 *  **O legado fica de fora** (avaliação §5: o legado não conta como progresso). Ele não
 *  tem peso, então sem vender nunca é diluído a zero, e contá-lo tornaria a meta
 *  inalcançável por definição. Por isso o número é um PISO: com o legado na base dos
 *  alvos, o motor ainda manda dinheiro para a classe que dita o prazo antes do fim.
 *
 *  Por classe, e não por ativo: é a escala da tabela onde a linha aparece. Dentro de uma
 *  classe, o motor distribui pelo déficit de cada item da cesta.
 *
 *  `null` sem alvo ou quando as metas não somam 100%: sem um alvo coerente, prazo não
 *  significa nada.
 */
export function contributionToTarget(c: Comparison, floorDeficit = 0): ToTarget | null {
  if (!c.hasTarget || Math.abs(c.targetSumPct - 100) > 0.5) return null;
  const alinhado = new Map<string, number>();
  for (const r of c.rows) alinhado.set(r.cls, (alinhado.get(r.cls) ?? 0) + r.currentValue);

  let excluded = c.legacyValue;
  let soma = 0;
  let base = 0; // patrimônio alinhado final, com o piso
  let semPiso = 0; // o mesmo, se o piso não existisse
  let binding: string | null = null;
  for (const b of c.byClass) {
    const w = b.targetPct / 100;
    const a = b.cls === RENDA_FIXA ? b.currentValue : (alinhado.get(b.cls) ?? 0);
    if (w <= 0) {
      // Renda fixa sem meta é capital fora do alvo, como o legado; as classes de renda
      // variável sem meta já estão inteiras no legado.
      if (b.cls === RENDA_FIXA) excluded += a;
      continue;
    }
    soma += a;
    const piso = b.cls === RENDA_FIXA ? Math.max(0, floorDeficit) : 0;
    semPiso = Math.max(semPiso, a / w);
    if ((a + piso) / w > base) {
      base = (a + piso) / w;
      binding = b.cls;
    }
  }
  const amount = round2(Math.max(0, base - soma));
  const noAlvo = amount < 1;
  return {
    amount: noAlvo ? 0 : amount,
    bindingCls: noAlvo ? null : binding,
    // O piso dita o valor quando, sem ele, o patrimônio final seria menor.
    floorBinds: !noAlvo && binding === RENDA_FIXA && base - semPiso >= 1,
    excluded: round2(excluded),
  };
}

/** Meses até `amount` no ritmo `pace` (R$/mês), arredondado para cima. `null` sem ritmo. */
export function monthsAtPace(amount: number, pace: number | null | undefined): number | null {
  if (pace == null || pace <= 0) return null;
  if (amount <= 0) return 0;
  return Math.ceil(amount / pace);
}

export interface Prazo {
  /** Meses até o alvo, no ritmo dado. `null` sem ritmo, ou quando o piso não recebe
   *  aporte nenhum e por isso nunca fecha. */
  months: number | null;
  /** O piso da reserva fecha por último: o teto dele por aporte é que dita o prazo. */
  floorSetsPace: boolean;
}

/** Prazo até o alvo: o total no ritmo, OU o piso no ritmo dele, o que demorar mais.
 *
 *  O piso recebe no máximo `floorShare` de cada aporte ("máximo do aporte para o piso").
 *  Com um déficit grande e um teto baixo, o total necessário pode chegar antes do piso
 *  fechar, e um prazo calculado só pelo total sairia otimista. No caso real que motivou
 *  isto, o total pedia uns 6 meses e o piso, a 15% por aporte, uns 11.
 */
export function monthsToTarget(
  alvo: ToTarget,
  pace: number | null | undefined,
  floorDeficit: number,
  floorShare: number,
): Prazo {
  const total = monthsAtPace(alvo.amount, pace);
  if (total == null || pace == null) return { months: null, floorSetsPace: false };
  if (floorDeficit <= 0) return { months: total, floorSetsPace: false };
  if (floorShare <= 0) return { months: null, floorSetsPace: true };
  const piso = monthsAtPace(floorDeficit, pace * Math.min(1, floorShare)) ?? 0;
  return piso > total
    ? { months: piso, floorSetsPace: true }
    : { months: total, floorSetsPace: false };
}
