import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  useIndexers,
  useLabels,
  usePortfolio,
  usePreferences,
  useSavePreferences,
  useWatchlist,
} from "../api/queries";
import { SavedToast } from "../components/SavedToast";
import { ApiError } from "../api/client";
import { MutationError } from "../components/MutationError";
import { TargetPortfolioChart } from "../components/TargetPortfolioChart";
import {
  applySnap,
  distributeEvenly,
  fromCurrentValues,
  round2,
  scaleTo100,
  snapPointFor,
  sumPct,
  sumState,
  type Row,
  type SumState,
} from "../lib/basket";
import { ALLOCATION_CLASSES, byWeightDesc, CLASS_LABEL, RENDA_FIXA } from "../lib/classes";
import { num, parseBRL } from "../lib/format";
import { Icon } from "../components/Icon";
import { Skeleton } from "../components/Skeleton";

const SUM_CLASS: Record<SumState, string> = { over: "sum-over", under: "sum-under", ok: "sum-ok" };

/** Tickers legados que contam para o mesmo peso-alvo (ex.: VWRA11 ao migrar para MUND11). */
function AlsoEditor({
  ticker,
  also,
  onChange,
}: {
  ticker: string;
  also: string[];
  onChange: (also: string[]) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");

  const add = () => {
    const t = draft.trim().toUpperCase();
    if (!t || also.includes(t) || t === ticker) return;
    onChange([...also, t]);
    setDraft("");
    setAdding(false);
  };

  return (
    <div className="also-editor">
      {also.length > 0 && (
        <span className="also-list muted">
          {"inclui "}
          {also.map((a) => (
            <span key={a} className="also-tag">
              {a}
              <button
                type="button"
                className="link-button also-remove"
                aria-label={`Remover ${a} do grupo de ${ticker}`}
                onClick={() => onChange(also.filter((x) => x !== a))}
              >
                <Icon name="close" size={12} />
              </button>
            </span>
          ))}
        </span>
      )}
      {adding ? (
        <span className="also-add-inline">
          <input
            className="also-input"
            inputMode="text"
            placeholder="Ticker legado"
            value={draft}
            autoFocus
            aria-label={`Ticker legado para agrupar com ${ticker}`}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                add();
              }
              if (e.key === "Escape") setAdding(false);
            }}
            onBlur={() => {
              if (!draft.trim()) setAdding(false);
            }}
          />
          <button type="button" className="link-button" onClick={add} disabled={!draft.trim()}>
            ok
          </button>
        </span>
      ) : (
        <button
          type="button"
          className="link-button also-add-btn"
          onClick={() => setAdding(true)}
          aria-label={`Agrupar outro ticker com ${ticker}`}
        >
          + agrupar legado
        </button>
      )}
    </div>
  );
}

/** Uma linha do editor: ticker, slider e campo — os três amarrados ao mesmo peso. */
function WeightRow({
  row,
  label,
  state,
  snap,
  onChange,
  onAlsoChange,
  onRemove,
}: {
  row: Row;
  label: string;
  state: SumState;
  /** Valor que fecha os 100% neste slider — vira marca visual e destino magnético. */
  snap: number | null;
  onChange: (pct: number) => void;
  onAlsoChange: (also: string[]) => void;
  onRemove: () => void;
}) {
  // O campo tem estado próprio enquanto está sendo digitado: normalizar a cada tecla
  // impediria de apagar para redigitar ("2" → "" → "21,23").
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? num(row.pct);

  const commit = (text: string) => {
    const n = parseBRL(text);
    onChange(Number.isFinite(n) ? Math.min(100, Math.max(0, round2(n))) : 0);
    setDraft(null);
  };

  return (
    <div className="weight-row">
      <span className="weight-ticker">{row.ticker}</span>
      <div className="weight-slider-wrap">
        <input
          className={`weight-slider ${SUM_CLASS[state]}`}
          type="range"
          min={0}
          max={100}
          step={0.01}
          value={row.pct}
          // a marca é aria-hidden (é decoração visual), então o valor que fecha os 100%
          // entra aqui — é o rótulo que o leitor de tela realmente anuncia
          aria-label={
            snap == null
              ? `Peso de ${row.ticker} em ${label}`
              : `Peso de ${row.ticker} em ${label}, fecha 100% em ${num(snap)}%`
          }
          onChange={(e) => {
            setDraft(null);
            // gruda no ponto que fecha 100% quando o arraste passa perto dele
            onChange(applySnap(Number(e.target.value), snap));
          }}
        />
        {snap != null && (
          <span
            className={`weight-snap ${SUM_CLASS[state]}`}
            style={{ left: `calc(${snap} * (100% - var(--thumb)) / 100 + var(--thumb) / 2)` }}
            title={`Fecha 100% em ${num(snap)}%`}
            aria-hidden="true"
          />
        )}
      </div>
      <input
        className="weight-input"
        inputMode="decimal"
        value={shown}
        aria-label={`Peso de ${row.ticker} em ${label}, em porcento`}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={(e) => commit(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit((e.target as HTMLInputElement).value);
          }
        }}
      />
      <span className="muted">%</span>
      <button
        type="button"
        className="link-button weight-remove"
        aria-label={`Remover ${row.ticker} da carteira alvo de ${label}`}
        onClick={onRemove}
      >
        <Icon name="close" size={18} />
      </button>
      <AlsoEditor ticker={row.ticker} also={row.also ?? []} onChange={onAlsoChange} />
    </div>
  );
}

/** Editor da composição de UMA classe. Controlado: o rascunho vive na página, porque o
 *  gráfico do topo precisa refletir a edição ANTES de salvar. */
function BasketEditor({
  cls,
  rows,
  saved,
  onChange,
  onSaved,
}: {
  cls: string;
  rows: Row[];
  saved: Record<string, number | { weight: number; also: string[] }>;
  onChange: (rows: Row[]) => void;
  onSaved: () => void;
}) {
  const watchlist = useWatchlist();
  const portfolio = usePortfolio();
  const savePrefs = useSavePreferences();
  const preferences = usePreferences();
  // Em renda fixa o item da cesta é uma TAG DE INDEXADOR (CDI, IPCA, LCI…), não um ticker:
  // mesma aritmética de pesos, outro tipo de item — e outra lista de sugestões.
  const isRF = cls === RENDA_FIXA;
  const indexerLabels = useLabels("indexer");
  const indexers = useIndexers();
  const [newTicker, setNewTicker] = useState("");

  const label = CLASS_LABEL[cls] ?? cls;
  const suggestions = isRF
    ? (indexerLabels.data ?? [])
        .map((l) => l.code)
        .filter((code) => !rows.some((r) => r.ticker === code))
    : (watchlist.data?.items ?? [])
        .filter((i) => i.asset_class === cls && i.valid === 1)
        .map((i) => i.ticker)
        .filter((t) => !rows.some((r) => r.ticker === t));

  const total = sumPct(rows);
  const state = sumState(rows);
  const ok = state === "ok";
  const dirty =
    rows.length !== Object.keys(saved).length ||
    rows.some((r) => {
      const s = saved[r.ticker];
      const savedW = typeof s === "number" ? s : (s?.weight ?? -1);
      const savedAlso = typeof s === "object" && s !== null ? s.also : undefined;
      return (
        Math.abs(savedW * 100 - r.pct) > 0.001 ||
        JSON.stringify(r.also ?? []) !== JSON.stringify(savedAlso ?? [])
      );
    });

  const addRow = () => {
    const t = newTicker.trim().toUpperCase();
    if (!t || rows.some((r) => r.ticker === t)) return;
    onChange([...rows, { ticker: t, pct: 0 }]); // entra com 0%: o peso é decisão consciente
    setNewTicker("");
  };

  /** Semeia a composição com os pesos ATUAIS da carteira — ponto de partida honesto para
   *  quem já investe: começa de onde está e ajusta, em vez de digitar do zero.
   *  Em renda fixa a "posição atual" é o valor por indexador (contas + ativos atribuídos). */
  const seedFromPortfolio = () => {
    const atual = isRF
      ? (indexers.data?.items ?? [])
          .filter((i) => i.value > 0)
          .map((i) => ({ ticker: i.code, value: i.value }))
      : (portfolio.data?.positions ?? [])
          .filter((p) => p.asset_class === cls)
          .map((p) => ({ ticker: p.ticker, value: p.value }));
    const seeded = fromCurrentValues(atual);
    if (seeded.length) onChange(seeded);
  };

  const save = () => {
    const basket = Object.fromEntries(
      rows
        .filter((r) => r.ticker.trim())
        .map((r) => [
          r.ticker,
          r.also?.length ? { weight: (r.pct || 0) / 100, also: r.also } : (r.pct || 0) / 100,
        ]),
    );
    savePrefs.mutate(
      { class_targets: { ...(preferences.data?.class_targets ?? {}), [cls]: basket } },
      { onSuccess: onSaved },
    );
  };

  return (
    <div className="basket-editor-body">
      <p className="muted">
        O peso é dentro de {label}: some 100% aqui e a fatia de {label} continua sendo a meta da
        classe. O gráfico no topo mostra quanto isso vale sobre a carteira inteira.
        {isRF && " Aqui os itens são indexadores, e a compra é feita fora do app."}
      </p>

      <div className="basket-rows">
        {rows.map((r, idx) => (
          <WeightRow
            key={r.ticker}
            row={r}
            label={label}
            state={state}
            snap={snapPointFor(rows, idx)}
            onChange={(pct) => onChange(rows.map((x, i) => (i === idx ? { ...x, pct } : x)))}
            onAlsoChange={(also) => onChange(rows.map((x, i) => (i === idx ? { ...x, also } : x)))}
            onRemove={() => onChange(rows.filter((_, i) => i !== idx))}
          />
        ))}
        {rows.length === 0 && (
          <p className="muted">
            {isRF ? "Nenhum indexador" : "Nenhum ativo"}. Adicione o primeiro abaixo.
          </p>
        )}
      </div>

      <div className="basket-add">
        <input
          list={`basket-tickers-${cls}`}
          inputMode="text"
          placeholder={isRF ? "Indexador (ex.: CDI)" : "Ticker (ex.: PETR4)"}
          value={newTicker}
          aria-label={
            isRF
              ? `Indexador para adicionar à carteira alvo de ${label}`
              : `Ticker para adicionar à carteira alvo de ${label}`
          }
          onChange={(e) => setNewTicker(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              addRow();
            }
          }}
        />
        <datalist id={`basket-tickers-${cls}`}>
          {suggestions.map((t) => (
            <option key={t} value={t} />
          ))}
        </datalist>
        <button type="button" className="link-button" onClick={addRow} disabled={!newTicker.trim()}>
          adicionar
        </button>
      </div>

      {rows.length > 0 && (
        <div className={`basket-sum ${SUM_CLASS[state]}`}>
          <span className="basket-sum-value">soma: {num(total)}%</span>
          <span className="basket-sum-note">
            {state === "ok" ? (
              <>
                <Icon name="check" size={14} className="icon-inline" /> fechado
              </>
            ) : state === "over" ? (
              `passou ${num(round2(total - 100))} p.p.; precisa fechar em 100%`
            ) : (
              `faltam ${num(round2(100 - total))} p.p.; precisa fechar em 100%`
            )}
          </span>
          {!ok && (
            <button
              type="button"
              className="link-button"
              onClick={() => onChange(scaleTo100(rows))}
            >
              Ajustar para 100%
            </button>
          )}
        </div>
      )}

      <div className="basket-tools">
        <button type="button" className="link-button" onClick={seedFromPortfolio}>
          {isRF ? "Usar saldos atuais" : "Usar pesos atuais"}
        </button>
        <button
          type="button"
          className="link-button"
          onClick={() => onChange(distributeEvenly(rows))}
          disabled={rows.length === 0}
        >
          Dividir igualmente
        </button>
      </div>

      <button
        type="button"
        className="primary"
        onClick={save}
        disabled={savePrefs.isPending || (rows.length > 0 && !ok) || !dirty}
      >
        {savePrefs.isPending
          ? "Salvando…"
          : rows.length === 0 && Object.keys(saved).length > 0
            ? "Salvar (remove a composição)"
            : `Salvar composição de ${label}`}
      </button>
      <MutationError error={savePrefs.error} acao={`salvar a composição de ${label}`} />
    </div>
  );
}

/** Metas de alocação POR CLASSE (a fatia de cada tipo na carteira inteira). */
function ClassTargetsEditor({
  pct,
  onChange,
  onSaved,
  dirty,
}: {
  pct: Record<string, number>;
  onChange: (pct: Record<string, number>) => void;
  onSaved: () => void;
  /** Há mudança não salva: sem ela, o botão (agora primário) fica apagado. */
  dirty: boolean;
}) {
  const savePrefs = useSavePreferences();
  const rows: Row[] = ALLOCATION_CLASSES.map((c) => ({ ticker: c, pct: pct[c] ?? 0 }));
  const total = sumPct(rows);
  const state = sumState(rows);

  return (
    <section className="card target-classes">
      <h2>Metas por classe</h2>
      <div className="adv-row">
        {ALLOCATION_CLASSES.map((cls) => (
          <label className="field" key={cls}>
            <span>{CLASS_LABEL[cls]}</span>
            {/* Com a unidade ao lado, como o editor de pesos logo abaixo. */}
            <span className="pct-input">
              <input
                type="number"
                inputMode="decimal"
                min={0}
                max={100}
                step={1}
                value={pct[cls] ?? 0}
                onChange={(e) => onChange({ ...pct, [cls]: round2(Number(e.target.value)) })}
              />
              <span aria-hidden="true">%</span>
            </span>
          </label>
        ))}
      </div>
      <div className={`basket-sum ${SUM_CLASS[state]}`}>
        <span className="basket-sum-value">soma: {num(total)}%</span>
        <span className="basket-sum-note">
          {state === "ok" ? (
            <>
              <Icon name="check" size={14} className="icon-inline" /> fechado
            </>
          ) : (
            "precisa fechar em 100%"
          )}
        </span>
        {state !== "ok" && (
          <button
            type="button"
            className="link-button"
            onClick={() =>
              onChange(Object.fromEntries(scaleTo100(rows).map((r) => [r.ticker, r.pct])))
            }
          >
            Ajustar para 100%
          </button>
        )}
      </div>
      {/* Botão de verdade: é a ação que muda tudo o que o Plantar calcula, e era um link
          de texto com o mesmo peso de "Ver lançamentos". */}
      <button
        type="button"
        className="primary"
        disabled={state !== "ok" || savePrefs.isPending || !dirty}
        onClick={() =>
          savePrefs.mutate(
            { targets: Object.fromEntries(rows.map((r) => [r.ticker, r.pct / 100])) },
            { onSuccess: onSaved },
          )
        }
      >
        {savePrefs.isPending ? "Salvando" : "Salvar metas"}
      </button>
      <MutationError error={savePrefs.error} acao="salvar as metas por classe" />
    </section>
  );
}

export function TargetPortfolioPage() {
  const preferences = usePreferences();
  const { hash } = useLocation();
  const [open, setOpen] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);

  // Rascunhos vivem AQUI (e não em cada editor) porque o gráfico do topo precisa mostrar
  // a edição antes de salvar. `null` = ainda não editado nesta sessão: segue o servidor.
  const [classPct, setClassPct] = useState<Record<string, number> | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Row[]>>({});

  const prefs = preferences.data;
  const savedBaskets = useMemo(() => prefs?.class_targets ?? {}, [prefs]);

  const savedClassPct = useMemo(
    () =>
      Object.fromEntries(
        ALLOCATION_CLASSES.map((c) => [c, round2((prefs?.targets?.[c] ?? 0) * 100)]),
      ),
    [prefs],
  );

  const savedRows = useCallback(
    (cls: string): Row[] =>
      Object.entries(savedBaskets[cls] ?? {}).map(([ticker, entry]) => ({
        ticker,
        pct: round2((typeof entry === "number" ? entry : entry.weight) * 100),
        also: typeof entry === "object" && entry !== null ? entry.also : undefined,
      })),
    [savedBaskets],
  );

  // Deep-link /alvo#FII abre a classe já expandida (vem dos avisos do plano).
  useEffect(() => {
    const cls = hash.replace("#", "").toUpperCase();
    if (ALLOCATION_CLASSES.includes(cls as never)) setOpen(cls);
  }, [hash]);

  const effectivePct = classPct ?? savedClassPct;
  const rowsOf = (cls: string): Row[] => drafts[cls] ?? savedRows(cls);

  /** Depois de salvar, o rascunho daquela classe é descartado: o servidor volta a mandar. */
  const onSavedClass = (cls?: string) => {
    setSavedAt(Date.now());
    if (cls) {
      setDrafts((d) => {
        const { [cls]: _discarded, ...rest } = d;
        return rest;
      });
    } else {
      setClassPct(null);
    }
  };

  // Ordem de LEITURA: o que pesa mais vem antes. Derivada do valor SALVO, e não do
  // rascunho — ordenar pelo que está sendo digitado faria a barra pular embaixo do dedo a
  // cada dígito. Reordena só ao salvar. O gráfico e a lista abaixo usam a MESMA ordem.
  const readOrder = useMemo(
    () => byWeightDesc(ALLOCATION_CLASSES, (c) => savedClassPct[c] ?? 0),
    [savedClassPct],
  );

  const chartData = readOrder.map((cls) => ({
    cls,
    classPct: effectivePct[cls] ?? 0,
    rows: rowsOf(cls),
  }));

  return (
    <main className="page">
      <SavedToast show={savedAt} message="Carteira alvo salva." />
      <h1 className="page-title">Carteira alvo</h1>
      <p className="link-row">
        <Link to="/plano">Plantar →</Link>
      </p>

      {preferences.isLoading && <Skeleton blocks={["lg", "md", "sm", "sm"]} />}

      {/* Sem isto a tela ficava com título, um link e NADA — uma página em branco que
          parecia carteira não configurada. */}
      {preferences.isError && (
        <div className="banner banner-error" role="alert">
          <Icon name="alert" size={15} />{" "}
          {preferences.error instanceof ApiError
            ? preferences.error.userMessage
            : "Não foi possível carregar a carteira alvo."}{" "}
          <button className="link-button" onClick={() => preferences.refetch()}>
            Tentar de novo
          </button>
        </div>
      )}

      {prefs && (
        <>
          {/* Desktop: a distribuição e as metas à esquerda, a composição de cada classe à
              direita — mexer num peso e ver a barra mudar sem rolar a tela. */}
          <div className="target-layout">
            <div className="target-layout-side">
              <TargetPortfolioChart classes={chartData} />

              <ClassTargetsEditor
                pct={effectivePct}
                onChange={setClassPct}
                onSaved={() => onSavedClass()}
                dirty={classPct != null}
              />
            </div>
            <div className="target-layout-main">
              <h2 className="section-title">Composição de cada classe</h2>
              <ul className="cards">
                {readOrder.map((cls) => {
                  const rows = rowsOf(cls);
                  const n = rows.length;
                  const sum = sumPct(rows);
                  const isOpen = open === cls;
                  const closed = Math.abs(sum - 100) <= 0.1;
                  return (
                    <li className="card" key={cls} id={cls}>
                      <button
                        className="basket-head"
                        onClick={() => setOpen(isOpen ? null : cls)}
                        aria-expanded={isOpen}
                      >
                        <span className="card-id">
                          <span className="card-ticker">{CLASS_LABEL[cls]}</span>
                          <span className="card-name">
                            {n > 0 ? (
                              <>
                                {`${n} ativo${n > 1 ? "s" : ""} · soma ${num(sum)}% `}
                                <Icon
                                  name={closed ? "check" : "alert"}
                                  size={13}
                                  className="icon-inline"
                                />
                                <span className="sr-only">
                                  {closed ? "fechada" : "não fecha em 100%"}
                                </span>
                              </>
                            ) : (
                              "sem composição"
                            )}
                          </span>
                        </span>
                        <span className="card-toggle">
                          <Icon name="chevron" size={16} />
                        </span>
                      </button>
                      {isOpen && (
                        <BasketEditor
                          cls={cls}
                          rows={rows}
                          saved={savedBaskets[cls] ?? {}}
                          onChange={(next) => setDrafts((d) => ({ ...d, [cls]: next }))}
                          onSaved={() => onSavedClass(cls)}
                        />
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        </>
      )}
    </main>
  );
}
