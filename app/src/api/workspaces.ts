import { apiJson, jsonInit } from "./request";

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

export function listWorkspaces(): Promise<{ workspaces: TraceWorkspace[]; active_workspace_id: string }> {
  return apiJson("/api/workspaces");
}

export function createWorkspace(name: string): Promise<{ workspace: TraceWorkspace }> {
  return apiJson("/api/workspaces", jsonInit("POST", { name }));
}

export function setActiveWorkspace(workspace_id: string): Promise<{ active_workspace_id: string }> {
  return apiJson("/api/workspaces/active", jsonInit("POST", { workspace_id }));
}

export function listWorkspaceWriteKeys(workspaceId: string): Promise<{ write_keys: WorkspaceWriteKey[] }> {
  return apiJson(`/api/workspaces/${encodeURIComponent(workspaceId)}/write-keys`);
}

export function createWorkspaceWriteKey(workspaceId: string, label: string): Promise<{ key: WorkspaceWriteKey; secret: string }> {
  return apiJson(`/api/workspaces/${encodeURIComponent(workspaceId)}/write-keys`, jsonInit("POST", { label }));
}

export function revokeWorkspaceWriteKey(workspaceId: string, keyId: string): Promise<{ ok: true }> {
  return apiJson(`/api/workspaces/${encodeURIComponent(workspaceId)}/write-keys/${encodeURIComponent(keyId)}`, jsonInit("DELETE"));
}
