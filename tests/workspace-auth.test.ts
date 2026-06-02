import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import fs from "fs";
import os from "os";
import path from "path";
import type { Server } from "http";
import { createServer } from "../src/server";
import { closeDb, insertSpan, upsertLiveEvent, upsertRun, upsertSavedEvent } from "../src/db";
import { createAnnotation } from "../src/annotations";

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
  test("workshop is accessible without password auth when PASSWORD is missing", async () => {
    const { client, server } = await startApp();
    try {
      const session = expectStatus(await client.get("/api/auth/session"), 200);
      expect(session.body).toEqual({ authenticated: true, password_configured: false });

      const workspaces = expectStatus(await client.get("/api/workspaces"), 200);
      expect(workspaces.body.workspaces).toHaveLength(1);
      expect(workspaces.body.active_workspace_id).toBe(workspaces.body.workspaces[0].id);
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

  test("query traces cannot bypass workspace isolation by spoofing workspace_id", async () => {
    writeConfig();
    const { client, server } = await startApp();
    try {
      expectStatus(await client.post("/api/auth/login", { password: "secret-password" }), 200);

      const initial = expectStatus(await client.get("/api/workspaces"), 200);
      const workspaceAId = initial.body.active_workspace_id;
      const created = expectStatus(await client.post("/api/workspaces", { name: "Project B" }), 201);
      const workspaceBId = created.body.workspace.id;

      upsertRun({ id: "run-a", workspace_id: workspaceAId, event_name: "A", started_at: 100, last_updated_at: 110 });
      upsertRun({ id: "run-b", workspace_id: workspaceBId, event_name: "B", started_at: 200, last_updated_at: 210 });
      insertSpan({ id: "span-a", run_id: "run-a", name: "span A", start_time_ms: 100, end_time_ms: 110, duration_ms: 10 });
      insertSpan({ id: "span-b", run_id: "run-b", name: "span B", start_time_ms: 200, end_time_ms: 210, duration_ms: 10 });
      upsertLiveEvent({ traceId: "run-a", workspaceId: workspaceAId, type: "message", content: "A", timestamp: 100 });
      upsertLiveEvent({ traceId: "run-b", workspaceId: workspaceBId, type: "message", content: "B", timestamp: 200 });
      upsertSavedEvent({
        id: "saved-a",
        event_name: "saved A",
        user_id: null,
        convo_id: null,
        timestamp: "100",
        user_input: null,
        assistant_output: null,
        signals: null,
        properties: null,
        saved_at: 100,
        summary: null,
        source: "local",
        folder: null,
      }, workspaceAId);
      upsertSavedEvent({
        id: "saved-b",
        event_name: "saved B",
        user_id: null,
        convo_id: null,
        timestamp: "200",
        user_input: null,
        assistant_output: null,
        signals: null,
        properties: null,
        saved_at: 200,
        summary: null,
        source: "local",
        folder: null,
      }, workspaceBId);
      const annotationA = createAnnotation({ workspace_id: workspaceAId, run_id: "run-a", kind: "note", note: "A", source: "user" });
      const annotationB = createAnnotation({ workspace_id: workspaceBId, run_id: "run-b", kind: "note", note: "B", source: "user" });

      expectStatus(await client.post("/api/workspaces/active", { workspace_id: workspaceBId }), 200);

      const normalRuns = expectStatus(await client.post("/api/traces/query", {
        sql: "select id, workspace_id from runs order by id",
        limit: 10,
      }), 200);
      expect(normalRuns.body.rows).toEqual([{ id: "run-b", workspace_id: workspaceBId }]);

      const spoofedRuns = expectStatus(await client.post("/api/traces/query", {
        sql: `select id, '${workspaceBId}' as workspace_id from runs order by id`,
        limit: 10,
      }), 200);
      expect(spoofedRuns.body.rows.map((row: { id: string }) => row.id)).toEqual(["run-b"]);

      const spoofedSpans = expectStatus(await client.post("/api/traces/query", {
        sql: `select id, '${workspaceBId}' as workspace_id from spans order by id`,
        limit: 10,
      }), 200);
      expect(spoofedSpans.body.rows.map((row: { id: string }) => row.id)).toEqual(["span-b"]);

      const spoofedLiveEvents = expectStatus(await client.post("/api/traces/query", {
        sql: `select trace_id, '${workspaceBId}' as workspace_id from live_events order by trace_id`,
        limit: 10,
      }), 200);
      expect(spoofedLiveEvents.body.rows.map((row: { trace_id: string }) => row.trace_id)).toEqual(["run-b"]);

      const spoofedSaved = expectStatus(await client.post("/api/traces/query", {
        sql: `select id, '${workspaceBId}' as workspace_id from saved_events order by id`,
        limit: 10,
      }), 200);
      expect(spoofedSaved.body.rows.map((row: { id: string }) => row.id)).toEqual(["saved-b"]);

      const spoofedAnnotations = expectStatus(await client.post("/api/traces/query", {
        sql: `select id, '${workspaceBId}' as workspace_id from annotations order by id`,
        limit: 10,
      }), 200);
      expect(spoofedAnnotations.body.rows.map((row: { id: string }) => row.id)).toEqual([annotationB.id]);
      expect(spoofedAnnotations.body.rows.map((row: { id: string }) => row.id)).not.toContain(annotationA.id);
    } finally {
      await closeServer(server);
    }
  });
});
