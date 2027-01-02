const { createHash } = require("node:crypto");
const store = require("../lib/store");
const { configured, googleConfigured, getSession, clearSessionCookie, sendJSON, sendError } = require("../lib/auth");

const userKey = (uid) => `velocoach:user:${uid}:profile`;
const garminKey = (uid) => `velocoach:user:${uid}:garmin-key`;

// Default for the owner's verified Google account. Device preferences take priority.
const epicOwner = "ab458973036489c631e71188f004f5153c4402fc859d7c7de38ce19f51fb9777";

module.exports = async function session(req, res) {
  if (req.method === "DELETE") {
    res.setHeader("Set-Cookie", clearSessionCookie(req));
    return sendJSON(res, 200, { authenticated: false });
  }
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET, DELETE");
    return sendJSON(res, 405, { error: "Method not allowed." });
  }
  try {
    if (!configured()) return sendJSON(res, 200, { authenticated: false, configured: false, googleConfigured: googleConfigured(), storageConfigured: store.isConfigured() });
    const session = getSession(req);
    if (!session) return sendJSON(res, 200, { authenticated: false, configured: true, googleConfigured: googleConfigured(), storageConfigured: store.isConfigured() });
    const [user, encryptedKey] = await Promise.all([store.getJSON(userKey(session.uid)), store.getJSON(garminKey(session.uid))]);
    if (!user) return sendJSON(res, 200, { authenticated: false, configured: true, googleConfigured: googleConfigured(), storageConfigured: store.isConfigured() });
    return sendJSON(res, 200, {
      authenticated: true,
      epicDefault: createHash("sha256").update(user.email || "").digest("hex") === epicOwner,
      user: { id: user.id, email: user.email, name: user.name, picture: user.picture },
      garminConnected: Boolean(encryptedKey?.data)
    });
  } catch (error) { return sendError(res, error); }
};

