import { useEffect, useRef, useState } from "react";

/** Largura do contêiner em px, acompanhando o redimensionamento.
 *
 *  É o que deixa o gráfico ser desenhado no tamanho de verdade em vez de um viewBox fixo
 *  esticado pelo CSS. O `ResizeObserver` já dispara uma vez ao começar a observar, então
 *  a primeira medida chega sem chamada síncrona. Sem ele (jsdom), fica o `fallback`. */
export function useWidth<T extends HTMLElement>(fallback = 640) {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([entry]) => {
      const w = Math.round(entry.contentRect.width);
      if (w > 0) setWidth(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}
