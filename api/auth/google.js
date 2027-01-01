const crypto = require("node:crypto");
const store = require("../../lib/store");
const { configured, googleConfigured, createOAuthCookie, sendJSON, sendError } = require("../../lib/auth");

module.exports = async function googleStart(req, res) {
  try {
    if (req.method !== "GET") { res.setHeader("Allow", "GET"); return sendJSON(res, 405, { error: "Method not allowed." }); }
    const callbackUrl = new URL(process.env.GOOGLE_REDIRECT_URI || "https://velo-coach-black.vercel.app/api/auth/google/callback");
    const requestHost = String(req.headers?.host || "").split(":")[0].toLowerCase();
    if (requestHost && requestHost !== callbackUrl.hostname.toLowerCase()) {
      return res.redirect(302, `${callbackUrl.origin}/api/auth/google`);
    }
    if (!configured() || !googleConfigured() || !store.isConfigured() || !process.env.GOOGLE_ALLOWED_EMAILS) {
      return res.redirect(302, "/?google_error=not_configured");
    }

    const state = crypto.randomBytes(32).toString("base64url");
    const verifier = crypto.randomBytes(32).toString("base64url");
    const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.search = new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID,
      redirect_uri: process.env.GOOGLE_REDIRECT_URI,
      response_type: "code",
      scope: "openid email profile",
      state,
      code_challenge: challenge,
      code_challenge_method: "S256",
      prompt: "select_account"
    }).toString();
    res.setHeader("Set-Cookie", createOAuthCookie(req, state, verifier));
    return res.redirect(302, url.toString());
  } catch (error) { return sendError(res, error); }
};

