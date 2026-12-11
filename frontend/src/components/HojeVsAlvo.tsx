import {
  AT_TARGET_PP,
  contributionToTarget,
  monthsAtPace,
  monthsToTarget,
  type Comparison,
  type ComparisonRow,
} from "../lib/comparison";
import { ALLOCATION_CLASSES, byWeightDesc, CLASS_LABEL, RENDA_FIXA } from "../lib/classes";
import { money, pct, pctPts, signedPp } from "../lib/format";
import type { ContributionPace } from "../types";
import { classHue, step } from "../lib/viz";
import { Icon } from "./Icon";

/** "Onde estou" contra "onde eu quis estar", em duas barras e uma tabela.
 *
 *  A barra de HOJE cobre o patrimônio INTEIRO — inclusive o que não tem alvo. A de ALVO
 *  cobre as metas. A diferença entre as duas É a mensagem: uma classe que existe só na
 *  primeira é capital fora da estratégia, e ela precisa estar visível para ser vendida
 *  aos poucos. Antes, o legado era descartado das duas barras e as classes restantes
 *  inflavam até preencher o trilho — o buraco não aparecia.
 *
 *  Mesmo objeto no Plantar e na Carteira, de propósito: é a mesma pergunta. */

/** Barra 100%, segmentada por ativo e agrupada por classe. Os `pct` de cada item têm de
 *  compartilhar o denominador da barra — quem monta os grupos garante isso. */
function StackedBar({
  label,
  groups,
  caption,
}: {
  label: string;
  groups: { cls: string; items: { ticker: string; pct: number }[] }[];
  caption: string;
}) {
  const allocated = groups.reduce((s, g) => s + g.items.reduce((t, i) => t + i.pct, 0), 0);
  const rest = Math.max(0, 100 - allocated);
  return (
    <div className="cmp-bar-block">
      <div className="cmp-bar-head">
        <span className="cmp-bar-label">{label}</span>
        <span className="muted cmp-bar-caption">{caption}</span>
      </div>
      <div className="tp-track" role="img" aria-label={`${label}: ${caption}`}>
        <div className="tp-bar">
          {groups.flatMap((g, gi) =>
            g.items.map((it, i) => (
              <span
                key={`${g.cls}-${it.ticker}`}
                className={`tp-seg ${i === 0 && gi > 0 ? "tp-seg-class" : ""}`}
                style={{
                  flexGrow: Math.max(it.pct, 0.01),
                  background: step(classHue(g.cls), i, g.items.length),
                }}
                title={`${it.ticker} · ${CLASS_LABEL[g.cls] ?? g.cls}: ${pctPts(it.pct, 2)}`}
              />
            )),
          )}
          {rest > 0.05 && <span className="tp-seg tp-seg-empty" style={{ flexGrow: rest }} />}
        </div>
      </div>
    </div>
  );
}

export function HojeVsAlvo({
  comparison,
  coberturaLegado,
  gapLegado,
  paraOAlvo,
}: {
  comparison: Comparison;
  /** Fração do gap que a venda do legado cobriria (0..1+), quando o plano calculou.
   *  Aritmética, NÃO sugestão de venda — o app não recomenda vender nada. */
  coberturaLegado?: number | null;
  gapLegado?: number | null;
  /** Ritmo de aporte e déficit do piso: com eles, a linha "para chegar ao alvo sem
   *  vender" aparece embaixo da tabela. Sem eles, não aparece. */
  paraOAlvo?: {
    ritmo: ContributionPace | undefined;
    floorDeficit: number;
    /** "Máximo do aporte para o piso" (0..1). */
    floorShare: number;
  };
}) {
  const { rows, legacy, byClass, totalValue, legacyValue, legacyPct, targetSumPct, hasTarget } =
    comparison;

  if (!hasTarget) {
    return (
      <section className="card cmp-bars">
        <h3 className="cmp-vazio-titulo">Sem carteira alvo</h3>
        <p className="muted">Defina as metas por classe e o Plantar passa a dizer onde aportar.</p>
      </section>
    );
  }

  // Uma ordem só para as DUAS barras: se cada uma se ordenasse pelo próprio peso, elas
  // deixariam de ser comparáveis lado a lado — que é a única razão de estarem coladas.
  const pesoDaClasse = (cls: string) => {
    const b = byClass.find((x) => x.cls === cls);
    return b?.targetPct || b?.currentPct || 0;
  };
  const barOrder = byWeightDesc(ALLOCATION_CLASSES, pesoDaClasse);

  const agrupar = (linhas: ComparisonRow[], pick: (r: ComparisonRow) => number) =>
    barOrder
      .map((cls) => ({
        cls,
        items: linhas
          .filter((r) => r.cls === cls && pick(r) > 0)
          .sort((a, b) => pick(b) - pick(a))
          .map((r) => ({ ticker: r.ticker, pct: pick(r) })),
      }))
      .filter((g) => g.items.length > 0);

  // A renda fixa não tem linha por ticker (os itens da cesta dela são indexadores), então
  // entra nas barras como bloco único da classe.
  const rf = byClass.find((b) => b.cls === RENDA_FIXA);
  const rfBar = (pct: number) =>
    pct > 0 ? [{ cls: RENDA_FIXA, items: [{ ticker: "Renda fixa", pct }] }] : [];

  // HOJE: `[...rows, ...legacy]` com `portfolioPct` — fatia do patrimônio. É o que faz as
  // ações fora do alvo aparecerem, e o que faz a barra fechar 100% de verdade.
  const hoje = [
    ...agrupar([...rows, ...legacy], (r) => r.portfolioPct),
    ...rfBar(rf?.currentPct ?? 0),
  ];
  // ALVO: só quem tem alvo, e `targetPct` já é % do total.
  const alvo = [...agrupar(rows, (r) => r.targetPct ?? 0), ...rfBar(rf?.targetPct ?? 0)];

  const classes = byClass.filter((b) => b.targetPct > 0 || b.currentValue > 0);

  return (
    <section className="card cmp-bars">
      <StackedBar label="Hoje" groups={hoje} caption={money(totalValue)} />
      <StackedBar
        label="Alvo"
        groups={alvo}
        caption={
          Math.abs(targetSumPct - 100) > 0.5
            ? `metas somam ${pctPts(targetSumPct, 2)}: ajuste na Carteira alvo`
            : "metas somam 100%"
        }
      />
      {legacyPct > 0.05 && (
        <p className="muted cmp-note">
          {money(legacyValue)} ({pctPts(legacyPct)}) sem alvo definido: aparece em Hoje e não em
          Alvo.
          {coberturaLegado != null && gapLegado != null && gapLegado > 0 && (
            <>
              {" "}
              Vender tudo cobriria <strong>
                {pctPts(Math.min(coberturaLegado, 1) * 100, 0)}
              </strong>{" "}
              do que falta ({money(gapLegado)}){coberturaLegado > 1 && ", com sobra"}.
            </>
          )}
        </p>
      )}
      <TabelaPorClasse classes={classes} />
      {paraOAlvo && (
        <ParaOAlvo
          comparison={comparison}
          ritmo={paraOAlvo.ritmo}
          floorDeficit={paraOAlvo.floorDeficit}
          floorShare={paraOAlvo.floorShare}
        />
      )}
    </section>
  );
}

/** "Quanto falta, em tempo." A coluna Falta diz quanto cada classe pede HOJE; somar a
 *  coluna não dá o aporte necessário, porque cada real aportado aumenta o patrimônio e
 *  com ele o alvo das outras classes. Esta linha dá o total certo, sem vender, e o prazo
 *  no ritmo em que o dinheiro de fato tem entrado, a preço constante. Sem projeção de
 *  rentabilidade: prazo otimista é defeito.
 *
 *  A segunda linha diz QUEM dita o valor e o prazo. Sem ela, um número grande parece
 *  "carteira muito longe do alvo" quando é uma classe só, ou o piso da reserva. */
function ParaOAlvo({
  comparison,
  ritmo,
  floorDeficit,
  floorShare,
}: {
  comparison: Comparison;
  ritmo: ContributionPace | undefined;
  floorDeficit: number;
  floorShare: number;
}) {
  const alvo = contributionToTarget(comparison, floorDeficit);
  if (!alvo) return null;
  if (alvo.amount === 0) {
    return <p className="muted cmp-note">No alvo por classe: nenhum aporte pendente.</p>;
  }
  const pace = ritmo?.pace ?? null;
  const prazo = monthsToTarget(alvo, pace, floorDeficit, floorShare);
  // O ritmo recente (mediana dos três últimos) ao lado da média: o prazo num ritmo que um
  // mês forte não infla. Só aparece quando muda a resposta.
  const recente = ritmo?.recent_median ?? null;
  const prazoRecente =
    recente != null && recente !== pace
      ? monthsToTarget(alvo, recente, floorDeficit, floorShare).months
      : null;
  const nomeDaClasse = alvo.bindingCls ? (CLASS_LABEL[alvo.bindingCls] ?? alvo.bindingCls) : "";
  const teto = pct(Math.min(1, floorShare), 0);
  const emMeses = (m: number) => (m === 1 ? "1 mês" : `${m} meses`);
  const valorEmMeses = monthsAtPace(alvo.amount, pace);

  const quemDitaOValor = alvo.floorBinds
    ? `Quem dita o valor é o piso da reserva: a renda fixa ainda precisa de ${money(
        floorDeficit,
      )} para fechar o piso (o valor dele se ajusta na Reserva), e as outras classes crescem junto para manter os pesos.`
    : `Quem dita o valor é ${nomeDaClasse}, a classe mais acima do peso: ela só volta ao alvo quando o resto crescer.`;
  // O teto por aporte SEMPRE aparece quando há piso a fechar: mexer nele nos Ajustes tem de
  // mudar alguma coisa à vista, inclusive quando ele deixa de ditar o prazo.
  const quemDitaOPrazo = prazo.floorSetsPace
    ? prazo.months == null
      ? " O piso não recebe aporte (máximo do aporte para o piso em 0%), e sem isso o alvo não fecha."
      : valorEmMeses != null && valorEmMeses < prazo.months
        ? "" // a frase de cima já diz que o prazo é o do piso, e por quê
        : ` O prazo é o do piso: com no máximo ${teto} de cada aporte indo para ele, fecha por último.`
    : floorDeficit > 0 && prazo.months != null
      ? ` Com até ${teto} de cada aporte indo para o piso, ele fecha antes do resto.`
      : "";

  return (
    <div className="cmp-para-o-alvo">
      <p className="flush">
        Para chegar ao alvo sem vender: pelo menos <strong>{money(alvo.amount)}</strong> de aporte
        {prazo.months != null && pace != null ? (
          <>
            , <strong>≈ {emMeses(prazo.months)}</strong> no seu ritmo de {money(pace)}/mês
            {prazoRecente != null && prazoRecente !== prazo.months && (
              <> (≈ {emMeses(prazoRecente)} no ritmo recente)</>
            )}
            , a preço constante.
          </>
        ) : (
          <>, a preço constante.</>
        )}
      </p>
      {/* A primeira linha (valor e prazo) fica à vista; o porquê vai para um toque. Eram
          ~10 linhas na primeira tela do celular, e o prazo se perdia no meio da prosa.
          Escolha do usuário na revisão de 2026-12. */}
      <details className="por-que">
        <summary>
          <Icon name="chevron" size={14} /> Por que esse prazo
        </summary>
        {/* Sem isto o valor e o prazo não fecham na conta de quem lê: 21 mil a 6 mil
            por mês dá 4 meses, e a frase dizia 8. */}
        {prazo.months != null &&
          pace != null &&
          prazo.floorSetsPace &&
          valorEmMeses != null &&
          valorEmMeses < prazo.months && (
            <p className="flush">
              O valor em si entra em ≈ {emMeses(valorEmMeses)}; o resto do prazo é o piso da
              reserva, que recebe só até {teto} de cada aporte.
            </p>
          )}
        <p className="muted fine-print flush">
          {quemDitaOValor}
          {quemDitaOPrazo}
          {alvo.excluded > 0 &&
            ` Conta só o capital que segue o alvo; ${money(alvo.excluded)} fora dele fica de lado.`}
        </p>
      </details>
      {ritmo && pace == null && (
        <p className="muted fine-print flush">
          Sem ritmo de aporte medido: não dá para estimar o prazo.
        </p>
      )}
    </div>
  );
}

/** A tabela dá o número que a barra resume. `<table>` de verdade com `scope`: é dado
 *  tabular, e um `<ul>` de grid nunca deu a coluna a quem usa leitor de tela. */
function TabelaPorClasse({ classes }: { classes: Comparison["byClass"] }) {
  return (
    <div className="cmp-tabela-wrap">
      <table className="cmp-tabela">
        <caption className="sr-only">Composição de hoje contra a carteira alvo, por classe</caption>
        <thead>
          <tr>
            <th scope="col">Classe</th>
            <th scope="col">Hoje</th>
            <th scope="col">Alvo</th>
            <th scope="col">Desvio</th>
            <th scope="col">Falta</th>
          </tr>
        </thead>
        <tbody>
          {classes.map((c) => {
            const noAlvo = Math.abs(c.deltaPp) < AT_TARGET_PP;
            return (
              <tr key={c.cls}>
                <th scope="row">
                  <span className="cmp-marca" style={{ background: classHue(c.cls) }} />
                  {CLASS_LABEL[c.cls] ?? c.cls}
                </th>
                <td>{pctPts(c.currentPct)}</td>
                <td className="muted">{pctPts(c.targetPct)}</td>
                <td>{noAlvo ? <span className="muted">no alvo</span> : signedPp(-c.deltaPp)}</td>
                <td>
                  {noAlvo ? (
                    <span className="muted">—</span>
                  ) : c.deltaPp > 0 ? (
                    /* Quente = agir. É a cor mais alta da interface e só aparece onde
                       dinheiro deve ir. */
                    <span className="cmp-plantar">{money(c.deltaBrl)}</span>
                  ) : (
                    <span className="cmp-sobra">sobra {money(Math.abs(c.deltaBrl))}</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
