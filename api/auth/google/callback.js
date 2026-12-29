const crypto = require("node:crypto");
const store = require("../../../lib/store");
const { configured, googleConfigured, oauthPayload, createSessionCookie, clearOAuthCookie, sendJSON, sendError } = require("../../../lib/auth");

const userKey = (uid) => `velocoach:user:${uid}:profile`;
const allowedEmails = () => new Set(String(process.env.GOOGLE_ALLOWED_EMAILS || "").split(/[\s,;]+/).map((value) => value.trim().toLowerCase()).filter(Boolean));

module.exports = async function googleCallback(req, res) {
  try {
    if (req.method !== "GET") { res.setHeader("Allow", "GET"); return sendJSON(res, 405, { error: "Method not allowed." }); }
    if (!configured() || !googleConfigured() || !store.isConfigured()) return sendJSON(res, 503, { error: "Google sign-in isn’t fully configured yet. Check Google OAuth, SESSION_SECRET, and Upstash settings in Vercel." });
    const { code, state, error: providerError } = req.query || {};
    if (providerError) {
      res.setHeader("Set-Cookie", clearOAuthCookie(req));
      return res.redirect(302, "/?google_error=cancelled");
    }
    const oauth = oauthPayload(req, state);
    if (!oauth || typeof code !== "string") return sendJSON(res, 400, { error: "Google sign-in expired or could not be verified. Please try again." });

    const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({
        code,
        client_id: process.env.GOOGLE_CLIENT_ID,
        client_secret: process.env.GOOGLE_CLIENT_SECRET,
        redirect_uri: process.env.GOOGLE_REDIRECT_URI,
        grant_type: "authorization_code",
        code_verifier: oauth.verifier
      }),
      signal: AbortSignal.timeout(12000)
    });
    const tokenPayload = await tokenResponse.json().catch(() => ({}));
    if (!tokenResponse.ok || !tokenPayload.access_token) return sendJSON(res, 502, { error: "Google couldn’t finish sign-in. Please try again." });

    const profileResponse = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { Authorization: `Bearer ${tokenPayload.access_token}`, Accept: "application/json" },
      signal: AbortSignal.timeout(12000)
    });
    const profile = await profileResponse.json().catch(() => ({}));
    const email = String(profile.email || "").trim().toLowerCase();
    if (!profileResponse.ok || !profile.sub || !email || profile.email_verified !== true) return sendJSON(res, 401, { error: "Google didn’t return a verified email address for this account." });
    if (!allowedEmails().has(email)) {
      res.setHeader("Set-Cookie", clearOAuthCookie(req));
      return res.status(403).send("This Google account isn’t on Velo Coach’s private access list. Ask the owner to add your email, then try again.");
    }

    const uid = crypto.createHash("sha256").update(String(profile.sub), "utf8").digest("hex");
    const existing = await store.getJSON(userKey(uid));
    const user = {
      id: uid,
      email,
      name: String(profile.name || email).slice(0, 120),
      picture: typeof profile.picture === "string" ? profile.picture.slice(0, 1000) : "",
      createdAt: existing?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    await store.setJSON(userKey(uid), user);
    res.setHeader("Set-Cookie", [createSessionCookie(req, uid), clearOAuthCookie(req)]);
    return res.redirect(302, "/");
  } catch (error) { return sendError(res, error); }
};

