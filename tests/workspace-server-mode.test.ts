import { afterEach, beforeEach, expect, test } from "bun:test";
import fs from "fs";
import os from "os";
import path from "path";
import type http from "http";
import { createServer } from "../src/server";
import { closeDb } from "../src/db";

let restoreEnv: Record<string, string | undefined>;
let tempDir: string;

beforeEach(() => {
  restoreEnv = {
    RAINDROP_WORKSHOP_MODE: process.env.RAINDROP_WORKSHOP_MODE,
    RAINDROP_WORKSHOP_CONFIG: process.env.RAINDROP_WORKSHOP_CONFIG,
    RAINDROP_WORKSHOP_DB_PATH: process.env.RAINDROP_WORKSHOP_DB_PATH,
    RAINDROP_AGENT_REPLAY_ENABLED: process.env.RAINDROP_AGENT_REPLAY_ENABLED,
  };
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "workshop-test-"));
  process.env.RAINDROP_WORKSHOP_MODE = "server";
  process.env.RAINDROP_WORKSHOP_CONFIG = path.join(tempDir, "workshop.env");
  process.env.RAINDROP_WORKSHOP_DB_PATH = path.join(tempDir, "workshop.db");
  delete process.env.RAINDROP_AGENT_REPLAY_ENABLED;
});

afterEach(() => {
  closeDb();
  for (const [key, value] of Object.entries(restoreEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  fs.rmSync(tempDir, { recursive: true, force: true });
});

async function withServer(fn: (base: string) => Promise<void>) {
  const { server } = await createServer(0);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("server did not listen on tcp");
  try {
    await fn(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve) => (server as http.Server).close(() => resolve()));
  }
}

async function login(base: string): Promise<string> {
  const res = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: "pw" }),
  });
  expect(res.status).toBe(200);
  return res.headers.get("set-cookie")!.split(";")[0];
}

test("PASSWORD protects UI-backed API but not health or auth status", async () => {
  fs.writeFileSync(process.env.RAINDROP_WORKSHOP_CONFIG!, "PASSWORD=pw\n");
  await withServer(async (base) => {
    expect((await fetch(`${base}/health`)).status).toBe(200);
    const status = await (await fetch(`${base}/api/auth/status`)).json() as any;
    expect(status.password_required).toBe(true);
    expect(status.authenticated).toBe(false);
    expect((await fetch(`${base}/api/runs`)).status).toBe(401);
    const cookie = await login(base);
    expect((await fetch(`${base}/api/runs`, { headers: { cookie } })).status).toBe(200);
  });
});

test("server mode disables local-only workspace and agent APIs", async () => {
  await withServer(async (base) => {
    for (const path of ["/api/workspace/active", "/api/workspace/registered", "/api/agents", "/api/agent/sessions"]) {
      const res = await fetch(`${base}${path}`);
      expect(res.status).toBe(404);
      expect((await res.json() as any).code).toBe("feature_disabled");
    }
  });
});

test("write keys gate server-mode ingestion and route traces to their workspace", async () => {
  await withServer(async (base) => {
    const workspaces = await (await fetch(`${base}/api/workspaces`)).json() as any;
    const workspaceId = workspaces.workspaces[0].id;
    const keyRes = await fetch(`${base}/api/workspaces/${workspaceId}/write-keys`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ label: "test" }),
    });
    const keyBody = await keyRes.json() as any;
    expect(keyBody.key.raw_key.startsWith("rdwk_")).toBe(true);

    expect((await fetch(`${base}/v1/events/track_partial`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status).toBe(401);
    const ingest = await fetch(`${base}/v1/events/track_partial`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-raindrop-write-key": keyBody.key.raw_key },
      body: JSON.stringify({ eventId: "evt-a", event: "smoke", ai_data: { input: "hi", output: "ok", model: "m" } }),
    });
    expect(ingest.status).toBe(200);

    const runs = await (await fetch(`${base}/api/runs`, { headers: { "x-raindrop-workspace-id": workspaceId } })).json() as any[];
    expect(runs.map((run) => run.id)).toContain("evt-a");
  });
});

test("workspace headers isolate run lists", async () => {
  await withServer(async (base) => {
    const defaultWorkspace = (await (await fetch(`${base}/api/workspaces`)).json() as any).workspaces[0];
    const otherWorkspace = (await (await fetch(`${base}/api/workspaces`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Other" }),
    })).json() as any).workspace;
    const key = (await (await fetch(`${base}/api/workspaces/${otherWorkspace.id}/write-keys`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ label: "other" }),
    })).json() as any).key.raw_key;

    await fetch(`${base}/v1/events/track_partial`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-raindrop-write-key": key },
      body: JSON.stringify({ eventId: "evt-other", event: "other", ai_data: { input: "hi", output: "ok", model: "m" } }),
    });

    const defaultRuns = await (await fetch(`${base}/api/runs`, { headers: { "x-raindrop-workspace-id": defaultWorkspace.id } })).json() as any[];
    const otherRuns = await (await fetch(`${base}/api/runs`, { headers: { "x-raindrop-workspace-id": otherWorkspace.id } })).json() as any[];
    expect(defaultRuns.map((run) => run.id)).not.toContain("evt-other");
    expect(otherRuns.map((run) => run.id)).toContain("evt-other");

    const detail = await (await fetch(`${base}/api/runs/detail/evt-other`, {
      headers: { "x-raindrop-workspace-id": otherWorkspace.id },
    })).json() as any;
    const spanId = detail.spans[0].id;
    expect((await fetch(`${base}/api/spans/${spanId}/context`, {
      headers: { "x-raindrop-workspace-id": defaultWorkspace.id },
    })).status).toBe(404);
    expect((await fetch(`${base}/api/spans/${spanId}/context`, {
      headers: { "x-raindrop-workspace-id": otherWorkspace.id },
    })).status).toBe(200);
  });
});
