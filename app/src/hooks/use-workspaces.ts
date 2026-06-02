import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createWorkspace,
  createWorkspaceWriteKey,
  listWorkspaceWriteKeys,
  listWorkspaces,
  revokeWorkspaceWriteKey,
  setActiveWorkspace,
} from "../api/workspaces";
import { refreshSavedRunsFromServer } from "../api/saved-runs";
import { sendWorkshopMessage } from "./use-workshop-ws";

export function useWorkspaces() {
  return useQuery({
    queryKey: ["trace-workspaces"],
    queryFn: listWorkspaces,
  });
}

export function useActiveWorkspaceId(): string | null {
  const query = useWorkspaces();
  return query.data?.active_workspace_id ?? null;
}

export function useWorkspaceActions() {
  const queryClient = useQueryClient();
  const refreshTraceData = async (workspaceId?: string) => {
    if (workspaceId) sendWorkshopMessage({ type: "trace_workspace", workspace_id: workspaceId });
    await queryClient.invalidateQueries({ queryKey: ["trace-workspaces"] });
    await queryClient.invalidateQueries({ queryKey: ["runs"] });
    await queryClient.invalidateQueries({ queryKey: ["run-detail"] });
    await queryClient.invalidateQueries({ queryKey: ["conversation-runs"] });
    await queryClient.invalidateQueries({ queryKey: ["annotations"] });
    await refreshSavedRunsFromServer();
  };

  const create = useMutation({
    mutationFn: createWorkspace,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["trace-workspaces"] });
    },
  });

  const activate = useMutation({
    mutationFn: setActiveWorkspace,
    onSuccess: async (result) => refreshTraceData(result.active_workspace_id),
  });

  return { create, activate };
}

export function useWorkspaceWriteKeys(workspaceId: string | null | undefined) {
  return useQuery({
    queryKey: ["workspace-write-keys", workspaceId],
    queryFn: () => listWorkspaceWriteKeys(workspaceId!),
    enabled: !!workspaceId,
  });
}

export function useWorkspaceWriteKeyActions(workspaceId: string | null | undefined) {
  const queryClient = useQueryClient();
  const queryKey = ["workspace-write-keys", workspaceId];
  const create = useMutation({
    mutationFn: (label: string) => createWorkspaceWriteKey(workspaceId!, label),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey });
    },
  });
  const revoke = useMutation({
    mutationFn: (keyId: string) => revokeWorkspaceWriteKey(workspaceId!, keyId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey });
    },
  });
  return { create, revoke };
}
