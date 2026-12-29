const { requireSession, readBody, sendJSON, sendError } = require("../lib/auth");
const store = require("../lib/store");
const { encryptSecret } = require("../lib/secrets");
const { getAccessToken } = require("./garmin");

const keyFor = (uid) => `velocoach:user:${uid}:garmin-key`;

module.exports = async function garminKey(req, res) {
  try {
    const session = requireSession(req);
    if (req.method === "GET") {
      const saved = await store.getJSON(keyFor(session.uid));
      return sendJSON(res, 200, { connected: Boolean(saved?.data), updatedAt: saved?.updatedAt || null });
    }
    if (req.method === "DELETE") {
      await store.deleteKey(keyFor(session.uid));
      return sendJSON(res, 200, { connected: false });
    }
    if (req.method !== "POST") {
      res.setHeader("Allow", "GET, POST, DELETE");
      return sendJSON(res, 405, { error: "Method not allowed." });
    }
    const body = readBody(req);
    const apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
    if (apiKey.length < 12 || apiKey.length > 4096) return sendJSON(res, 400, { error: "Paste the Garmin Personal API key shown when you created it." });
    const encrypted = encryptSecret(apiKey);
    await getAccessToken(session.uid, apiKey);
    await store.setJSON(keyFor(session.uid), { ...encrypted, updatedAt: new Date().toISOString() });
    return sendJSON(res, 200, { connected: true });
  } catch (error) { return sendError(res, error); }
};

