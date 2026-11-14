import { useEffect, useState } from "react";

const KEY = "pomar-perf-series";

function lerSalvas(): string[] | null {
  try {
    const bruto = localStorage.getItem(KEY);
    if (!bruto) return null;
    const v: unknown = JSON.parse(bruto);
    return Array.isArray(v) && v.every((c) => typeof c === "string") ? v : null;
  } catch {
    return null;
  }
}

/** As comparações ligadas na curva de rendimento, lembradas neste navegador.
 *
 *  Conveniência de quem olha, não dado: sem armazenamento (aba anônima, site bloqueado)
 *  a curva abre com o padrão e funciona igual. */
export function usePerfSeries(padrao: string[]) {
  const [on, setOn] = useState<string[]>(() => lerSalvas() ?? padrao);
  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(on));
    } catch {
      /* ignora armazenamento indisponível */
    }
  }, [on]);
  return [on, setOn] as const;
}
