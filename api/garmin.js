const { requireSession, sendJSON, sendError } = require("../lib/auth");
const store = require("../lib/store");
const { decryptSecret } = require("../lib/secrets");

const GARMIN_BASE = "https://personal.connectapi.garmin.com";
const TOKEN_PATH = "/personalapitoken-service/personal-api/personal-api-key/token";

function parseDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T12:00:00Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}
function dateString(date) { return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`; }
function url(path, params) {
  const target = new URL(`${GARMIN_BASE}${path}`);
  if (params) for (const [key, value] of Object.entries(params)) target.searchParams.set(key, String(value));
  return target;
}
async function getAccessToken(userId, keyOverride) {
  if (typeof userId !== "string" || !/^[a-f0-9]{64}$/.test(userId)) {
    const error = new Error("Sign in to connect your Garmin account.");
    error.statusCode = 401;
    throw error;
  }
  let key = keyOverride;
  if (key === undefined) {
    const encrypted = await store.getJSON(`velocoach:user:${userId}:garmin-key`);
    key = decryptSecret(encrypted);
  }
  if (!key) {
    const error = new Error("Connect your Garmin account by adding your Personal API key first.");
    error.statusCode = 409;
    throw error;
  }
  const response = await fetch(`${GARMIN_BASE}${TOKEN_PATH}`, {
    method: "POST",
    headers: { Authorization: `ApiKey ${key}`, Accept: "*/*" },
    cache: "no-store",
    signal: AbortSignal.timeout(12000)
  });
  const text = (await response.text()).trim();
  if (!response.ok || !text) {
    const error = new Error(response.status === 429 ? "Garmin is limiting requests right now. Please wait a little before syncing again." : "Garmin couldn’t issue an access token. Check that the Personal API key is current and copied correctly.");
    error.statusCode = response.status === 429 ? 429 : 502;
    throw error;
  }
  try {
    const parsed = JSON.parse(text);
    if (parsed.access_token) return parsed.access_token;
  } catch { /* Garmin currently returns the access token as plain text. */ }
  return text;
}
async function getGarminJSON(token, target) {
  const response = await fetch(target, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(12000)
  });
  if (response.status === 204 || response.status === 404) return null;
  if (!response.ok) {
    const error = new Error(response.status === 429 ? "Garmin is limiting requests right now. Please wait a little before syncing again." : `Garmin data request failed (${response.status}).`);
    error.statusCode = response.status === 429 ? 429 : response.status === 401 ? 502 : response.status;
    throw error;
  }
  const text = await response.text();
  if (!text) return null;
  try { return JSON.parse(text); } catch {
    const error = new Error("Garmin returned an unexpected data response.");
    error.statusCode = 502;
    throw error;
  }
}
function records(payload, keys = []) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== "object") return [];
  for (const key of keys) if (Array.isArray(payload[key])) return payload[key];
  for (const value of Object.values(payload)) if (Array.isArray(value)) return value;
  return [payload];
}
function findByKey(value, keys) {
  const sought = new Set(keys.map((key) => key.toLowerCase()));
  const stack = [value];
  while (stack.length) {
    const current = stack.pop();
    if (!current || typeof current !== "object") continue;
    if (Array.isArray(current)) { for (const child of current) stack.push(child); continue; }
    for (const [key, child] of Object.entries(current)) {
      if (sought.has(key.toLowerCase())) {
        if (typeof child === "number" && Number.isFinite(child)) return child;
        if (typeof child === "string" && child.trim() !== "" && Number.isFinite(Number(child))) return Number(child);
      }
      if (child && typeof child === "object") stack.push(child);
    }
  }
  return null;
}
function rowForDate(payload, date, keys = []) {
  const list = records(payload, keys);
  return list.find((row) => String(row.calendarDate || row.calendar_date || row.date || row.startDate || "").slice(0, 10) === date) || list[list.length - 1] || null;
}
function sleepScore(payload) {
  const explicit = findByKey(payload, ["sleepScore", "sleepScoreValue", "overallScore"]);
  if (explicit !== null) return explicit;
  const stack = [payload];
  while (stack.length) {
    const current = stack.pop();
    if (!current || typeof current !== "object") continue;
    if (Array.isArray(current)) { for (const child of current) stack.push(child); continue; }
    const label = String(current.qualifierKey || current.scoreType || current.key || current.type || "").toLowerCase();
    if ((label === "overall" || label.includes("overall")) && Number.isFinite(Number(current.value))) return Number(current.value);
    for (const value of Object.values(current)) if (value && typeof value === "object") stack.push(value);
  }
  return null;
}
function cleanActivity(activity) {
  const id = activity.activityId || activity.activityIdLong || activity.id;
  const type = activity.activityType?.typeKey || activity.activityType?.typeName || activity.activityTypeDTO?.typeKey || activity.activityTypeDTO?.typeName || "Activity";
  const start = activity.startTimeLocal || activity.startTimeGMT || activity.startDate || activity.calendarDate || "";
  return {
    id: id ? String(id) : "",
    name: String(activity.activityName || activity.name || type).slice(0, 140),
    sport: String(type).slice(0, 60),
    date: String(start).slice(0, 10),
    durationMinutes: Math.max(0, Math.round(Number(activity.duration || activity.movingDuration || activity.elapsedDuration || 0) / 60)),
    distanceKm: Math.max(0, Number(activity.distance || 0) / 1000),
    url: id ? `https://connect.garmin.com/modern/activity/${encodeURIComponent(String(id))}` : ""
  };
}
function normalizedMetrics(summary, sleep, hrv, bodyBattery) {
  const sleepSeconds = findByKey(sleep, ["sleepTimeSeconds", "sleepDurationSeconds", "totalSleepSeconds"]);
  const dailySummary = summary || {};
  const hrvRecord = hrv || {};
  const batteryRecord = bodyBattery || {};
  return {
    sleepHours: sleepSeconds === null ? null : Math.round((sleepSeconds / 3600) * 10) / 10,
    sleepScore: sleepScore(sleep),
    hrv: findByKey(hrvRecord, ["lastNightAvg", "lastNightAverage", "lastNightAvgValue", "weeklyAvg"]),
    hrvBaseline: findByKey(hrvRecord, ["weeklyAvg", "weeklyAverage", "lastNightAvg"]),
    bodyBattery: findByKey(batteryRecord, ["bodyBatteryMostRecentValue", "mostRecentValue", "bodyBatteryValue", "currentValue", "high"]),
    restingHeartRate: findByKey(dailySummary, ["restingHeartRate", "restingHr"]),
    stressLevel: findByKey(dailySummary, ["averageStressLevel", "averageStress", "stressLevel"])
  };
}
function safeActivityList(payload) {
  return records(payload, ["activities", "data"]).map(cleanActivity).filter((activity) => activity.id && activity.date && activity.durationMinutes > 0).sort((a, b) => b.date.localeCompare(a.date));
}

module.exports = async function garmin(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return sendJSON(res, 405, { error: "Method not allowed." });
  }
  try {
    const session = requireSession(req);
    const date = parseDate(req.query?.date) || new Date();
    const days = Math.max(7, Math.min(28, Number(req.query?.days) || 28));
    const startDate = new Date(date);
    startDate.setUTCDate(startDate.getUTCDate() - (days - 1));
    const start = dateString(startDate);
    const end = dateString(date);
    const token = await getAccessToken(session.uid);
    const requests = [
      getGarminJSON(token, url("/usersummary-service/v2/dailysummaries", { startDate: start, endDate: end })),
      getGarminJSON(token, url("/sleep-service/sleep/dailySleepSummariesByDate", { startDate: start, endDate: end })),
      getGarminJSON(token, url(`/hrv-service/hrv/daily/${start}/${end}`)),
      getGarminJSON(token, url("/wellness-service/wellness/bodyBattery/reports/daily", { startDate: start, endDate: end })),
      getGarminJSON(token, url("/activitylist-service/activities/search/activities", { start: 0, limit: 100, startDate: start, endDate: end }))
    ];
    const results = await Promise.allSettled(requests);
    const names = ["daily summary", "sleep", "HRV", "Body Battery", "activities"];
    const failed = results.map((result, index) => result.status === "rejected" ? { name: names[index], error: result.reason } : null).filter(Boolean);
    const rateLimit = failed.find((item) => item.error?.statusCode === 429);
    if (rateLimit) throw rateLimit.error;
    const succeeded = results.filter((result) => result.status === "fulfilled").length;
    if (!succeeded) throw failed[0]?.error || new Error("Garmin didn’t return any data.");
    const values = results.map((result) => result.status === "fulfilled" ? result.value : null);
    const summary = rowForDate(values[0], end, ["data", "dailysummaries", "dailySummaries"]);
    const sleep = rowForDate(values[1], end, ["sleepSummaries", "dailySleepSummaries", "data"]);
    const hrv = rowForDate(values[2], end, ["hrvSummaries", "data"]);
    const battery = rowForDate(values[3], end, ["bodyBatteryDailyReports", "dailyReports", "data"]);
    const metrics = normalizedMetrics(summary, sleep, hrv, battery);
    const activities = safeActivityList(values[4]);
    return sendJSON(res, 200, {
      source: "Garmin Connect",
      date: end,
      rangeDays: days,
      updatedAt: new Date().toISOString(),
      metrics,
      activities,
      partial: failed.length > 0
    });
  } catch (error) { return sendError(res, error); }
};

module.exports.getAccessToken = getAccessToken;
module.exports.getGarminJSON = getGarminJSON;
module.exports.url = url;
module.exports.records = records;
module.exports.findByKey = findByKey;
module.exports.safeActivityList = safeActivityList;

