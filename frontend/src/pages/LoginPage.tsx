import { useEffect, useRef, useState } from "react";
import { ApiError } from "../api/client";
import { useLogin } from "../api/queries";
import { BrandMark } from "../components/Icon";

export function LoginPage() {
  const [password, setPassword] = useState("");
  const login = useLogin();
  const campo = useRef<HTMLInputElement>(null);
  // Errou a senha: o campo volta selecionado, pronto para redigitar por cima.
  useEffect(() => {
    if (login.isError) campo.current?.select();
  }, [login.isError]);
  // Todo 401 da API vira "Sessão expirada." — aqui, no portão, ele quer dizer senha errada.
  const erro =
    login.error instanceof ApiError
      ? login.error.status === 401
        ? "Senha incorreta."
        : login.error.userMessage
      : "Falha ao entrar.";

  return (
    <main className="page login-page">
      <div className="login-card">
        <div className="brand">
          <BrandMark size={40} />
          <div>
            <h1>Pomar</h1>
          </div>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (password) login.mutate(password);
          }}
        >
          <label className="field">
            <span>Senha</span>
            <input
              ref={campo}
              type="password"
              autoComplete="current-password"
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Sua senha"
            />
          </label>
          {login.isError && (
            <div className="banner banner-error" role="alert">
              {erro}
            </div>
          )}
          <button className="primary" type="submit" disabled={login.isPending || !password}>
            {login.isPending ? "Entrando" : "Entrar"}
          </button>
        </form>
      </div>
    </main>
  );
}
