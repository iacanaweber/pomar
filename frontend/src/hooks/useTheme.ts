import { useCallback, useEffect, useState } from "react";

export type Theme = "light" | "dark";
const KEY = "pomar-theme";

function systemPrefersDark(): boolean {
  return (
    typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches
  );
}

function readStored(): Theme | null {
  try {
    const v = localStorage.getItem(KEY);
    return v === "light" || v === "dark" ? v : null;
  } catch {
    return null;
  }
}

/** Aplica o tema no <html data-theme>. Default = preferência do sistema. */
export function useTheme(): { theme: Theme; toggle: () => void } {
  const [theme, setTheme] = useState<Theme>(
    () => readStored() ?? (systemPrefersDark() ? "dark" : "light"),
  );

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    // As duas <meta name="theme-color"> do index.html seguem o SISTEMA (atributo media).
    // Com o tema invertido pelo botão, a barra de status do app instalado ficava da cor do
    // outro tema: as duas passam a dizer a cor do tema escolhido.
    const cor = theme === "dark" ? "#0d110c" : "#17462a";
    document
      .querySelectorAll('meta[name="theme-color"]')
      .forEach((m) => m.setAttribute("content", cor));
  }, [theme]);

  const toggle = useCallback(() => {
    setTheme((t) => {
      const next = t === "dark" ? "light" : "dark";
      try {
        localStorage.setItem(KEY, next);
      } catch {
        /* ignora storage indisponível */
      }
      return next;
    });
  }, []);

  return { theme, toggle };
}
