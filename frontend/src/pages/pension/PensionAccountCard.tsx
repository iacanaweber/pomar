import { useState, type FormEvent } from "react";
import {
  useAddPensionEntry,
  useDeletePensionEntry,
  useDeletePensionStatement,
  usePensionEntries,
  useUpdatePensionAccount,
  useUpdatePensionFund,
} from "../../api/queries";
import type { PensionAccount, PensionFund, PensionOrigin } from "../../types";
import {
  brToISO,
  isoToBR,
  money,
  monthBR,
  num,
  parseBRL,
  pct,
  signedPct,
  todayBR,
} from "../../lib/format";
import { ORIGINS, ORIGIN_LABEL, sumOrigins } from "../../lib/pension";
import { ConfirmButton } from "../../components/ConfirmButton";
import { Icon } from "../../components/Icon";
import { MutationError } from "../../components/MutationError";
import { Tooltip } from "../../components/Tooltip";
import { Swatch } from "./StackedArea";

const FONTE_COTA: Record<PensionFund["quota_source"], string> = {
  cvm: "cota da CVM",
  statement: "cota do extrato",
  estimated: "cota estimada a partir de",
  none: "sem cota",
};

const FONTE_EXTRATO: Record<string, string> = {
  santander_pdf: "PDF Santander",
  itau_html: "HTML Itaú",
  manual: "manual",
  other: "outro",
};

const REGIME: Record<string, string> = {
  progressivo: "tabela progressiva",
  regressivo: "tabela regressiva",
};

/** Percentual da escada: "3", "2,5". */
const pp = (v: number) => num(v, Number.isInteger(v) ? 0 : 1);

/** Fração digitada como porcentagem: "1,5" -> 0.015. */
const deCampoPct = (t: string) => parseBRL(t) / 100;

export function PensionAccountCard({
  account,
  color,
}: {
  account: PensionAccount;
  /** A cor fixa da conta, a mesma dos gráficos "por conta". */
  color?: string;
}) {
  const [aberto, setAberto] = useState<null | "editar" | "saldo" | "aporte" | "lancamentos">(null);
  const alternar = (k: typeof aberto) => setAberto((v) => (v === k ? null : k));
  const antes = sumOrigins(account.opening);

  return (
    <li className="card prev-account">
      <div className="reserve-card-head">
        <div className="card-id">
          <span className="card-ticker">
            {color && <Swatch color={color} />} {account.name}
          </span>
          <span className="card-name">
            {[
              account.institution,
              account.plan_type,
              account.tax_regime && REGIME[account.tax_regime],
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </div>
        <strong className="reserve-balance">{money(account.value)}</strong>
      </div>

      <div className="prev-account-body">
        <dl className="prev-metrics">
          {ORIGINS.filter((o) => account.contributed[o] > 0).map((o) => (
            <div key={o}>
              <dt>{ORIGIN_LABEL[o]}</dt>
              <dd>{money(account.contributed[o])}</dd>
            </div>
          ))}
          {antes > 0.005 && (
            <div>
              <dt>Antes do 1º extrato</dt>
              <dd>{money(antes)}</dd>
            </div>
          )}
          <div>
            <dt>Rendimento</dt>
            <dd className={account.returns >= 0 ? "perf-up" : "perf-down"}>
              {money(account.returns)}
            </dd>
          </div>
          <div>
            <dt>Entra por mês</dt>
            <dd>{money(sumOrigins(account.monthly))}</dd>
          </div>
          <div>
            <dt>Saída prevista</dt>
            <dd>{account.retirement_date ? isoToBR(account.retirement_date) : "não informada"}</dd>
          </div>
          {account.income_factor != null && (
            <div>
              <dt>
                <Tooltip metricKey="fator_renda">
                  <span>Fator de renda</span>
                </Tooltip>
              </dt>
              <dd>{num(account.income_factor, 8)}</dd>
            </div>
          )}
        </dl>

        <p className="muted fine-print flush">
          {[
            account.tracked_since && `Acompanhada desde ${isoToBR(account.tracked_since)}`,
            account.data_until && `último dado ${isoToBR(account.data_until)}`,
            antes > 0.005 &&
              `${money(antes)} entraram antes do 1º extrato: aportes e rendimento de antes dele, que o extrato não separa`,
          ]
            .filter(Boolean)
            .join(" · ")}
          .
          {account.projected_contributions > 0 &&
            ` Inclui ${money(account.projected_contributions)} de aportes previstos desde o último extrato.`}
          {account.inferred_origin &&
            " Parte dos aportes não diz de quem é e foi rateada pelo saldo do fundo."}
        </p>

        <ul className="prev-funds">
          {account.funds.map((f) => (
            <FundRow key={f.id} fund={f} />
          ))}
        </ul>

        <GrowthControl account={account} />
        <LadderControl account={account} />

        <div className="prev-actions">
          <button
            className="link-button"
            aria-expanded={aberto === "saldo"}
            onClick={() => alternar("saldo")}
          >
            Informar saldo
          </button>
          <button
            className="link-button"
            aria-expanded={aberto === "aporte"}
            onClick={() => alternar("aporte")}
          >
            Lançar contribuição
          </button>
          <button
            className="link-button"
            aria-expanded={aberto === "lancamentos"}
            onClick={() => alternar("lancamentos")}
          >
            <Icon name="chevron" size={14} /> Lançamentos e extratos
          </button>
          <button
            className="link-button"
            aria-expanded={aberto === "editar"}
            onClick={() => alternar("editar")}
          >
            <Icon name="pencil" size={14} /> Dados do plano
          </button>
        </div>

        {aberto === "saldo" && (
          <EntryForm account={account} tipo="balance" onDone={() => setAberto(null)} />
        )}
        {aberto === "aporte" && (
          <EntryForm account={account} tipo="movement" onDone={() => setAberto(null)} />
        )}
        {aberto === "editar" && <EditForm account={account} onDone={() => setAberto(null)} />}
        {aberto === "lancamentos" && <EntriesAndStatements account={account} />}
      </div>
    </li>
  );
}

function FundRow({ fund }: { fund: PensionFund }) {
  const upd = useUpdatePensionFund();
  const [cnpj, setCnpj] = useState("");
  const [editando, setEditando] = useState(false);
  return (
    <li className="prev-fund">
      <div className="prev-fund-head">
        <span className="prev-fund-name">{fund.name}</span>
        <strong>{money(fund.value)}</strong>
      </div>
      <span className="muted fine-print">
        {fund.quota != null &&
          `${FONTE_COTA[fund.quota_source]} ${fund.quota_date ? isoToBR(fund.quota_date) : ""}: ${num(
            fund.quota,
            6,
          )}`}
        {fund.return_12m != null && (
          <>
            {" · "}12 meses {signedPct(fund.return_12m)}
            {fund.pct_cdi != null && ` (${pct(fund.pct_cdi, 0)} do CDI)`}
            {fund.return_12m_source === "statement" && ", pelo extrato"}
          </>
        )}
        {fund.admin_fee != null && ` · taxa de administração ${pct(fund.admin_fee, 2)} a.a.`}
        {!fund.cnpj && !editando && (
          <>
            {" · "}
            <button className="link-button prev-inline-link" onClick={() => setEditando(true)}>
              informar CNPJ
            </button>
          </>
        )}
      </span>
      {editando && (
        <form
          className="prev-cnpj"
          onSubmit={(e) => {
            e.preventDefault();
            upd.mutate({ id: fund.id, body: { cnpj } }, { onSuccess: () => setEditando(false) });
          }}
        >
          <label className="field">
            <span>CNPJ do fundo (liga a cota diária da CVM)</span>
            <input
              inputMode="numeric"
              placeholder="00.000.000/0000-00"
              value={cnpj}
              onChange={(e) => setCnpj(e.target.value)}
            />
          </label>
          <button className="primary" type="submit" disabled={upd.isPending || !cnpj.trim()}>
            Salvar
          </button>
          <button className="link-button" type="button" onClick={() => setEditando(false)}>
            Cancelar
          </button>
          <MutationError error={upd.error} acao="salvar o CNPJ" />
        </form>
      )}
    </li>
  );
}

function GrowthControl({ account }: { account: PensionAccount }) {
  const upd = useUpdatePensionAccount();
  const g = account.growth;
  const [texto, setTexto] = useState(g.custom != null ? num(g.custom * 100, 1) : "");
  // O campo só aparece com "Outro" escolhido: aberto o tempo todo, ele pré-preenchido
  // parecia ser o valor em uso.
  const [editando, setEditando] = useState(false);
  const valor = deCampoPct(texto);
  const valido = texto.trim() !== "" && Number.isFinite(valor) && Math.abs(valor) < 0.2;
  const modo = (mode: "auto" | "zero" | "custom") =>
    upd.mutate(
      {
        id: account.id,
        body:
          mode === "custom" ? { growth_mode: mode, growth_custom: valor } : { growth_mode: mode },
      },
      { onSuccess: () => setEditando(false) },
    );
  const campoAberto = editando || g.mode === "custom";

  return (
    // Recolhido atrás de um toque, com o que está em uso no resumo: a página tinha ~6 telas
    // (escolha do usuário na revisão de 2026-12). Nada some; abre onde estava.
    <details className="prev-growth prev-fold">
      <summary>
        <span className="prev-fold-title">
          <Icon name="chevron" size={14} />
          <h4>Crescimento dos aportes</h4>
        </span>
        <span className="muted prev-fold-sub">
          em uso: {g.used === 0 ? "só a inflação" : `${signedPct(g.used)} ao ano`}
        </span>
      </summary>
      <p className="flush">
        <Tooltip metricKey="prev_crescimento">
          <span>Como o crescimento é medido</span>
        </Tooltip>
      </p>
      {g.reajustes.length > 0 ? (
        <ul className="prev-reajustes">
          {g.reajustes.map((r) => (
            <li key={r.month}>
              <span>{isoToBR(`${r.month}-01`).slice(3)}</span> {money(r.before)} → {money(r.after)}{" "}
              <strong>{signedPct(r.pct)}</strong>
              {r.real != null && !r.rate_change && (
                <span className="muted"> ({signedPct(r.real)} acima do IPCA)</span>
              )}
              {r.rate_change && (
                <span className="muted"> · parece mudança de percentual; fica fora da conta</span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted flush">Nenhum reajuste nos aportes registrados.</p>
      )}
      <div className="seg flush" role="group" aria-label="Crescimento usado na projeção">
        {(
          [
            ["auto", "Automático"],
            ["zero", "Só inflação"],
            ["custom", "Outro"],
          ] as const
        ).map(([m, rot]) => (
          <button
            key={m}
            type="button"
            aria-pressed={g.mode === m}
            className={`seg-btn ${g.mode === m ? "seg-on" : ""}`}
            disabled={upd.isPending}
            onClick={() => (m === "custom" && !valido ? setEditando(true) : modo(m))}
          >
            {rot}
          </button>
        ))}
      </div>
      {campoAberto && (
        <form
          className="prev-cnpj"
          onSubmit={(e) => {
            e.preventDefault();
            if (valido) modo("custom");
          }}
        >
          <label className="field prev-growth-field">
            <span>% ao ano acima da inflação</span>
            <div className="money">
              <input
                inputMode="decimal"
                placeholder="ex.: 1,0"
                value={texto}
                onChange={(e) => setTexto(e.target.value)}
                aria-invalid={texto.trim() !== "" && !valido}
              />
              <span>%</span>
            </div>
          </label>
          <button className="primary" type="submit" disabled={upd.isPending || !valido}>
            Usar
          </button>
        </form>
      )}
      <p className="muted fine-print flush">
        Usando <strong>{signedPct(g.used)}</strong> ao ano: {g.reason}.
        {g.inferred != null && g.mode !== "auto" && ` O medido é ${signedPct(g.inferred)}.`}
        {g.inferred != null &&
          g.mode === "auto" &&
          g.used === 0 &&
          ` O medido até agora é ${signedPct(g.inferred)}.`}
      </p>
      <MutationError error={upd.error} acao="salvar o crescimento" />
    </details>
  );
}

/** "mm/aaaa" -> "aaaa-mm", ou null. */
function mesISO(t: string): string | null {
  const m = /^\s*(\d{1,2})\/(\d{4})\s*$/.exec(t);
  if (!m || Number(m[1]) < 1 || Number(m[1]) > 12) return null;
  return `${m[2]}-${m[1].padStart(2, "0")}`;
}

const mesCampo = (iso: string) => `${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

/** A escada do percentual de contribuição: há plano em que ele sobe sozinho todo ano (de
 *  1 em 1 p.p. até 8% do salário, por exemplo) e a empresa acompanha. Com ela, o aporte
 *  previsto e o projetado sobem em cada degrau. */
function LadderControl({ account }: { account: PensionAccount }) {
  const upd = useUpdatePensionAccount();
  const l = account.ladder;
  const [editando, setEditando] = useState(false);
  const hoje = new Date();
  const mesHoje = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, "0")}`;
  const [rate, setRate] = useState(l ? pp(l.rate) : "");
  const [since, setSince] = useState(mesCampo(l?.since ?? mesHoje));
  const [step, setStep] = useState(l ? pp(l.step) : "1");
  const [cap, setCap] = useState(l ? pp(l.cap) : "");
  const r = parseBRL(rate);
  const st = parseBRL(step);
  const c = parseBRL(cap);
  const sinceIso = mesISO(since);
  const valido = r > 0 && r <= 100 && st >= 0 && st <= 20 && c >= r && c <= 100 && sinceIso != null;
  const ultimo = l?.steps.length ? l.steps[l.steps.length - 1] : null;

  return (
    <details className="prev-growth prev-ladder prev-fold">
      <summary>
        <span className="prev-fold-title">
          <Icon name="chevron" size={14} />
          <h4>Escada do percentual</h4>
        </span>
        <span className="muted prev-fold-sub">{l ? `hoje em ${pp(l.now)}%` : "sem escada"}</span>
      </summary>
      {l ? (
        <p className="flush">
          <strong>{pp(l.now)}%</strong> do salário hoje
          {l.step > 0 && l.now < l.cap ? (
            <>
              , +{pp(l.step)} p.p. por ano até {pp(l.cap)}%
              {ultimo && ` (em ${monthBR(ultimo.month)})`}
            </>
          ) : (
            ", no teto"
          )}
          . O aporte da empresa sobe junto.
          {l.data_rate != null && l.data_rate < l.now && l.data_month && (
            <span className="muted">
              {" "}
              O último aporte do extrato ({monthBR(l.data_month)}) ainda saiu a {pp(l.data_rate)}%;
              os previstos e a projeção já usam {pp(l.now)}%.
            </span>
          )}
        </p>
      ) : (
        <p className="muted flush">
          Sem escada: a projeção supõe o percentual de hoje até a saída.
        </p>
      )}
      <div className="prev-actions">
        <button
          type="button"
          className="link-button"
          aria-expanded={editando}
          onClick={() => setEditando((v) => !v)}
        >
          <Icon name="pencil" size={14} /> {l ? "Editar a escada" : "O percentual sobe todo ano?"}
        </button>
        {l && (
          <ConfirmButton
            rotulo="Tirar a escada"
            pergunta="Tirar a escada?"
            disabled={upd.isPending}
            onConfirm={() => upd.mutate({ id: account.id, body: { ladder: null } })}
          />
        )}
      </div>
      {editando && (
        <form
          className="advanced"
          onSubmit={(e) => {
            e.preventDefault();
            if (!valido || !sinceIso) return;
            upd.mutate(
              {
                id: account.id,
                body: { ladder: { rate: r, since: sinceIso, step: st, cap: c } },
              },
              { onSuccess: () => setEditando(false) },
            );
          }}
        >
          <div className="adv-row">
            <label className="field">
              <span>Percentual hoje</span>
              <div className="money">
                <input
                  inputMode="decimal"
                  placeholder="ex.: 3"
                  value={rate}
                  onChange={(e) => setRate(e.target.value)}
                />
                <span>%</span>
              </div>
            </label>
            <label className="field">
              <span>Vale desde</span>
              <input
                inputMode="numeric"
                placeholder="mm/aaaa"
                maxLength={7}
                value={since}
                onChange={(e) => setSince(e.target.value)}
                aria-invalid={since.trim() !== "" && sinceIso == null}
              />
            </label>
            <label className="field">
              <span>Sobe por ano</span>
              <div className="money">
                <input
                  inputMode="decimal"
                  placeholder="ex.: 1"
                  value={step}
                  onChange={(e) => setStep(e.target.value)}
                />
                <span>p.p.</span>
              </div>
            </label>
            <label className="field">
              <span>Até</span>
              <div className="money">
                <input
                  inputMode="decimal"
                  placeholder="ex.: 8"
                  value={cap}
                  onChange={(e) => setCap(e.target.value)}
                />
                <span>%</span>
              </div>
            </label>
          </div>
          <p className="note-desc flush-top">
            O degrau vem no mesmo mês todo ano, a partir do "vale desde". Se o extrato ainda mostra
            o percentual anterior, o Pomar percebe e escala o aporte daí em diante.
          </p>
          <button className="primary" type="submit" disabled={upd.isPending || !valido}>
            Salvar
          </button>
        </form>
      )}
      <MutationError error={upd.error} acao="salvar a escada" />
    </details>
  );
}

function EntryForm({
  account,
  tipo,
  onDone,
}: {
  account: PensionAccount;
  tipo: "balance" | "movement";
  onDone: () => void;
}) {
  const add = useAddPensionEntry();
  const [fundo, setFundo] = useState(account.funds[0]?.id ?? 0);
  const [origem, setOrigem] = useState<PensionOrigin>("employee");
  const [valor, setValor] = useState("");
  const [cota, setCota] = useState("");
  const [data, setData] = useState(todayBR());
  const iso = brToISO(data);
  const v = parseBRL(valor);
  const ok =
    Number.isFinite(v) && (tipo === "balance" ? v >= 0 : v > 0) && valor.trim() !== "" && !!iso;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ok || !iso) return;
    const c = cota.trim() ? parseBRL(cota) : null;
    const done = { onSuccess: () => onDone() };
    if (tipo === "balance")
      add.mutate(
        {
          type: "balance",
          fundId: fundo,
          body: { origin: origem, date: iso, amount: v, quota: c },
        },
        done,
      );
    else
      add.mutate(
        {
          type: "movement",
          fundId: fundo,
          body: { origin: origem, date: iso, amount: v, kind: "contribution" },
        },
        done,
      );
  };

  return (
    <form className="advanced" onSubmit={submit}>
      <div className="adv-row">
        {account.funds.length > 1 && (
          <label className="field">
            <span>Fundo</span>
            <select value={fundo} onChange={(e) => setFundo(Number(e.target.value))}>
              {account.funds.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="field">
          <span>De quem</span>
          <select value={origem} onChange={(e) => setOrigem(e.target.value as PensionOrigin)}>
            {ORIGINS.map((o) => (
              <option key={o} value={o}>
                {ORIGIN_LABEL[o]}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>{tipo === "balance" ? "Saldo (R$)" : "Valor (R$)"}</span>
          <input
            inputMode="decimal"
            placeholder="ex.: 1.000,00"
            value={valor}
            onChange={(e) => setValor(e.target.value)}
          />
        </label>
        {tipo === "balance" && (
          <label className="field">
            <span>Cota do dia (opcional)</span>
            <input
              inputMode="decimal"
              placeholder="ex.: 21,214698"
              value={cota}
              onChange={(e) => setCota(e.target.value)}
            />
          </label>
        )}
        <label className="field">
          <span>Data</span>
          <input
            inputMode="numeric"
            placeholder="dd/mm/aaaa"
            maxLength={10}
            value={data}
            onChange={(e) => setData(e.target.value)}
          />
          {data.trim() !== "" && !iso && (
            <span className="field-error">Use o formato dd/mm/aaaa.</span>
          )}
        </label>
      </div>
      <p className="note-desc flush-top">
        {tipo === "balance"
          ? "Saldo do dia, de uma origem. Vira a nova âncora do valor: o que mudou desde a anterior é rendimento."
          : "Dinheiro novo entrando. Da empresa também é aporte, não rendimento."}
      </p>
      <MutationError error={add.error} acao="salvar o lançamento" />
      <button className="primary" type="submit" disabled={add.isPending || !ok}>
        {add.isPending ? "Salvando" : "Salvar"}
      </button>
    </form>
  );
}

function EditForm({ account, onDone }: { account: PensionAccount; onDone: () => void }) {
  const upd = useUpdatePensionAccount();
  const [nome, setNome] = useState(account.name);
  const [saida, setSaida] = useState(
    account.retirement_date ? isoToBR(account.retirement_date) : "",
  );
  const [fator, setFator] = useState(
    account.income_factor != null ? num(account.income_factor, 8) : "",
  );
  const saidaIso = saida.trim() ? brToISO(saida) : null;
  const fatorNum = fator.trim() ? parseBRL(fator) : null;
  const invalido =
    !nome.trim() ||
    (saida.trim() !== "" && !saidaIso) ||
    (fatorNum != null && !(fatorNum > 0 && fatorNum < 1));

  return (
    <form
      className="advanced"
      onSubmit={(e) => {
        e.preventDefault();
        if (invalido) return;
        upd.mutate(
          {
            id: account.id,
            body: {
              name: nome.trim(),
              ...(saidaIso ? { retirement_date: saidaIso } : {}),
              ...(fatorNum != null ? { income_factor: fatorNum } : {}),
            },
          },
          { onSuccess: onDone },
        );
      }}
    >
      <div className="adv-row">
        <label className="field">
          <span>Nome</span>
          <input value={nome} onChange={(e) => setNome(e.target.value)} />
        </label>
        <label className="field">
          <span>Saída prevista</span>
          <input
            inputMode="numeric"
            placeholder="dd/mm/aaaa"
            maxLength={10}
            value={saida}
            onChange={(e) => setSaida(e.target.value)}
          />
        </label>
        <label className="field">
          <span>Fator de renda</span>
          <input
            inputMode="decimal"
            placeholder="ex.: 0,0031"
            value={fator}
            onChange={(e) => setFator(e.target.value)}
          />
        </label>
      </div>
      <p className="note-desc flush-top">
        Um extrato novo nunca sobrescreve o que você editou aqui.
      </p>
      <MutationError error={upd.error} acao="salvar os dados do plano" />
      <button className="primary" type="submit" disabled={upd.isPending || invalido}>
        Salvar
      </button>
    </form>
  );
}

function EntriesAndStatements({ account }: { account: PensionAccount }) {
  const entries = usePensionEntries(account.id, true);
  const del = useDeletePensionEntry();
  const delSt = useDeletePensionStatement();
  const manuais = (entries.data ?? []).filter((e) => e.manual);
  return (
    <div className="prev-entries">
      <h4>Extratos importados</h4>
      {account.statements.length === 0 ? (
        <p className="muted flush">Nenhum.</p>
      ) : (
        <ul className="reserve-entries">
          {account.statements.map((s) => (
            <li key={s.id} className="reserve-entry">
              <span className="reserve-entry-tag">{FONTE_EXTRATO[s.source] ?? s.source}</span>
              <span className="reserve-entry-date">
                {s.period_start ? `${isoToBR(s.period_start)} a ` : "até "}
                {isoToBR(s.period_end)}
              </span>
              <ConfirmButton
                className="link-button reserve-archive"
                rotulo={`Desfazer a importação do extrato até ${isoToBR(s.period_end)}`}
                pergunta="Desfazer a importação?"
                icone="trash"
                disabled={delSt.isPending}
                onConfirm={() => delSt.mutate(s.id)}
              />
            </li>
          ))}
        </ul>
      )}
      <MutationError error={delSt.error} acao="desfazer a importação" />

      <h4>Lançamentos manuais</h4>
      {manuais.length === 0 ? (
        <p className="muted flush">Nenhum.</p>
      ) : (
        <ul className="reserve-entries">
          {manuais.map((e) => (
            <li key={`${e.type}-${e.id}`} className="reserve-entry">
              <span className="reserve-entry-tag">
                {e.type === "balance" ? "saldo" : "aporte"} ·{" "}
                {ORIGIN_LABEL[e.origin as PensionOrigin] ?? e.origin}
              </span>
              <span className="reserve-entry-date">{isoToBR(e.date)}</span>
              <strong className="reserve-entry-amount">{money(e.amount)}</strong>
              <ConfirmButton
                className="link-button reserve-archive"
                rotulo={`Remover lançamento de ${isoToBR(e.date)}`}
                pergunta="Remover?"
                icone="trash"
                disabled={del.isPending}
                onConfirm={() => del.mutate({ type: e.type, id: e.id })}
              />
            </li>
          ))}
        </ul>
      )}
      <MutationError error={del.error} acao="remover o lançamento" />
    </div>
  );
}
