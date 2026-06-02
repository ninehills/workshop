import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import fs from "fs";
import os from "os";
import path from "path";
import type { Server } from "http";
import { createServer } from "../src/server";
import { closeDb } from "../src/db";

let tmpDir = "";

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "workshop-workspace-"));
  process.env.DEBUGGER_DEV = "1";
  process.env.RAINDROP_WORKSHOP_DB_PATH = path.join(tmpDir, "workshop.db");
  delete process.env.RAINDROP_WORKSHOP_CONFIG;
  delete process.env.RAINDROP_WORKSHOP_ALLOW_UNKEYED_INGEST;
});

afterEach(() => {
  closeDb();
  delete process.env.DEBUGGER_DEV;
  delete process.env.RAINDROP_WORKSHOP_DB_PATH;
  delete process.env.RAINDROP_WORKSHOP_CONFIG;
  delete process.env.RAINDROP_WORKSHOP_ALLOW_UNKEYED_INGEST;
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function writeConfig(password = "secret-password") {
  const configPath = path.join(tmpDir, "workshop.config.json");
  fs.writeFileSync(configPath, JSON.stringify({ PASSWORD: password }));
  process.env.RAINDROP_WORKSHOP_CONFIG = configPath;
  return configPath;
}

async function startApp() {
  const { server } = await createServer(0);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("server did not bind to a TCP port");
  return { client: new TestClient(`http://127.0.0.1:${address.port}`), server };
}

class TestClient {
  private cookie = "";

  constructor(private readonly baseUrl: string) {}

  raw(pathname: string, init: RequestInit = {}) {
    return this.fetch(pathname, init, false);
  }

  async fetch(pathname: string, init: RequestInit = {}, keepCookies = true) {
    const headers = new Headers(init.headers);
    if (keepCookies && this.cookie) headers.set("Cookie", this.cookie);
    if (init.body !== undefined && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    const res = await fetch(`${this.baseUrl}${pathname}`, { ...init, headers });
    if (keepCookies) {
      const setCookie = res.headers.get("set-cookie");
      if (setCookie) {
        const current = new Map(
          this.cookie
            .split(";")
            .map((part) => part.trim())
            .filter(Boolean)
            .map((part) => {
              const idx = part.indexOf("=");
              return [part.slice(0, idx), part.slice(idx + 1)] as const;
            }),
        );
        for (const part of setCookie.split(/,\s*(?=[A-Za-z0-9_]+=)/)) {
          const cookie = part.split(";")[0];
          const idx = cookie.indexOf("=");
          if (idx > 0) current.set(cookie.slice(0, idx), cookie.slice(idx + 1));
        }
        this.cookie = [...current.entries()].map(([key, value]) => `${key}=${value}`).join("; ");
      }
    }
    const text = await res.text();
    let body: any = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = text;
    }
    return { res, body };
  }

  get(pathname: string) {
    return this.fetch(pathname);
  }

  post(pathname: string, body?: unknown, init: RequestInit = {}) {
    return this.fetch(pathname, { ...init, method: "POST", body: body === undefined ? undefined : JSON.stringify(body) });
  }

  delete(pathname: string) {
    return this.fetch(pathname, { method: "DELETE" });
  }
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
}

function expectStatus(response: { res: Response }, status: number) {
  expect(response.res.status).toBe(status);
  return response;
}

describe("workspace isolation, write keys, and password auth", () => {
  test("protected APIs do not expose data when PASSWORD is missing", async () => {
    const { client, server } = await startApp();
    try {
      const session = expectStatus(await client.get("/api/auth/session"), 200);
      expect(session.body).toEqual({ authenticated: false, password_configured: false });

      const workspaces = expectStatus(await client.get("/api/workspaces"), 503);
      expect(workspaces.body.error).toContain("PASSWORD");
    } finally {
      await closeServer(server);
    }
  });

  test("write keys route traces into isolated workspaces after password login", async () => {
    writeConfig();
    const { client, server } = await startApp();
    try {
      expectStatus(await client.post("/api/auth/login", { password: "wrong" }), 401);
      expectStatus(await client.post("/api/auth/login", { password: "secret-password" }), 200);

      const initial = expectStatus(await client.get("/api/workspaces"), 200);
      expect(initial.body.workspaces).toHaveLength(1);
      const defaultWorkspaceId = initial.body.active_workspace_id;

      const created = expectStatus(await client.post("/api/workspaces", { name: "Project B" }), 201);
      const projectBId = created.body.workspace.id;

      const keyA = expectStatus(await client.post(`/api/workspaces/${encodeURIComponent(defaultWorkspaceId)}/write-keys`, { label: "default sdk" }), 201);
      const secretA = keyA.body.secret;
      expect(secretA).toStartWith("rwk_");

      const keyB = expectStatus(await client.post(`/api/workspaces/${encodeURIComponent(projectBId)}/write-keys`, { label: "project b sdk" }), 201);
      const secretB = keyB.body.secret;

      const listedKeys = expectStatus(await client.get(`/api/workspaces/${encodeURIComponent(projectBId)}/write-keys`), 200);
      expect(JSON.stringify(listedKeys.body)).not.toContain(secretB);
      expect(listedKeys.body.write_keys[0].label).toBe("project b sdk");

      expectStatus(await client.raw("/v1/live", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-raindrop-write-key": secretA },
        body: JSON.stringify({ traceId: "trace-a", type: "message", content: "A", timestamp: 100 }),
      }), 200);
      expectStatus(await client.raw("/v1/live", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${secretB}` },
        body: JSON.stringify({ traceId: "trace-b", type: "message", content: "B", timestamp: 200 }),
      }), 200);
      expectStatus(await client.raw("/v1/live", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-raindrop-write-key": "rwk_invalid" },
        body: JSON.stringify({ traceId: "trace-invalid", type: "message", content: "bad", timestamp: 300 }),
      }), 401);

      expectStatus(await client.post("/api/workspaces/active", { workspace_id: defaultWorkspaceId }), 200);
      const defaultRuns = expectStatus(await client.get("/api/runs"), 200);
      expect(defaultRuns.body.map((run: { id: string }) => run.id)).toEqual(["trace-a"]);
      expectStatus(await client.get("/api/runs/detail/trace-b"), 404);

      expectStatus(await client.post("/api/workspaces/active", { workspace_id: projectBId }), 200);
      const projectBRuns = expectStatus(await client.get("/api/runs"), 200);
      expect(projectBRuns.body.map((run: { id: string }) => run.id)).toEqual(["trace-b"]);
      expectStatus(await client.get("/api/runs/detail/trace-a"), 404);

      expectStatus(await client.delete(`/api/workspaces/${encodeURIComponent(projectBId)}/write-keys/${encodeURIComponent(keyB.body.key.id)}`), 200);
      expectStatus(await client.raw("/v1/live", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-raindrop-write-key": secretB },
        body: JSON.stringify({ traceId: "trace-b-2", type: "message", content: "revoked", timestamp: 400 }),
      }), 401);
    } finally {
      await closeServer(server);
    }
  });
});
