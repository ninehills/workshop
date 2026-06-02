import { FormEvent, useState } from "react";
import { Briefcase, Plus, Settings } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useWorkspaceActions, useWorkspaces } from "../hooks/use-workspaces";
import { C } from "../utils/colors";

export function WorkspaceSwitcher({ expanded }: { expanded: boolean }) {
  const navigate = useNavigate();
  const workspaces = useWorkspaces();
  const actions = useWorkspaceActions();
  const [name, setName] = useState("");
  const data = workspaces.data;
  const active = data?.workspaces.find((workspace) => workspace.id === data.active_workspace_id) ?? data?.workspaces[0] ?? null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const value = name.trim();
    if (!value) return;
    const result = await actions.create.mutateAsync(value);
    await actions.activate.mutateAsync(result.workspace.id);
    setName("");
    navigate("/runs");
  };

  if (!expanded) {
    return (
      <button
        className="mx-2 mt-2 flex h-7 w-7 items-center justify-center rounded-md hover:bg-white/5"
        title={active?.name ?? "workspace"}
        onClick={() => navigate("/settings")}
      >
        <Briefcase className="h-3.5 w-3.5 text-white/55" />
      </button>
    );
  }

  return (
    <div className="mx-2 mt-2 border-t border-white/5 pt-2">
      <div className="mb-1.5 flex items-center gap-1.5 text-[10px] uppercase tracking-normal" style={{ color: C.fg0 }}>
        <Briefcase className="h-3 w-3" />
        workspace
      </div>
      <select
        aria-label="Current workspace"
        value={active?.id ?? ""}
        onChange={async (event) => {
          await actions.activate.mutateAsync(event.target.value);
          navigate("/runs");
        }}
        className="h-7 w-full rounded-md border border-white/10 bg-white/5 px-2 text-[11px] outline-none"
        style={{ color: C.fg3 }}
      >
        {(data?.workspaces ?? []).map((workspace) => (
          <option key={workspace.id} value={workspace.id} className="bg-zinc-950">
            {workspace.name}
          </option>
        ))}
      </select>
      <form onSubmit={submit} className="mt-1.5 flex gap-1">
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="new workspace"
          aria-label="New workspace name"
          className="min-w-0 flex-1 rounded-md border border-white/10 bg-white/5 px-2 py-1 text-[11px] outline-none"
          style={{ color: C.fg3 }}
        />
        <button
          className="flex h-7 w-7 items-center justify-center rounded-md border border-white/10 bg-white/5 hover:bg-white/10"
          title="Create workspace"
          aria-label="Create workspace"
          disabled={!name.trim() || actions.create.isPending || actions.activate.isPending}
        >
          <Plus className="h-3.5 w-3.5" style={{ color: C.fg2 }} />
        </button>
        <button
          type="button"
          className="flex h-7 w-7 items-center justify-center rounded-md border border-white/10 bg-white/5 hover:bg-white/10"
          title="Workspace keys"
          aria-label="Workspace keys"
          onClick={() => navigate("/settings")}
        >
          <Settings className="h-3.5 w-3.5" style={{ color: C.fg2 }} />
        </button>
      </form>
    </div>
  );
}
