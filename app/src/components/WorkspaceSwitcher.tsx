import { useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { createWorkspace, listWorkspaces, type Workspace } from "../api/workspaces";
import { getSelectedWorkspaceId, setSelectedWorkspaceId, WORKSPACE_CHANGED_EVENT } from "../api/request";
import { sendWorkshopMessage } from "../hooks/use-workshop-ws";

export function WorkspaceSwitcher() {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [activeId, setActiveId] = useState<string | null>(() => getSelectedWorkspaceId());

  async function refresh() {
    const rows = await listWorkspaces().catch(() => []);
    setWorkspaces(rows.filter((workspace) => workspace.archived_at == null));
    const selected = getSelectedWorkspaceId() ?? rows.find((workspace) => workspace.archived_at == null)?.id ?? null;
    setActiveId(selected);
    if (selected) sendWorkshopMessage({ type: "workspace_select", workspace_id: selected });
  }

  useEffect(() => {
    refresh();
    const handler = (event: Event) => {
      const workspaceId = (event as CustomEvent<{ workspaceId?: string }>).detail?.workspaceId ?? getSelectedWorkspaceId();
      setActiveId(workspaceId ?? null);
      if (workspaceId) sendWorkshopMessage({ type: "workspace_select", workspace_id: workspaceId });
    };
    window.addEventListener(WORKSPACE_CHANGED_EVENT, handler);
    return () => window.removeEventListener(WORKSPACE_CHANGED_EVENT, handler);
  }, []);

  const active = workspaces.find((workspace) => workspace.id === activeId) ?? workspaces[0];

  return (
    <div className="mt-2 flex items-center gap-1 px-1">
      <select
        aria-label="Workspace"
        value={active?.id ?? ""}
        onChange={(event) => {
          setSelectedWorkspaceId(event.target.value);
          window.location.assign("/runs");
        }}
        className="min-w-0 flex-1 rounded border border-white/10 bg-black px-1.5 py-1 text-[10px] text-white/65 outline-none"
      >
        {workspaces.map((workspace) => (
          <option key={workspace.id} value={workspace.id}>{workspace.name}</option>
        ))}
      </select>
      <button
        type="button"
        title="Create workspace"
        aria-label="Create workspace"
        className="flex size-6 items-center justify-center rounded border border-white/10 text-white/45 hover:text-white"
        onClick={async () => {
          const name = window.prompt("Workspace name");
          if (!name?.trim()) return;
          await createWorkspace(name.trim());
          await refresh();
          window.location.assign("/runs");
        }}
      >
        <Plus className="size-3" />
      </button>
    </div>
  );
}
