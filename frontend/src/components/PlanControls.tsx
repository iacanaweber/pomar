import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import type { PlanRequest, Preferences } from "../types";
import { useSavePreferences } from "../api/queries";
import { ALLOCATION_CLASSES, byWeightDesc, CLASS_LABEL, INVESTABLE_CLASSES } from "../lib/classes";
import { money, parseBRL } from "../lib/format";
import { pctToShare, shareToPct } from "../lib/basket";
import { MutationError } from "./MutationError";
import { SavedToast } from "./SavedToast";
import { Tooltip } from "./Tooltip";
import { Icon } from "./Icon";

interface Props {
  preferences?: Preferences;
  /** As preferências ainda estão vindo. Sem isto, `class_targets` é `{}` durante a
   *  busca e a tela inicial acusa "Carteira alvo não definida" em TODO carregamento
   *  frio, para depois se corrigir sozinha. */
  preferencesPending: boolean;
  loading: boolean;
  onSubmit: (req: PlanRequest) => void;
  /** O "máximo do aporte para o piso" do slider, AO VIVO: o diagnóstico ao lado (Hoje vs
   *  Alvo) usa este valor, e não o salvo, para responder ao ajuste na hora. */
  onFloorShareChange?: (share: number) => void;
  /** O efeito do teto, em uma frase, logo abaixo do slider: no celular o diagnóstico que
   *  ele muda fica duas telas acima, e mexer sem ver nada mudar parecia não funcionar. */
  floorEffect?: (share: number) => string | null;
  /** O aporte do último plano: campo vazio calcula com ELE (e o mostra), e não com um
   *  padrão escondido — a lista abaixo diz "compras sugeridas para" esse valor. */
  aporteDoUltimoPlano?: number | null;
}

/** Aporte assumido quando o campo fica vazio — só para VER as recomendações. */
const APORTE_PADRAO = 2000;

export function PlanControls({
  preferences,
  preferencesPending,
  loading,
  onSubmit,
  onFloorShareChange,
  floorEffect,
  aporteDoUltimoPlano,
}: Props) {
  const [aporte, setAporte] = useState("");
  const [touched, setTouched] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  // Classes marcadas para ESTE aporte. A escolha é do momento ("hoje só quero FII"), não
  // uma configuração — por isso não é persistida. Começa com todas as que fazem parte do
  // alvo (ver a hidratação abaixo).
  const [selected, setSelected] = useState<string[]>([...INVESTABLE_CLASSES]);
  // Segundos desde o "Calcular": o plano leva até um minuto, e só o rótulo "Calculando"
  // parecia travado depois de dez segundos.
  const [segundos, setSegundos] = useState(0);
  useEffect(() => {
    if (!loading) return;
    const inicio = Date.now();
    const t = setInterval(() => setSegundos(Math.floor((Date.now() - inicio) / 1000)), 1000);
    return () => {
      clearInterval(t);
      setSegundos(0);
    };
  }, [loading]);

  const [minTicket, setMinTicket] = useState("100");
  // Number, não string: um `range` não tem estado intermediário inválido para digitar.
  // 100% é a prioridade absoluta de sempre — o default nunca muda o plano de ninguém.
  const [floorSharePct, setFloorSharePct] = useState(100);

  const savePrefs = useSavePreferences();
  const [savedAt, setSavedAt] = useState<number | null>(null);

  // Sincroniza o formulário com as preferências salvas quando elas chegam — UMA vez, e a
  // trava é o que faz valer o "uma vez". `useSavePreferences` faz `setQueryData`, então
  // salvar produz um objeto novo, o efeito reentrava e reescrevia o campo: um aporte
  // digitado como "3.500" virava "3500" ao clicar em Salvar padrão.
  const hydrated = useRef(false);
  useEffect(() => {
    if (!preferences || hydrated.current) return;
    hydrated.current = true;
    setMinTicket(String(preferences.min_ticket));
    setFloorSharePct(shareToPct(preferences.reserve_floor_share));
    onFloorShareChange?.(preferences.reserve_floor_share);
    if (preferences.aporte_default) setAporte(String(preferences.aporte_default));
    // Classe com meta 0% e sem cesta não recebe nada: marcada, ela prometia um efeito que
    // não existe e fazia todo plano voltar com "Sem composição definida". Fica desmarcada
    // (e marcável). Meta > 0 sem cesta continua marcada: aí o aviso é de verdade.
    const cestas = preferences.class_targets ?? {};
    setSelected(
      INVESTABLE_CLASSES.filter(
        (c) => Object.keys(cestas[c] ?? {}).length > 0 || (preferences.targets?.[c] ?? 0) > 0,
      ),
    );
  }, [preferences, onFloorShareChange]);

  const blank = aporte.trim() === "";
  const aporteVazio =
    aporteDoUltimoPlano && aporteDoUltimoPlano > 0 ? aporteDoUltimoPlano : APORTE_PADRAO;
  const baskets = preferences?.class_targets ?? {};
  const targets = preferences?.targets ?? {};
  const sizeOf = (cls: string) => Object.keys(baskets[cls] ?? {}).length;
  // Enquanto as preferências vêm, "não tem cesta" é indistinguível de "ainda não sei".
  // Na dúvida, mostrar o seletor: acusar carteira não configurada é a afirmação forte.
  const hasAnyBasket = preferencesPending || INVESTABLE_CLASSES.some((c) => sizeOf(c) > 0);
  const usable = selected.filter((c) => sizeOf(c) > 0);

  const toggle = (cls: string) =>
    setSelected((s) => (s.includes(cls) ? s.filter((c) => c !== cls) : [...s, cls]));

  const buildRequest = (): PlanRequest | null => {
    // Campo vazio simula com o valor padrão — ver o plano não deve custar uma digitação
    // toda vez. Texto NÃO vazio e inválido continua sendo erro: um "2.00o" digitado errado
    // virando um plano silencioso de R$ 2.000 seria pior do que não gerar plano nenhum.
    const value = blank ? aporteVazio : parseBRL(aporte);
    if (!(value > 0)) return null;
    return {
      aporte: value,
      classes: selected,
      min_ticket: parseBRL(minTicket) || 0,
      reserve_floor_share: pctToShare(floorSharePct),
      allow_empty_portfolio: false, // fail-closed: sem carteira, o plano é abortado
    };
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    const req = buildRequest();
    if (req) onSubmit(req);
  };

  const savePreferences = () => {
    savePrefs.mutate(
      {
        min_ticket: parseBRL(minTicket) || 0,
        reserve_floor_share: pctToShare(floorSharePct),
        ...(parseBRL(aporte) > 0 ? { aporte_default: parseBRL(aporte) } : {}),
      },
      { onSuccess: () => setSavedAt(Date.now()) },
    );
  };

  const valueInvalid = touched && !blank && !(parseBRL(aporte) > 0);
  // ALLOCATION_CLASSES, e não INVESTABLE_CLASSES: a linha se chama "meta da CARTEIRA" e a
  // renda fixa é uma classe dela como qualquer outra. Com a lista dos investáveis, uma
  // carteira 50% em renda fixa exibia "5% FIIs · 45% ETFs" — sem somar 100%.
  const metaLine = byWeightDesc(ALLOCATION_CLASSES, (c) => targets[c] ?? 0)
    .filter((c) => (targets[c] ?? 0) > 0)
    .map((c) => `${Math.round((targets[c] ?? 0) * 100)}% ${CLASS_LABEL[c]}`)
    .join(" · ");

  return (
    <form className="controls" onSubmit={submit}>
      <SavedToast show={savedAt} />

      <label className="field">
        <span>Aporte</span>
        <div className={`money ${valueInvalid ? "money-invalid" : ""}`}>
          <span>R$</span>
          <input
            inputMode="decimal"
            // Sem o "R$" (ele já está ao lado) e no formato do app; vazio calcula com ele.
            placeholder={money(aporteVazio).replace(/^R\$\s*/, "")}
            value={aporte}
            onChange={(e) => setAporte(e.target.value)}
            autoFocus
          />
        </div>
        {valueInvalid && <span className="field-error">Informe um valor maior que zero.</span>}
      </label>

      {hasAnyBasket ? (
        <fieldset className="class-picker">
          <legend>Aportar em</legend>
          <div className="class-chips">
            {INVESTABLE_CLASSES.map((cls) => {
              const n = sizeOf(cls);
              const on = selected.includes(cls);
              return (
                <label key={cls} className={`class-chip ${on ? "class-chip-on" : ""}`}>
                  <input type="checkbox" checked={on} onChange={() => toggle(cls)} />
                  <span className="class-chip-name">{CLASS_LABEL[cls]}</span>
                  {n > 0 ? (
                    <span className="class-chip-meta">{n} ativos</span>
                  ) : (targets[cls] ?? 0) > 0 ? (
                    <span className="class-chip-meta warn">sem composição</span>
                  ) : (
                    <span className="class-chip-meta">fora do alvo</span>
                  )}
                </label>
              );
            })}
          </div>
          <p className="muted class-picker-meta">
            {metaLine ? `Meta da carteira: ${metaLine}` : "Sem metas por classe definidas"}
          </p>
          <p className="link-row">
            <Link to="/alvo">Carteira alvo →</Link>
          </p>
        </fieldset>
      ) : (
        <div className="card empty-target">
          <h3>Carteira alvo não definida</h3>
          <p className="muted">
            O plano precisa de um destino: metas por classe e composição de cada uma.
          </p>
          <Link className="primary" to="/alvo">
            Montar carteira alvo
          </Link>
        </div>
      )}

      <button
        type="button"
        className="link-button"
        aria-expanded={advanced}
        onClick={() => setAdvanced((v) => !v)}
      >
        <>
          <Icon name="chevron" size={16} /> Ajustes avançados
        </>
      </button>

      {advanced && (
        <div className="advanced">
          <div className="adv-row">
            <label className="field">
              <Tooltip metricKey="min_ticket">
                <span>Ticket mínimo (R$)</span>
              </Tooltip>
              <input
                inputMode="decimal"
                value={minTicket}
                onChange={(e) => setMinTicket(e.target.value)}
              />
            </label>
          </div>
          <span className="muted">Só para abrir posição nova.</span>
          <div className="adv-row">
            <label className="field adv-slider-field">
              <span className="adv-slider-head">
                <Tooltip metricKey="reserve_floor_share">
                  <span>Máximo do aporte para o piso</span>
                </Tooltip>
                <span className="adv-slider-value" aria-hidden="true">
                  {floorSharePct}%
                </span>
              </span>
              <div className="weight-slider-wrap">
                <input
                  className="weight-slider"
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={floorSharePct}
                  aria-label="Máximo do aporte para o piso da reserva"
                  /* o leitor de tela anunciaria "50"; o valuetext fecha a unidade */
                  aria-valuetext={`${floorSharePct}%`}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setFloorSharePct(v);
                    onFloorShareChange?.(pctToShare(v));
                  }}
                />
              </div>
            </label>
          </div>
          {floorEffect?.(pctToShare(floorSharePct)) && (
            <span className="adv-effect">{floorEffect(pctToShare(floorSharePct))}</span>
          )}
          {/* O slider vale para ESTE plano. A Carteira lê o padrão salvo, e sem este aviso o
              diagnóstico de lá ficava no valor antigo sem explicação. */}
          {preferences && floorSharePct !== shareToPct(preferences.reserve_floor_share) && (
            <span className="muted">
              Vale só para este plano. A Carteira usa o padrão salvo (
              {shareToPct(preferences.reserve_floor_share)}%): Salvar padrão para valer lá também.
            </span>
          )}
          <button
            type="button"
            className="link-button"
            onClick={savePreferences}
            disabled={savePrefs.isPending}
          >
            {savePrefs.isPending ? "Salvando" : "Salvar padrão"}
          </button>
          <MutationError error={savePrefs.error} acao="salvar os ajustes" />
        </div>
      )}

      <button className="primary" type="submit" disabled={loading || usable.length === 0}>
        {loading ? (segundos > 0 ? `Calculando · ${segundos} s` : "Calculando") : "Calcular plano"}
      </button>
      {hasAnyBasket && usable.length === 0 && (
        <span className="field-error">
          Nenhuma classe marcada tem composição. Marque outra ou defina a{" "}
          <Link to="/alvo">carteira alvo</Link>.
        </span>
      )}
    </form>
  );
}
