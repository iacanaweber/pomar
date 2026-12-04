import { useRef, useState, type ChangeEvent } from "react";
import { usePensionImport } from "../../api/queries";
import type { PensionImportReport } from "../../types";
import { Icon } from "../../components/Icon";
import { MutationError } from "../../components/MutationError";

/** Importar um extrato já capturado (o JSON `pomar-pension/1` de previdencia/README.md).
 *
 *  Duas etapas, sempre: o arquivo vai primeiro em `dry_run`, a tela mostra o que entraria
 *  e o que não confere, e só a confirmação grava. Reimportar o mesmo extrato não duplica,
 *  então errar o arquivo custa no máximo um relatório de "nada novo". */
export function ImportButton() {
  const input = useRef<HTMLInputElement>(null);
  const imp = usePensionImport();
  const [doc, setDoc] = useState<unknown>(null);
  const [nome, setNome] = useState("");
  const [previa, setPrevia] = useState<PensionImportReport | null>(null);
  const [feito, setFeito] = useState<PensionImportReport | null>(null);
  const [erroArquivo, setErroArquivo] = useState<string | null>(null);

  const limpar = () => {
    setDoc(null);
    setPrevia(null);
    setNome("");
    if (input.current) input.current.value = "";
  };

  const escolher = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setFeito(null);
    setErroArquivo(null);
    try {
      const lido = JSON.parse(await f.text());
      setDoc(lido);
      setNome(f.name);
      imp.mutate({ doc: lido, dryRun: true }, { onSuccess: setPrevia });
    } catch {
      setErroArquivo(`${f.name} não é um JSON válido.`);
      limpar();
    }
  };

  const confirmar = () =>
    imp.mutate(
      { doc, dryRun: false },
      {
        onSuccess: (r) => {
          setFeito(r);
          limpar();
        },
      },
    );

  return (
    <div className="prev-import">
      <input
        ref={input}
        type="file"
        accept="application/json,.json"
        className="sr-only"
        onChange={escolher}
        aria-label="Arquivo do extrato (.json)"
      />
      {!previa && (
        <button
          type="button"
          className="primary"
          disabled={imp.isPending}
          onClick={() => input.current?.click()}
        >
          {imp.isPending ? "Conferindo" : "Importar extrato (.json)"}
        </button>
      )}
      {erroArquivo && (
        <p className="mutation-error" role="alert">
          <Icon name="alert" size={14} /> {erroArquivo}
        </p>
      )}
      <MutationError error={imp.error} acao="importar o extrato" />

      {previa && (
        <div className="card prev-import-report" role="status">
          <p className="flush">
            <strong>{nome}</strong>
          </p>
          {previa.ok ? (
            <p className="flush">
              Confere. Entrariam {previa.movements.new} movimento(s) e {previa.balances.new}{" "}
              saldo(s)
              {previa.movements.duplicate + previa.balances.duplicate > 0 &&
                `; ${previa.movements.duplicate + previa.balances.duplicate} já estavam lá`}
              {previa.account_created ? ", numa conta nova." : "."}
            </p>
          ) : (
            <>
              <p className="flush">Não confere; nada foi gravado:</p>
              <ul className="prev-import-list">
                {previa.errors.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            </>
          )}
          {previa.warnings.length > 0 && (
            <ul className="prev-import-list muted">
              {previa.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}
          <div className="prev-import-actions">
            {previa.ok && (
              <button
                type="button"
                className="primary"
                disabled={imp.isPending}
                onClick={confirmar}
              >
                {imp.isPending ? "Importando" : "Importar"}
              </button>
            )}
            <button type="button" className="link-button" onClick={limpar}>
              {previa.ok ? "Cancelar" : "Fechar"}
            </button>
          </div>
        </div>
      )}

      {feito && (
        <p className="muted flush" role="status">
          <Icon name="check" size={14} className="icon-inline" /> Importado: {feito.movements.new}{" "}
          movimento(s) e {feito.balances.new} saldo(s) novos.
        </p>
      )}
    </div>
  );
}
