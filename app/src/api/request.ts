export const WORKSPACE_STORAGE_KEY = "rd_active_workspace_id";
export const WORKSPACE_CHANGED_EVENT = "rd_workspace_changed";

export function getSelectedWorkspaceId(): string | null {
  try {
    return localStorage.getItem(WORKSPACE_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setSelectedWorkspaceId(workspaceId: string): void {
  try {
    localStorage.setItem(WORKSPACE_STORAGE_KEY, workspaceId);
  } catch {
    /* ignore */
  }
  window.dispatchEvent(new CustomEvent(WORKSPACE_CHANGED_EVENT, { detail: { workspaceId } }));
}

let fetchInstalled = false;

export function installApiInterceptors(): void {
  if (fetchInstalled || typeof window === "undefined") return;
  fetchInstalled = true;
  const originalFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string"
      ? input
      : input instanceof URL
        ? input.toString()
        : input.url;
    let pathname = "";
    try {
      pathname = new URL(url, window.location.href).pathname;
    } catch {
      pathname = url;
    }
    const workspaceId = getSelectedWorkspaceId();
    if (workspaceId && pathname.startsWith("/api/") && !pathname.startsWith("/api/auth/")) {
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      if (!headers.has("X-Raindrop-Workspace-Id")) headers.set("X-Raindrop-Workspace-Id", workspaceId);
      return originalFetch(input, { ...init, headers });
    }
    return originalFetch(input, init);
  };
}

export async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init);
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    const message = typeof body?.error === "string"
      ? body.error
      : typeof body?.error?.message === "string"
        ? body.error.message
        : `API error ${res.status}`;
    throw new Error(message);
  }
  return res.json() as Promise<T>;
}

export async function apiJsonOrNull<T>(path: string, init?: RequestInit): Promise<T | null> {
  const res = await fetch(path, init);
  if (!res.ok) return null;
  return res.json() as Promise<T>;
}

export async function apiText(path: string, init?: RequestInit): Promise<string> {
  const res = await fetch(path, init);
  const text = await res.text();
  if (!res.ok) throw new Error(text || `API error ${res.status}`);
  return text;
}

export function jsonInit(method: string, body?: unknown, init?: RequestInit): RequestInit {
  return {
    ...init,
    method,
    headers: {
      "Content-Type": "application/json",
      ...init?.headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  };
}
