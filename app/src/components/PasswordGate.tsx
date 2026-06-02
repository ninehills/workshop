import { FormEvent, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Lock, LogIn } from "lucide-react";
import { getAuthSession, login } from "../api/auth";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

export function PasswordGate({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [password, setPassword] = useState("");
  const session = useQuery({ queryKey: ["auth-session"], queryFn: getAuthSession });
  const loginMutation = useMutation({
    mutationFn: login,
    onSuccess: async () => {
      setPassword("");
      await queryClient.invalidateQueries({ queryKey: ["auth-session"] });
      await queryClient.invalidateQueries({ queryKey: ["trace-workspaces"] });
    },
  });

  if (session.isLoading) {
    return <div className="h-screen bg-[#050709]" />;
  }

  if (session.data?.authenticated) {
    return <>{children}</>;
  }

  if (session.data && !session.data.password_configured) {
    return (
      <div className="flex h-screen items-center justify-center bg-[#050709] px-6 text-[#c8d5dc]">
        <div className="w-full max-w-sm">
          <Lock className="mb-5 h-5 w-5 text-white/45" />
          <div className="text-[15px] text-white/85">PASSWORD is not configured.</div>
          <div className="mt-2 text-[12px] leading-relaxed text-white/45">
            Add it to the Workshop config file and restart the service.
          </div>
        </div>
      </div>
    );
  }

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const value = password.trim();
    if (value) loginMutation.mutate(value);
  };

  return (
    <div className="flex h-screen items-center justify-center bg-[#050709] px-6 text-[#c8d5dc]">
      <form onSubmit={submit} className="w-full max-w-xs">
        <Lock className="mb-5 h-5 w-5 text-white/45" />
        <Input
          type="password"
          autoFocus
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          placeholder="PASSWORD"
          className="h-9"
        />
        {loginMutation.isError && (
          <div className="mt-2 text-[11px] text-red-300/80">
            {loginMutation.error instanceof Error ? loginMutation.error.message : "Invalid password"}
          </div>
        )}
        <Button className="mt-3 w-full" disabled={loginMutation.isPending || !password.trim()}>
          <LogIn className="h-4 w-4" />
          Enter
        </Button>
      </form>
    </div>
  );
}
