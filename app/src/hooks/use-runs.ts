import { useQueries, useQuery } from "@tanstack/react-query";
import {
  getRunDetail,
  listConversationRuns,
  listRuns,
  normalizeRunDetail,
  type NormalizedRunDetailData,
} from "../api/runs";
import { useActiveWorkspaceId } from "./use-workspaces";

export function useRuns() {
  const workspaceId = useActiveWorkspaceId();
  return useQuery({
    queryKey: ["runs", workspaceId],
    queryFn: listRuns,
    enabled: !!workspaceId,
  });
}

export function useRunDetail(runId: string | null | undefined, initialData?: NormalizedRunDetailData) {
  const workspaceId = useActiveWorkspaceId();
  return useQuery({
    queryKey: ["run-detail", workspaceId, runId],
    queryFn: async () => normalizeRunDetail(await getRunDetail(runId!)),
    enabled: !!workspaceId && !!runId && !initialData,
    initialData,
  });
}

export function useConversationRuns(convoId: string | null | undefined) {
  const workspaceId = useActiveWorkspaceId();
  return useQuery({
    queryKey: ["conversation-runs", workspaceId, convoId],
    queryFn: () => listConversationRuns(convoId!),
    enabled: !!workspaceId && !!convoId,
  });
}

export function useConversationDetail(convoId: string | null | undefined) {
  const workspaceId = useActiveWorkspaceId();
  const runsQuery = useConversationRuns(convoId);
  const runs = runsQuery.data ?? [];
  const detailQueries = useQueries({
    queries: runs.map((run) => ({
      queryKey: ["run-detail", workspaceId, run.id],
      queryFn: async () => normalizeRunDetail(await getRunDetail(run.id)),
      enabled: !!workspaceId,
    })),
  });

  return {
    turns: runs.map((run, index) => ({
      run,
      spans: detailQueries[index]?.data?.spans ?? [],
    })),
    runIds: runs.map(run => run.id),
    isLoading: runsQuery.isLoading || detailQueries.some(query => query.isLoading),
    isError: runsQuery.isError || detailQueries.some(query => query.isError),
  };
}
