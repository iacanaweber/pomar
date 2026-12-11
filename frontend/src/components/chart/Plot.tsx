import type { PointerEvent, ReactNode } from "react";
import { useWidth } from "../../hooks/useWidth";
import { bandIndex, nearestIndex, type XTick } from "../../lib/chart";

/** Escalas que a moldura entrega ao conteúdo, em px reais. */
export interface Scales {
  x: (i: number) => number;
  y: (v: number) => number;
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
  height: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Moldura comum dos gráficos de linha e barra: grade, eixos, mira e leitura pelo dedo.
 *
 *  Desenha na largura MEDIDA do contêiner. O viewBox fixo de antes, esticado pelo CSS,
 *  encolhia o texto à metade no celular e ainda rolava para o lado. O conteúdo (linhas,
 *  barras, rótulos) vem por `children`, que recebe as escalas.
 *
 *  A leitura é por ponteiro: mouse passando, dedo arrastando. `touch-action: pan-y` deixa
 *  a rolagem vertical com o navegador e entrega o gesto horizontal ao gráfico. Não há
 *  parada de Tab por ponto: o caminho do teclado é a tabela "Ver os números". */
export function Plot({
  n,
  yTicks,
  yFormat,
  xTicks,
  marginRight = 8,
  size = "md",
  band = false,
  active,
  onActive,
  ariaLabel,
  children,
}: {
  /** Quantos pontos no eixo X (índices 0..n-1, espaçados igualmente). */
  n: number;
  /** Os ticks definem o domínio: do primeiro ao último. */
  yTicks: number[];
  yFormat: (v: number) => string;
  /** Recebe a largura útil em px, para decidir quantos rótulos cabem. */
  xTicks: (plotWidth: number) => XTick[];
  /** Espaço à direita para rótulos diretos na ponta das séries. */
  marginRight?: number;
  size?: "md" | "sm";
  /** Barras por categoria (meses): cada ponto no MEIO de uma faixa, em vez de nas
   *  bordas, para a primeira e a última barra não saírem cortadas. */
  band?: boolean;
  active: number | null;
  /** Recebe também o tipo de ponteiro: no toque a leitura fica presa depois que o dedo
   *  sai, e quem usa o gráfico precisa saber disso para oferecer a volta. */
  onActive: (i: number | null, pointerType?: string) => void;
  ariaLabel: string;
  children: (s: Scales) => ReactNode;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const height = Math.round(
    size === "sm" ? clamp(width * 0.3, 150, 190) : clamp(width * 0.45, 200, 280),
  );
  const left = 2;
  const right = width - marginRight;
  const top = 16; // o rótulo do tick mais alto mora acima da linha dele
  const bottom = height - 24;
  const lo = yTicks[0];
  const hi = yTicks[yTicks.length - 1];

  const x = (i: number) =>
    band
      ? left + ((i + 0.5) / Math.max(1, n)) * (right - left)
      : n <= 1
        ? left
        : left + (i / (n - 1)) * (right - left);
  const y = (v: number) => top + (1 - (v - lo) / (hi - lo || 1)) * (bottom - top);

  const ler = (e: PointerEvent<SVGRectElement>) => {
    const caixa = e.currentTarget.ownerSVGElement?.getBoundingClientRect();
    if (!caixa) return;
    const px = e.clientX - caixa.left;
    onActive(
      band ? bandIndex(px, n, left, right) : nearestIndex(px, n, left, right),
      e.pointerType,
    );
  };

  const ancora = (px: number) =>
    px < left + 18 ? "start" : px > right - 18 ? "end" : ("middle" as const);

  return (
    <div ref={ref} className="chart">
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={ariaLabel}
      >
        {yTicks.map((t) => (
          <line
            key={`g${t}`}
            x1={left}
            x2={right}
            y1={y(t)}
            y2={y(t)}
            className={t === 0 ? "chart-zero" : "chart-grid"}
          />
        ))}
        {xTicks(right - left).map((t) => (
          <text
            key={`x${t.i}`}
            x={x(t.i)}
            y={height - 6}
            textAnchor={ancora(x(t.i))}
            className="chart-tick"
          >
            {t.label}
          </text>
        ))}
        {active != null && (
          <line x1={x(active)} x2={x(active)} y1={top} y2={bottom} className="perf-crosshair" />
        )}
        {children({ x, y, left, right, top, bottom, width, height })}
        {/* Rótulos da grade por cima das séries, com halo da cor do card: dentro da área,
            para não gastar margem esquerda que no celular não existe. */}
        {/* O "0" vai ABAIXO da linha (quando há espaço): é dali que todas as séries
            partem, e o halo dele cortava a origem delas. */}
        {/* O halo sozinho não separava texto cinza de 11px de uma barra saturada ("R$ 10
            mil" picotado pelas barras): atrás de cada rótulo, uma plaqueta da cor do card.
            A largura é estimada pelos caracteres (dígito da Plex ≈ 0,6em). */}
        {yTicks.map((t) => {
          const rotulo = yFormat(t);
          if (!rotulo) return null;
          const ty = t === 0 && t !== lo ? y(t) + 13 : y(t) - 4;
          return (
            <g key={`t${t}`}>
              <rect
                x={left}
                y={ty - 10}
                width={rotulo.length * 6.4 + 4}
                height={13}
                rx={2}
                className="chart-tick-bg"
              />
              <text x={left + 2} y={ty} className="chart-tick chart-tick-y">
                {rotulo}
              </text>
            </g>
          );
        })}
        <rect
          x={0}
          y={0}
          width={width}
          height={height}
          className="chart-capture"
          onPointerDown={ler}
          onPointerMove={ler}
          onPointerLeave={(e) => {
            // No toque o dedo sai ao levantar; a última leitura fica na tela.
            if (e.pointerType === "mouse") onActive(null, "mouse");
          }}
        />
      </svg>
    </div>
  );
}

/** Marcas de qualidade do ponto, iguais em todo gráfico da série semanal: anel vazado
 *  quando a renda fixa entrou projetada, ponto âmbar quando a captura saiu atrasada.
 *  Concêntricos quando os dois caem na mesma semana. */
export function PointMark({
  cx,
  cy,
  late,
  estimated,
}: {
  cx: number;
  cy: number;
  late?: boolean;
  estimated?: boolean;
}) {
  return (
    <>
      {estimated && <circle cx={cx} cy={cy} r={6.5} className="perf-est" />}
      {late && <circle cx={cx} cy={cy} r={2.5} className="perf-late" />}
    </>
  );
}
