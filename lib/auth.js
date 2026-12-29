const crypto = require("node:crypto");

const COOKIE_NAME = "velocoach_session";
const OAUTH_COOKIE_NAME = "velocoach_google_oauth";
const SESSION_SECONDS = 60 * 60 * 24 * 30;
const OAUTH_SECONDS = 60 * 10;

function cookieValue(req, name) {
  const header = req.headers?.cookie || "";
  for (const item of header.split(";")) {
    const separator = item.indexOf("=");
    if (separator < 0) continue;
    if (item.slice(0, separator).trim() === name) return decodeURIComponent(item.slice(separator + 1).trim());
  }
  return "";
}

function signature(value) {
  return crypto.createHmac("sha256", process.env.SESSION_SECRET || "").update(value).digest("base64url");
}

function configured() {
  return Boolean(process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 32);
}

function googleConfigured() {
  return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && process.env.GOOGLE_REDIRECT_URI);
}

function getSession(req) {
  if (!configured()) return false;
  const token = cookieValue(req, COOKIE_NAME);
  const [payload, suppliedSignature, extra] = token.split(".");
  if (!payload || !suppliedSignature || extra) return false;
  const expectedSignature = signature(payload);
  const left = Buffer.from(suppliedSignature);
  const right = Buffer.from(expectedSignature);
  if (left.length !== right.length || !crypto.timingSafeEqual(left, right)) return false;
  try {
    const session = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return typeof session.uid === "string" && /^[a-f0-9]{64}$/.test(session.uid) && Number.isInteger(session.exp) && session.exp > Math.floor(Date.now() / 1000) ? session : null;
  } catch {
    return null;
  }
}

function validSession(req) { return Boolean(getSession(req)); }

function createSessionCookie(req, uid) {
  const payload = Buffer.from(JSON.stringify({ uid, exp: Math.floor(Date.now() / 1000) + SESSION_SECONDS, nonce: crypto.randomBytes(12).toString("hex") })).toString("base64url");
  const secure = process.env.VERCEL === "1" || req.headers?.["x-forwarded-proto"] === "https";
  return `${COOKIE_NAME}=${payload}.${signature(payload)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_SECONDS}${secure ? "; Secure" : ""}`;
}

function oauthPayload(req, suppliedState) {
  const token = cookieValue(req, OAUTH_COOKIE_NAME);
  const [payload, suppliedSignature, extra] = token.split(".");
  if (!payload || !suppliedSignature || extra) return null;
  const expectedSignature = signature(payload);
  if (!constantTimeEqual(suppliedSignature, expectedSignature)) return null;
  try {
    const value = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (typeof value.state !== "string" || !constantTimeEqual(value.state, String(suppliedState || "")) || typeof value.verifier !== "string" || value.exp <= Math.floor(Date.now() / 1000)) return null;
    return value;
  } catch { return null; }
}

function createOAuthCookie(req, state, verifier) {
  const payload = Buffer.from(JSON.stringify({ state, verifier, exp: Math.floor(Date.now() / 1000) + OAUTH_SECONDS })).toString("base64url");
  const secure = process.env.VERCEL === "1" || req.headers?.["x-forwarded-proto"] === "https";
  return `${OAUTH_COOKIE_NAME}=${payload}.${signature(payload)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${OAUTH_SECONDS}${secure ? "; Secure" : ""}`;
}

function clearOAuthCookie(req) {
  const secure = process.env.VERCEL === "1" || req.headers?.["x-forwarded-proto"] === "https";
  return `${OAUTH_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`;
}

function clearSessionCookie(req) {
  const secure = process.env.VERCEL === "1" || req.headers?.["x-forwarded-proto"] === "https";
  return `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`;
}

function constantTimeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function requireSession(req) {
  if (!configured()) {
    const error = new Error("Private access isn’t configured yet. Add a 32-character SESSION_SECRET in Vercel.");
    error.statusCode = 503;
    throw error;
  }
  const session = getSession(req);
  if (!session) {
    const error = new Error("Sign in to access your private training data.");
    error.statusCode = 401;
    throw error;
  }
  return session;
}

function readBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  if (typeof req.body === "string") {
    try { return JSON.parse(req.body); } catch { return {}; }
  }
  return {};
}

function sendJSON(res, statusCode, body) {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.status(statusCode).json(body);
}

function sendError(res, error) {
  sendJSON(res, error.statusCode || 500, { error: error.message || "Something went wrong." });
}

module.exports = { COOKIE_NAME, OAUTH_COOKIE_NAME, configured, googleConfigured, createSessionCookie, clearSessionCookie, createOAuthCookie, clearOAuthCookie, oauthPayload, constantTimeEqual, cookieValue, getSession, requireSession, readBody, sendJSON, sendError, validSession };

