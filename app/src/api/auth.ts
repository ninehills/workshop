import { apiJson, jsonInit } from "./request";

export interface AuthSession {
  authenticated: boolean;
  password_configured: boolean;
}

export function getAuthSession(): Promise<AuthSession> {
  return apiJson<AuthSession>("/api/auth/session");
}

export function login(password: string): Promise<{ authenticated: boolean }> {
  return apiJson<{ authenticated: boolean }>("/api/auth/login", jsonInit("POST", { password }));
}

export function logout(): Promise<{ ok: true }> {
  return apiJson<{ ok: true }>("/api/auth/logout", jsonInit("POST"));
}
