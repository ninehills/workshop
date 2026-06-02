# PRD: Workspace Isolation, Write Keys, and Password Protection

## Background

Raindrop Workshop currently presents traces in one shared local view. Teams or power users who run multiple agents, projects, or environments need a way to separate trace data so one stream does not pollute another. As Workshop moves from a local-only tool toward an online service, they also need a simple access gate before any browser user can view Workshop UI content.

This PRD uses "workspace" to mean a Workshop trace isolation space. It is distinct from a local project directory, although the UI may help users relate the two concepts where useful.

## Goals

1. Users can create and switch between multiple Workshop workspaces.
2. Trace resources are isolated by workspace.
3. Each workspace can have multiple write keys used by Raindrop SDK clients through `RAINDROP_WRITE_KEY`.
4. Incoming traces are assigned to the workspace that owns the supplied write key.
5. The Workshop UI only shows traces and related resources for the currently selected workspace.
6. Workshop UI access is always protected by `PASSWORD` from the product configuration file, not database state.

## Non-Goals

1. Role-based access control, user accounts, invitations, or per-user permissions.
2. Workspace sharing between multiple authenticated users.
3. Billing, quotas, usage limits, or key rate limiting.
4. Cloud organization management.
5. Migrating existing traces into multiple workspaces beyond assigning them to a default workspace.
6. Fine-grained permissions for read-only, write-only, or admin roles.

## Target Users

- A Workshop user running traces from multiple projects or environments.
- A developer who wants separate write keys for different SDK integrations.
- A team member accessing a Workshop instance that should not be open without a shared password.

## User Stories

1. As a Workshop user, I want to create a workspace so traces from one project or environment are separated from others.
2. As a Workshop user, I want to create multiple write keys in a workspace so different SDK clients can report into the same isolated trace space.
3. As an SDK user, I want to set `RAINDROP_WRITE_KEY` and have my traces appear in the correct workspace without choosing a workspace in the SDK.
4. As a Workshop user, I want to switch the active workspace in the UI so I can inspect only that workspace's traces.
5. As a Workshop user, I want all trace lists, detail pages, search, saved items, annotations, and live updates to respect the active workspace.
6. As a Workshop operator, I want the UI protected by the configured `PASSWORD` so browser access is blocked until the correct password is entered.

## Functional Requirements

### Workspace Management

1. The product must always have at least one usable workspace.
2. A workspace must have a human-readable name.
3. Users must be able to create a workspace from the Workshop UI.
4. Users must be able to select the active workspace from the Workshop UI.
5. The active workspace selection must be visible in primary navigation or an equivalent persistent control.
6. Existing installations must remain usable after upgrade by placing existing data under a default workspace.

### Write Key Management

1. Each workspace can have zero or more active write keys.
2. Users can create more than one write key for a workspace.
3. Users can distinguish keys by a display name or label.
4. Users can revoke a write key.
5. Users can copy the value needed for `RAINDROP_WRITE_KEY` when a key is created.
6. Once a write key is no longer displayable in full, the UI must still let users identify it safely by label and partial value.

### Trace Ingestion and Isolation

1. Incoming traces with a valid `RAINDROP_WRITE_KEY` must be associated with the workspace that owns that key.
2. Incoming traces with an invalid write key must not be accepted into any workspace.
3. Traces must not move between workspaces when the UI active workspace changes.
4. Live trace updates must appear only in clients viewing the owning workspace.
5. Search, run lists, run detail, saved runs or events, annotations, replay-related trace views, and any trace-derived summaries must be scoped to the active workspace.
6. If a user opens a trace URL from another workspace, the UI must not reveal that trace while a different workspace is active.

### Password Protection

1. The Workshop UI must require a password before showing application content.
2. The expected password must come from `PASSWORD` in the product configuration file, not from database state.
3. A user who has not entered the correct password must not be able to use UI pages or UI-backed data views.
4. After successful password entry, the user can access all workspaces and all workspace management features.
5. There is only one access level after password verification: full access.
6. The product must provide a clear error state for an incorrect password.
7. A missing or empty `PASSWORD` value must not silently grant access to Workshop UI content.

## UX Requirements

1. The workspace switcher must make the current workspace clear without consuming excessive space in the trace-debugging workflow.
2. Empty workspace states must explain that traces appear after an SDK reports with one of that workspace's write keys.
3. Write key creation must guide the user to copy and use `RAINDROP_WRITE_KEY`.
4. Revoking a key must be clearly presented as a breaking action for clients still using that key.
5. Password entry must be the first meaningful UI screen before Workshop content is shown.

## Acceptance Criteria

1. Given a fresh installation, when the user opens Workshop, they can access or create a default workspace and see an active workspace selected.
2. Given two workspaces with different write keys, when traces are reported using each key, each trace appears only in the workspace that owns the key.
3. Given a workspace with two write keys, when traces are reported using either key, both traces appear in that same workspace.
4. Given an invalid write key, when a trace is reported, it is rejected and does not appear in any workspace.
5. Given traces exist in workspace A and workspace B, when the user switches from A to B, all trace lists, details, search results, live updates, saved views, and annotations reflect only B.
6. Given a trace belongs to workspace A, when the UI is active on workspace B and the user opens that trace directly, the trace content is not shown.
7. Given a configured password, when a user opens the Workshop UI without prior verification, application content is blocked until the correct password is entered.
8. Given an incorrect password, when the user submits it, access is denied and the user sees a clear failure message.
9. Given the correct password, when the user submits it, they can access every workspace and management feature without additional permission prompts.
10. Given `PASSWORD` is missing or empty, when a user opens the Workshop UI, trace and workspace content is not exposed.
11. Given an existing Workshop database before this feature, when the upgraded product starts, existing traces remain visible in a default workspace.

## Success Metrics

1. Users can separate traces from at least two projects or environments without cross-workspace leakage.
2. A new SDK integration can be connected to the intended workspace using only a copied `RAINDROP_WRITE_KEY`.
3. Existing users can upgrade without losing access to their current traces.
4. Password-protected Workshop instances do not expose application content before successful verification.

## Open Product Decisions Resolved for This PRD

1. Password verification grants full access to all workspaces.
2. Write keys determine ingestion workspace; the SDK does not choose workspace separately.
3. Existing data belongs to a default workspace after upgrade.
4. Permission management is intentionally deferred.
