// Formatação — fonte ÚNICA (substitui as cópias de `brl` espalhadas em 3 componentes).

export function money(value: number, currency = "BRL"): string {
  return value.toLocaleString("pt-BR", { style: "currency", currency });
}

/** Decimal em pt-BR, sem unidade: 12.345 -> "12,35". Base de todo o resto.
 *  `toFixed` e não `toLocaleString`: aqui não se quer separador de milhar. */
export function num(value: number, digits = 2): string {
  return value.toFixed(digits).replace(".", ",");
}

/** Sinal explícito. O menos é U+2212 (−), não o hífen: alinha com dígitos tabulares. */
function withSign(value: number, digits: number): string {
  const sign = value > 0 ? "+" : value < 0 ? "−" : "";
  return `${sign}${num(Math.abs(value), digits)}`;
}

/** Dinheiro com sinal explícito -> "+R$ 1.234,56" / "−R$ 80,00". Para variação, onde o
 *  sinal é a informação. */
export function signedMoney(value: number, currency = "BRL"): string {
  const sign = value > 0 ? "+" : value < 0 ? "−" : "";
  return `${sign}${money(Math.abs(value), currency)}`;
}

/** Dinheiro curto para eixo e rótulo de gráfico: "R$ 950", "R$ 9,5 mil", "R$ 45 mil",
 *  "R$ 2,71 mi". Espaços não-quebráveis, como no `money`, para o rótulo nunca partir. */
export function moneyCompact(value: number): string {
  const sinal = value < 0 ? "−" : "";
  const v = Math.abs(value);
  // Só zero DEPOIS da vírgula é à toa: "2,50" vira "2,5", mas "50" continua "50".
  const corta = (n: number, digits: number) => {
    const t = num(n, digits);
    return t.includes(",") ? t.replace(/0+$/, "").replace(/,$/, "") : t;
  };
  let corpo: string;
  if (v >= 1_000_000) corpo = `${corta(v / 1_000_000, 2)}\u00a0mi`;
  else if (v >= 1_000) corpo = `${corta(v / 1_000, v < 10_000 ? 1 : 0)}\u00a0mil`;
  else corpo = String(Math.round(v));
  return `${sinal}R$\u00a0${corpo}`;
}

/** FRAÇÃO (0..1) -> "12,3%". Para valor já em pontos percentuais, use `pctPts`.
 *  Devolvia ponto decimal até 2026-08 — daí as sete cópias locais que faziam
 *  `.replace(".", ",")` à mão e a frase "R$ 32,45 · DY 8.7% · teto R$ 35,10". */
export function pct(value: number, digits = 1): string {
  return `${num(value * 100, digits)}%`;
}

/** Valor JÁ em pontos percentuais (0..100) -> "12,3%". */
export function pctPts(value: number, digits = 1): string {
  return `${num(value, digits)}%`;
}

/** Fração com sinal -> "+12,3%". `null` vira travessão (não há dado). */
export function signedPct(value: number | null | undefined, digits = 1): string {
  return value == null ? "—" : `${withSign(value * 100, digits)}%`;
}

/** Duração de uma série em dias corridos, por extenso: "7 semanas", "1 semana", "5 dias".
 *  É o rótulo do retorno do período, que abaixo de um ano substitui o "a.a.". */
export function duracao(days: number): string {
  if (days < 7) return `${days} dia${days === 1 ? "" : "s"}`;
  const semanas = Math.round(days / 7);
  return `${semanas} semana${semanas === 1 ? "" : "s"}`;
}

const MESES_BR = [
  "jan",
  "fev",
  "mar",
  "abr",
  "mai",
  "jun",
  "jul",
  "ago",
  "set",
  "out",
  "nov",
  "dez",
];

/** "2026-09" -> "set/2026", a forma curta de mês da tela. */
export function monthBR(yyyyMm: string): string {
  const [ano, mes] = yyyyMm.slice(0, 7).split("-");
  return `${MESES_BR[Number(mes) - 1]}/${ano}`;
}

/** Diferença em pontos percentuais -> "+2,3 p.p.". Entrada já em p.p. */
export function signedPp(value: number, digits = 1): string {
  return `${withSign(value, digits)} p.p.`;
}

/** Converte texto de dinheiro em número, aceitando pt-BR ("1.234,56") e o ponto
 *  decimal ("1500.00"). Regra: com vírgula, pontos são milhar; só com ponto, um único
 *  ponto seguido de 1-2 dígitos no fim é DECIMAL — antes, "1500.00" virava 150.000 e
 *  um aporte digitado assim gerava plano para cem vezes o valor. */
export function parseBRL(input: string): number {
  const s = input.trim();
  if (!s) return NaN;
  let cleaned: string;
  if (s.includes(",")) {
    cleaned = s.replace(/\./g, "").replace(",", ".");
  } else if (/^\d+\.\d{1,2}$/.test(s)) {
    cleaned = s; // "1500.00" / "99.9": ponto decimal
  } else {
    cleaned = s.replace(/\./g, ""); // "1.500" / "1.234.567": separador de milhar
  }
  const n = parseFloat(cleaned);
  return Number.isFinite(n) ? n : NaN;
}

/** Hoje no formato ISO local "yyyy-mm-dd" (sem fuso/UTC surpresa). */
function todayISO(): string {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

/** "yyyy-mm-dd" -> "dd/mm/yyyy". */
export function isoToBR(iso: string): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

/** Hoje no formato brasileiro "dd/mm/yyyy". */
export function todayBR(): string {
  return isoToBR(todayISO());
}

/** "dd/mm/yyyy" -> "yyyy-mm-dd" (ou null se inválido). Aceita 1-2 dígitos em dia/mês. */
export function brToISO(input: string): string | null {
  const m = input.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return null;
  const dd = m[1].padStart(2, "0");
  const mm = m[2].padStart(2, "0");
  const iso = `${m[3]}-${mm}-${dd}`;
  const d = new Date(`${iso}T00:00:00`);
  // valida o calendário (ex.: 31/02 não existe)
  return Number.isNaN(d.getTime()) || d.getDate() !== Number(dd) ? null : iso;
}

/** Data ISO -> "HH:MM de DD/MM" (para carimbo de frescor). */
export function shortDateTime(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
    day: "2-digit",
    month: "2-digit",
  });
}
