const { configured, createSessionCookie, clearSessionCookie, constantTimeEqual, readBody, sendJSON, sendError, validSession } = require("../lib/auth");

module.exports = async function session(req, res) {
  if (req.method === "GET") {
    res.setHeader("Cache-Control", "no-store, max-age=0");
    return sendJSON(res, 200, { authenticated: validSession(req), configured: configured() });
  }
  if (req.method === "DELETE") {
    res.setHeader("Set-Cookie", clearSessionCookie(req));
    return sendJSON(res, 200, { authenticated: false });
  }
  if (req.method !== "POST") {
    res.setHeader("Allow", "GET, POST, DELETE");
    return sendJSON(res, 405, { error: "Method not allowed." });
  }
  if (!configured()) return sendJSON(res, 503, { error: "Private access isn’t configured yet. Add APP_PASSWORD and a 32-character SESSION_SECRET in Vercel." });
  const password = readBody(req).password;
  if (typeof password !== "string" || !constantTimeEqual(password, process.env.APP_PASSWORD)) return sendJSON(res, 401, { error: "That password didn’t match." });
  res.setHeader("Set-Cookie", createSessionCookie(req));
  return sendJSON(res, 200, { authenticated: true });
};
