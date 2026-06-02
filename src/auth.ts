import crypto from "crypto";
import type express from "express";
import { loadWorkshopConfig } from "./workshop-config";

const AUTH_COOKIE = "rd_workshop_auth";
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const sessionSecret = crypto.randomBytes(32).toString("base64url");

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function sign(payload: string): string {
  return crypto.createHmac("sha256", sessionSecret).update(payload).digest("base64url");
}

function makeToken(): string {
  const payload = JSON.stringify({ exp: Date.now() + SESSION_TTL_MS, nonce: crypto.randomBytes(16).toString("base64url") });
  const encoded = Buffer.from(payload).toString("base64url");
  return `${encoded}.${sign(encoded)}`;
}

function verifyToken(token: string | undefined): boolean {
  if (!token) return false;
  const [encoded, signature] = token.split(".");
  if (!encoded || !signature) return false;
  const expected = sign(encoded);
  if (!safeEqual(signature, expected)) return false;
  try {
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as { exp?: unknown };
    return typeof payload.exp === "number" && payload.exp > Date.now();
  } catch {
    return false;
  }
}

export function isRequestAuthenticated(req: express.Request): boolean {
  return verifyToken(parseCookies(req.headers.cookie)[AUTH_COOKIE]);
}

export function isCookieHeaderAuthenticated(cookieHeader: string | undefined): boolean {
  return verifyToken(parseCookies(cookieHeader)[AUTH_COOKIE]);
}

export function setAuthCookie(req: express.Request, res: express.Response): void {
  res.cookie(AUTH_COOKIE, makeToken(), {
    httpOnly: true,
    sameSite: "lax",
    secure: req.secure || req.headers["x-forwarded-proto"] === "https",
    maxAge: SESSION_TTL_MS,
    path: "/",
  });
}

export function clearAuthCookie(res: express.Response): void {
  res.clearCookie(AUTH_COOKIE, { path: "/" });
}

export function checkPassword(input: string): boolean {
  const loaded = loadWorkshopConfig();
  if (!loaded.configured) return false;
  return safeEqual(input, loaded.config.PASSWORD);
}

export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  const max = Math.max(left.length, right.length);
  const paddedLeft = Buffer.concat([left, Buffer.alloc(max - left.length)]);
  const paddedRight = Buffer.concat([right, Buffer.alloc(max - right.length)]);
  return crypto.timingSafeEqual(paddedLeft, paddedRight) && left.length === right.length;
}
