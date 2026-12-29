const { requireSession, sendJSON, sendError } = require("../lib/auth");
const garmin = require("./garmin");

function parseDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T12:00:00Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}
function dateString(date) { return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`; }
function nextDay(date, offset) { const result = new Date(date); result.setUTCDate(result.getUTCDate() + offset); return result; }
function rowDate(row) { return String(row?.calendarDate || row?.calendar_date || row?.date || row?.startDate || "").slice(0, 10); }

module.exports = async function trends(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return sendJSON(res, 405, { error: "Method not allowed." });
  }
  try {
    const session = requireSession(req);
    const start = parseDate(req.query?.start);
    const end = parseDate(req.query?.end);
    if (!start || !end || start > end) return sendJSON(res, 400, { error: "Choose a valid trend date range." });
    const days = Math.round((end - start) / 86400000) + 1;
    if (days > 185) return sendJSON(res, 400, { error: "Trend ranges can include up to six months." });

    const token = await garmin.getAccessToken(session.uid);
    const sleepWindows = [];
    for (let cursor = new Date(start); cursor <= end;) {
      const chunkEnd = new Date(Math.min(end.getTime(), nextDay(cursor, 30).getTime()));
      sleepWindows.push({ start: dateString(cursor), end: dateString(chunkEnd) });
      cursor = nextDay(chunkEnd, 1);
    }
    const [sleepResults, activityResults] = await Promise.all([
      Promise.allSettled(sleepWindows.map((range) => garmin.getGarminJSON(token, garmin.url("/sleep-service/sleep/dailySleepSummariesByDate", { startDate: range.start, endDate: range.end })))),
      (async () => {
        const all = [];
        let partial = false;
        for (let page = 0; page < 6; page++) {
          const raw = await garmin.getGarminJSON(token, garmin.url("/activitylist-service/activities/search/activities", { start: page * 100, limit: 100, startDate: dateString(start), endDate: dateString(end) }));
          const rows = garmin.records(raw, ["activities", "data"]);
          all.push(...rows);
          if (rows.length < 100) return { activities: garmin.safeActivityList(all), partial };
        }
        partial = true;
        return { activities: garmin.safeActivityList(all), partial };
      })()
    ]);
    const failedSleep = sleepResults.filter((item) => item.status === "rejected");
    const rateLimit = failedSleep.find((item) => item.reason?.statusCode === 429);
    if (rateLimit) throw rateLimit.reason;
    if (failedSleep.length === sleepResults.length && activityResults.activities.length === 0) throw failedSleep[0]?.reason || new Error("Garmin didn’t return trend data.");

    const sleepByDate = new Map();
    for (const result of sleepResults) {
      if (result.status !== "fulfilled") continue;
      for (const row of garmin.records(result.value, ["sleepSummaries", "dailySleepSummaries", "data"])) {
        const date = rowDate(row);
        const seconds = garmin.findByKey(row, ["sleepTimeSeconds", "sleepDurationSeconds", "totalSleepSeconds"]);
        if (/^\d{4}-\d{2}-\d{2}$/.test(date) && seconds !== null) sleepByDate.set(date, Math.round((seconds / 3600) * 10) / 10);
      }
    }
    return sendJSON(res, 200, {
      start: dateString(start),
      end: dateString(end),
      sleep: [...sleepByDate.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, sleepHours]) => ({ date, sleepHours })),
      activities: activityResults.activities,
      sleepPartial: failedSleep.length > 0,
      activitiesPartial: activityResults.partial
    });
  } catch (error) { return sendError(res, error); }
};

