const crypto = require("node:crypto");

const COOKIE_NAME = "velocoach_session";
const SESSION_SECONDS = 60 * 60 * 24 * 30;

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
  return Boolean(process.env.APP_PASSWORD && process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 32);
}

function validSession(req) {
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
    return Number.isInteger(session.exp) && session.exp > Math.floor(Date.now() / 1000);
  } catch {
    return false;
  }
}

function createSessionCookie(req) {
  const payload = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + SESSION_SECONDS, nonce: crypto.randomBytes(12).toString("hex") })).toString("base64url");
  const secure = process.env.VERCEL === "1" || req.headers?.["x-forwarded-proto"] === "https";
  return `${COOKIE_NAME}=${payload}.${signature(payload)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_SECONDS}${secure ? "; Secure" : ""}`;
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
    const error = new Error("Private access isn’t configured yet. Add APP_PASSWORD and a 32-character SESSION_SECRET in Vercel.");
    error.statusCode = 503;
    throw error;
  }
  if (!validSession(req)) {
    const error = new Error("Sign in to access your private training data.");
    error.statusCode = 401;
    throw error;
  }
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

module.exports = { COOKIE_NAME, configured, createSessionCookie, clearSessionCookie, constantTimeEqual, cookieValue, requireSession, readBody, sendJSON, sendError, validSession };
