import { useState, useRef, useEffect, useId, useLayoutEffect } from "react";
import { createPortal } from "react-dom";
import { useGlossary } from "../hooks/useGlossary";
import { Icon } from "./Icon";

/**
 * Tooltip explicativo. Funciona por hover (desktop) e por toque (mobile).
 * Recebe `metricKey` para resolver a explicação no glossário do backend.
 *
 * O GATILHO é o ícone, não o valor. Antes o `role="button" tabIndex={0}` envolvia
 * `children` — e como este componente embrulha CIFRAS (YoC, DY, patrimônio, desvio),
 * cada número da tela virava uma parada de tabulação anunciada como botão. Percorrer a
 * Carteira pelo teclado era passar por dezenas de "botões" que só abriam glossário.
 *
 * E a caixa (`role="tooltip"`) nunca era ligada ao gatilho: quem usa leitor de tela
 * ativava e não ouvia nada de novo. Agora ela tem id e entra por `aria-describedby`.
 *
 * A caixa é renderizada no <body>, com posição fixa medida do gatilho: absoluta dentro do
 * cartão, ela era cortada pelo `overflow: hidden` dele (108 de 280px visíveis no valor da
 * compra); fora de cartão, estourava a página e criava rolagem lateral.
 */

/** Distância mínima da borda da tela, e entre o gatilho e a caixa. */
const MARGEM = 8;
export function Tooltip({ metricKey, children }: { metricKey: string; children: React.ReactNode }) {
  const glossary = useGlossary();
  const entry = glossary[metricKey];
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const boxRef = useRef<HTMLSpanElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      const alvo = e.target as Node;
      if (ref.current?.contains(alvo) || boxRef.current?.contains(alvo)) return;
      setOpen(false);
    };
    document.addEventListener("click", onDoc);
    return () => document.removeEventListener("click", onDoc);
  }, [open]);

  // Abaixo do gatilho, presa à tela na horizontal; sem espaço embaixo, sobe para cima dele.
  // Mede DEPOIS de montar (a altura depende do texto) e acompanha rolagem e redimensão.
  useLayoutEffect(() => {
    if (!open) return;
    const posiciona = () => {
      const gatilho = triggerRef.current?.getBoundingClientRect();
      const caixa = boxRef.current;
      if (!gatilho || !caixa) return;
      const largura = caixa.offsetWidth;
      const altura = caixa.offsetHeight;
      const left = Math.min(
        Math.max(MARGEM, gatilho.left - MARGEM),
        window.innerWidth - MARGEM - largura,
      );
      // O chão é a barra de abas quando ela está fixa no rodapé (celular): a caixa não
      // pode descer por cima dela.
      const barra = document.querySelector("nav.tabs")?.getBoundingClientRect();
      const chao = barra && barra.top > window.innerHeight / 2 ? barra.top : window.innerHeight;
      const embaixo = gatilho.bottom + MARGEM;
      const top =
        embaixo + altura > chao - MARGEM && gatilho.top - MARGEM - altura >= MARGEM
          ? gatilho.top - MARGEM - altura
          : embaixo;
      setPos({ left, top });
    };
    posiciona();
    window.addEventListener("scroll", posiciona, true);
    window.addEventListener("resize", posiciona);
    return () => {
      window.removeEventListener("scroll", posiciona, true);
      window.removeEventListener("resize", posiciona);
    };
  }, [open]);

  if (!entry) return <>{children}</>;

  return (
    <span
      className="tip"
      ref={ref}
      // Só o ponteiro FINO abre por hover. Com `onMouseEnter`, um toque disparava o
      // mouseenter sintético (abre) e logo em seguida o click (fecha): no celular o
      // tooltip abria e sumia no mesmo gesto, e a explicação era inalcançável.
      onPointerEnter={(e) => e.pointerType === "mouse" && setOpen(true)}
      onPointerLeave={(e) => e.pointerType === "mouse" && setOpen(false)}
      onKeyDown={(e) => {
        if (e.key === "Escape") setOpen(false);
      }}
    >
      <span className="tip-anchor">{children}</span>
      <button
        ref={triggerRef}
        type="button"
        className="tip-trigger"
        aria-label={`O que é ${entry.label}`}
        aria-expanded={open}
        aria-describedby={open ? id : undefined}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
      >
        <Icon name="info" size={14} className="icon icon-info tip-mark" />
      </button>
      {open &&
        createPortal(
          <span
            ref={boxRef}
            className="tip-box"
            role="tooltip"
            id={id}
            // Antes da primeira medida a caixa existe, mas invisível: é ela que dá a altura.
            style={
              pos ? { left: pos.left, top: pos.top } : { left: 0, top: 0, visibility: "hidden" }
            }
          >
            <strong>{entry.label}</strong>
            <span className="tip-def">{entry.definition}</span>
            <span className="tip-meta">
              <em>Como ler:</em> {entry.interpretation}
            </span>
            <span className="tip-src">Fonte: {entry.source}</span>
          </span>,
          document.body,
        )}
    </span>
  );
}
