import { expect, test } from "@playwright/test";
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "..", "..");
const PASSWORD = "secret-password";

async function waitForHealth(url: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastErr: unknown;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/health`);
      if (res.ok) return;
    } catch (error) {
      lastErr = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`workshop /health never came up at ${url}: ${String(lastErr)}`);
}

async function stopProc(proc: ChildProcess): Promise<void> {
  if (proc.exitCode != null || proc.signalCode != null) return;
  return new Promise<void>((resolve) => {
    proc.once("exit", () => resolve());
    try {
      proc.kill("SIGTERM");
    } catch {}
    setTimeout(() => {
      try {
        proc.kill("SIGKILL");
      } catch {}
      resolve();
    }, 2500);
  });
}

test("workspace controls are visible after login and can create and switch workspace", async ({ page }, workerInfo) => {
  const port = 5960 + workerInfo.workerIndex;
  const tmp = mkdtempSync(path.join(tmpdir(), `rd-workspace-ui-w${workerInfo.workerIndex}-`));
  const dbPath = path.join(tmp, "workshop.db");
  const configPath = path.join(tmp, "config.json");
  mkdirSync(path.dirname(dbPath), { recursive: true });
  writeFileSync(configPath, JSON.stringify({ PASSWORD }), "utf8");

  const proc = spawn("bun", ["src/index.ts", "workshop", "serve"], {
    cwd: REPO_ROOT,
    env: {
      ...process.env,
      RAINDROP_WORKSHOP_PORT: String(port),
      RAINDROP_WORKSHOP_DB_PATH: dbPath,
      RAINDROP_WORKSHOP_CONFIG: configPath,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  try {
    const workshopUrl = `http://localhost:${port}`;
    await waitForHealth(workshopUrl, 15_000);

    await page.goto(workshopUrl);
    await page.getByPlaceholder("PASSWORD").fill(PASSWORD);
    await page.getByRole("button", { name: "Enter" }).click();

    await expect(page.getByText(/^workspace$/i).first()).toBeVisible({ timeout: 10_000 });
    const workspaceSelect = page.getByLabel("Current workspace");
    await expect(workspaceSelect).toBeVisible();
    await expect(page.getByLabel("New workspace name")).toBeVisible();
    await expect(page.getByRole("button", { name: "Create workspace" })).toBeVisible();

    const initialWorkspaceName = await workspaceSelect.locator("option:checked").innerText();

    await page.getByLabel("New workspace name").fill("QA Workspace");
    await page.getByRole("button", { name: "Create workspace" }).click();
    await expect(workspaceSelect.locator("option:checked")).toHaveText("QA Workspace");

    await workspaceSelect.selectOption({ label: initialWorkspaceName });
    await expect(workspaceSelect.locator("option:checked")).toHaveText(initialWorkspaceName);
  } finally {
    await stopProc(proc);
  }
});
