import { useEffect, useState } from "react";

type AuthState =
  | { loading: true }
  | { loading: false; password_required: false; authenticated: true }
  | { loading: false; password_required: true; authenticated: boolean };

export function AuthGate({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<AuthState>({ loading: true });
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/auth/status")
      .then((res) => res.json())
      .then((body) => setState({ loading: false, password_required: !!body.password_required, authenticated: !!body.authenticated }))
      .catch(() => setState({ loading: false, password_required: false, authenticated: true }));
  }, []);

  async function login(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    });
    if (!res.ok) {
      setError("Invalid password");
      return;
    }
    setState({ loading: false, password_required: true, authenticated: true });
  }

  if (state.loading) return null;
  if (!state.password_required || state.authenticated) return <>{children}</>;

  return (
    <div className="flex min-h-screen items-center justify-center bg-black px-6 text-white">
      <form onSubmit={login} className="w-full max-w-[340px] rounded border border-white/10 bg-zinc-950 p-5 shadow-2xl">
        <div className="mb-4 text-sm font-medium text-white/80">Workshop password</div>
        <input
          autoFocus
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          className="w-full rounded border border-white/10 bg-black px-3 py-2 text-sm outline-none focus:border-white/30"
        />
        {error && <div className="mt-2 text-xs text-red-300">{error}</div>}
        <button className="mt-4 w-full rounded bg-white px-3 py-2 text-sm font-medium text-black" type="submit">
          Continue
        </button>
      </form>
    </div>
  );
}
