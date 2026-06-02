import crypto from "crypto";
import { and, asc, eq, isNull } from "drizzle-orm";
import { getDrizzleDb } from "./db";
import * as schema from "./db/schema";

export const DEFAULT_TRACE_WORKSPACE_ID = schema.DEFAULT_WORKSPACE_ID;
const WORKSPACE_COOKIE = "rd_workshop_workspace";

export interface TraceWorkspace {
  id: string;
  name: string;
  created_at: number;
  updated_at: number;
}

export interface WorkspaceWriteKey {
  id: string;
  workspace_id: string;
  label: string;
  key_prefix: string;
  key_suffix: string;
  revoked_at: number | null;
  created_at: number;
  last_used_at: number | null;
}

function randomId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(12).toString("base64url")}`;
}

function hashWriteKey(secret: string): string {
  return crypto.createHash("sha256").update(secret).digest("hex");
}

export function ensureDefaultWorkspace(): TraceWorkspace {
  const db = getDrizzleDb();
  const existing = db.select().from(schema.workspaces).where(eq(schema.workspaces.id, DEFAULT_TRACE_WORKSPACE_ID)).limit(1).get();
  if (existing) return existing;
  const now = Date.now();
  const workspace = { id: DEFAULT_TRACE_WORKSPACE_ID, name: "Default", created_at: now, updated_at: now };
  db.insert(schema.workspaces).values(workspace).onConflictDoNothing().run();
  return workspace;
}

export function listWorkspaces(): TraceWorkspace[] {
  ensureDefaultWorkspace();
  return getDrizzleDb().select().from(schema.workspaces).orderBy(asc(schema.workspaces.created_at)).all();
}

export function getWorkspace(workspaceId: string): TraceWorkspace | null {
  ensureDefaultWorkspace();
  return getDrizzleDb().select().from(schema.workspaces).where(eq(schema.workspaces.id, workspaceId)).limit(1).get() ?? null;
}

export function createWorkspace(name: string): TraceWorkspace {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("workspace name required");
  const now = Date.now();
  const workspace = { id: randomId("ws"), name: trimmed, created_at: now, updated_at: now };
  getDrizzleDb().insert(schema.workspaces).values(workspace).run();
  return workspace;
}

export function parseWorkspaceCookie(header: string | undefined): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    if (part.slice(0, idx).trim() === WORKSPACE_COOKIE) {
      const value = decodeURIComponent(part.slice(idx + 1).trim());
      return value || null;
    }
  }
  return null;
}

export function activeWorkspaceFromCookie(header: string | undefined): TraceWorkspace {
  const workspaceId = parseWorkspaceCookie(header);
  if (workspaceId) {
    const workspace = getWorkspace(workspaceId);
    if (workspace) return workspace;
  }
  return ensureDefaultWorkspace();
}

export function setWorkspaceCookie(res: { cookie(name: string, value: string, options: Record<string, unknown>): void }, workspaceId: string): void {
  res.cookie(WORKSPACE_COOKIE, workspaceId, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 365 * 24 * 60 * 60 * 1000,
  });
}

export function createWriteKey(workspaceId: string, label: string): { key: WorkspaceWriteKey; secret: string } {
  const workspace = getWorkspace(workspaceId);
  if (!workspace) throw new Error("workspace not found");
  const trimmed = label.trim();
  if (!trimmed) throw new Error("label required");
  const secret = `rwk_${crypto.randomBytes(32).toString("base64url")}`;
  const now = Date.now();
  const key = {
    id: randomId("wk"),
    workspace_id: workspace.id,
    label: trimmed,
    key_hash: hashWriteKey(secret),
    key_prefix: secret.slice(0, 12),
    key_suffix: secret.slice(-8),
    revoked_at: null,
    created_at: now,
    last_used_at: null,
  };
  getDrizzleDb().insert(schema.workspace_write_keys).values(key).run();
  const { key_hash: _keyHash, ...safeKey } = key;
  return { key: safeKey, secret };
}

export function listWriteKeys(workspaceId: string): WorkspaceWriteKey[] {
  if (!getWorkspace(workspaceId)) throw new Error("workspace not found");
  return getDrizzleDb()
    .select({
      id: schema.workspace_write_keys.id,
      workspace_id: schema.workspace_write_keys.workspace_id,
      label: schema.workspace_write_keys.label,
      key_prefix: schema.workspace_write_keys.key_prefix,
      key_suffix: schema.workspace_write_keys.key_suffix,
      revoked_at: schema.workspace_write_keys.revoked_at,
      created_at: schema.workspace_write_keys.created_at,
      last_used_at: schema.workspace_write_keys.last_used_at,
    })
    .from(schema.workspace_write_keys)
    .where(eq(schema.workspace_write_keys.workspace_id, workspaceId))
    .orderBy(asc(schema.workspace_write_keys.created_at))
    .all();
}

export function revokeWriteKey(workspaceId: string, keyId: string): boolean {
  const row = getDrizzleDb()
    .select({ id: schema.workspace_write_keys.id })
    .from(schema.workspace_write_keys)
    .where(and(eq(schema.workspace_write_keys.id, keyId), eq(schema.workspace_write_keys.workspace_id, workspaceId)))
    .limit(1)
    .get();
  if (!row) return false;
  getDrizzleDb()
    .update(schema.workspace_write_keys)
    .set({ revoked_at: Date.now() })
    .where(and(eq(schema.workspace_write_keys.id, keyId), eq(schema.workspace_write_keys.workspace_id, workspaceId)))
    .run();
  return true;
}

export function resolveWriteKey(secret: string | undefined): { workspaceId: string; keyId: string } | null {
  if (!secret) return null;
  const row = getDrizzleDb()
    .select({ id: schema.workspace_write_keys.id, workspace_id: schema.workspace_write_keys.workspace_id })
    .from(schema.workspace_write_keys)
    .where(eq(schema.workspace_write_keys.key_hash, hashWriteKey(secret)))
    .limit(1)
    .get();
  if (!row) return null;
  const active = getDrizzleDb()
    .select({ id: schema.workspace_write_keys.id, workspace_id: schema.workspace_write_keys.workspace_id })
    .from(schema.workspace_write_keys)
    .where(and(eq(schema.workspace_write_keys.id, row.id), isNull(schema.workspace_write_keys.revoked_at)))
    .limit(1)
    .get();
  if (!active) return null;
  getDrizzleDb()
    .update(schema.workspace_write_keys)
    .set({ last_used_at: Date.now() })
    .where(eq(schema.workspace_write_keys.id, active.id))
    .run();
  return { workspaceId: active.workspace_id, keyId: active.id };
}
