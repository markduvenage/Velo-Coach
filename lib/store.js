const primaryUrl = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const primaryToken = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

function isConfigured() { return Boolean(primaryUrl && primaryToken); }

async function command(parts) {
  if (!isConfigured()) {
    const error = new Error("Persistent storage isn’t configured yet. Connect an Upstash Redis database to this Vercel project.");
    error.statusCode = 503;
    throw error;
  }
  const response = await fetch(primaryUrl, {
    method: "POST",
    headers: { Authorization: `Bearer ${primaryToken}`, "Content-Type": "application/json" },
    body: JSON.stringify(parts),
    cache: "no-store"
  });
  if (!response.ok) {
    const error = new Error("Private storage request failed.");
    error.statusCode = response.status === 401 ? 503 : 502;
    throw error;
  }
  const result = await response.json();
  if (result.error) {
    const error = new Error("Private storage rejected the request.");
    error.statusCode = 502;
    throw error;
  }
  return result.result;
}

async function getJSON(key) {
  const value = await command(["GET", key]);
  if (value === null || value === undefined) return null;
  try { return JSON.parse(value); } catch { return null; }
}

async function setJSON(key, value) { return command(["SET", key, JSON.stringify(value)]); }
async function deleteKey(key) { return command(["DEL", key]); }

module.exports = { isConfigured, command, getJSON, setJSON, deleteKey };
