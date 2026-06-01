import fs from "fs";
import path from "path";
import crypto from "crypto";

export type WorkshopMode = "local" | "server";

export function workshopMode(): WorkshopMode {
  return process.env.RAINDROP_WORKSHOP_MODE === "server" ? "server" : "local";
}

export function isServerMode(): boolean {
  return workshopMode() === "server";
}

export function isAgentReplayEnabled(): boolean {
  if (isServerMode()) return process.env.RAINDROP_AGENT_REPLAY_ENABLED === "1";
  return process.env.RAINDROP_AGENT_REPLAY_ENABLED !== "0";
}

export interface WorkshopConfig {
  password: string | null;
}

let cachedConfig: WorkshopConfig | null = null;
let cachedConfigKey: string | null = null;

function parseConfigFile(filePath: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!fs.existsSync(filePath)) return out;
  const text = fs.readFileSync(filePath, "utf8");
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    let value = match[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    out[match[1]] = value;
  }
  return out;
}

export function loadWorkshopConfig(): WorkshopConfig {
  const configPath = process.env.RAINDROP_WORKSHOP_CONFIG
    ? path.resolve(process.env.RAINDROP_WORKSHOP_CONFIG)
    : path.resolve(process.cwd(), "workshop.env");
  const key = `${configPath}:${process.env.PASSWORD ?? ""}`;
  if (cachedConfig && cachedConfigKey === key) return cachedConfig;
  const parsed = parseConfigFile(configPath);
  cachedConfig = {
    password: (parsed.PASSWORD ?? process.env.PASSWORD ?? "").trim() || null,
  };
  cachedConfigKey = key;
  return cachedConfig;
}

export function hasPassword(): boolean {
  return !!loadWorkshopConfig().password;
}

function authSecret(password: string): string {
  return crypto.createHash("sha256").update(`raindrop-workshop:${password}`).digest("hex");
}

export function createAuthCookieValue(password: string): string {
  const issuedAt = String(Date.now());
  const sig = crypto.createHmac("sha256", authSecret(password)).update(issuedAt).digest("hex");
  return `${issuedAt}.${sig}`;
}

export function verifyAuthCookieValue(value: string | undefined, password: string): boolean {
  if (!value) return false;
  const [issuedAt, sig] = value.split(".");
  if (!issuedAt || !sig) return false;
  const ts = Number(issuedAt);
  if (!Number.isFinite(ts) || ts < Date.now() - 7 * 24 * 60 * 60 * 1000) return false;
  const expected = crypto.createHmac("sha256", authSecret(password)).update(issuedAt).digest("hex");
  const actualBuffer = Buffer.from(sig);
  const expectedBuffer = Buffer.from(expected);
  return actualBuffer.length === expectedBuffer.length && crypto.timingSafeEqual(actualBuffer, expectedBuffer);
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (!name) continue;
    out[name] = decodeURIComponent(rest.join("="));
  }
  return out;
}

export function featureDisabled(res: { status: (code: number) => { json: (body: unknown) => void } }): void {
  res.status(404).json({ error: "feature disabled in server mode", code: "feature_disabled" });
}
