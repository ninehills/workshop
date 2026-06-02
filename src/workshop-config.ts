import fs from "fs";
import os from "os";
import path from "path";

export interface WorkshopConfig {
  PASSWORD: string;
}

export function resolveWorkshopConfigPath(): string {
  const explicit = process.env.RAINDROP_WORKSHOP_CONFIG;
  if (explicit && explicit.trim()) return explicit;
  return path.join(os.homedir(), ".raindrop", "workshop.config.json");
}

export function loadWorkshopConfig(): { configured: true; config: WorkshopConfig } | { configured: false; error: string } {
  const configPath = resolveWorkshopConfigPath();
  let raw: string;
  try {
    raw = fs.readFileSync(configPath, "utf8");
  } catch {
    return { configured: false, error: "PASSWORD is not configured" };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { configured: false, error: "PASSWORD is not configured" };
  }

  const password = parsed && typeof parsed === "object"
    ? (parsed as Record<string, unknown>).PASSWORD
    : undefined;
  if (typeof password !== "string" || password.length === 0) {
    return { configured: false, error: "PASSWORD is not configured" };
  }
  return { configured: true, config: { PASSWORD: password } };
}
