import { apiJson, jsonInit, setSelectedWorkspaceId } from "./request";

export interface Workspace {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  created_at: number;
  updated_at: number;
  archived_at: number | null;
  is_default: number;
}

export interface WorkspaceWriteKey {
  id: string;
  workspace_id: string;
  label: string;
  key_prefix: string;
  key_suffix: string;
  created_at: number;
  revoked_at: number | null;
  last_used_at: number | null;
  raw_key?: string;
}

export async function listWorkspaces(): Promise<Workspace[]> {
  const body = await apiJson<{ workspaces: Workspace[] }>("/api/workspaces");
  const active = body.workspaces.find((w) => w.archived_at == null) ?? body.workspaces[0];
  if (active && !localStorage.getItem("rd_active_workspace_id")) setSelectedWorkspaceId(active.id);
  return body.workspaces;
}

export async function createWorkspace(name: string): Promise<Workspace> {
  const body = await apiJson<{ workspace: Workspace }>("/api/workspaces", jsonInit("POST", { name }));
  setSelectedWorkspaceId(body.workspace.id);
  return body.workspace;
}

export async function listWriteKeys(workspaceId: string): Promise<WorkspaceWriteKey[]> {
  const body = await apiJson<{ keys: WorkspaceWriteKey[] }>(`/api/workspaces/${encodeURIComponent(workspaceId)}/write-keys`);
  return body.keys;
}

export async function createWriteKey(workspaceId: string, label: string): Promise<WorkspaceWriteKey> {
  const body = await apiJson<{ key: WorkspaceWriteKey }>(
    `/api/workspaces/${encodeURIComponent(workspaceId)}/write-keys`,
    jsonInit("POST", { label }),
  );
  return body.key;
}

export async function revokeWriteKey(workspaceId: string, keyId: string): Promise<void> {
  await apiJson(`/api/workspaces/${encodeURIComponent(workspaceId)}/write-keys/${encodeURIComponent(keyId)}`, jsonInit("DELETE"));
}
