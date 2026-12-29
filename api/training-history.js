const { requireSession, sendJSON, sendError } = require("../lib/auth");
const garmin = require("./garmin");

module.exports = async function trainingHistory(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return sendJSON(res, 405, { error: "Method not allowed." });
  }
  try {
    const session = requireSession(req);
    const offset = Number(req.query?.offset || 0);
    const limit = 100;
    if (!Number.isInteger(offset) || offset < 0 || offset > 100000 || offset % limit !== 0) {
      return sendJSON(res, 400, { error: "Choose a valid training history page." });
    }
    const token = await garmin.getAccessToken(session.uid);
    const target = garmin.url("/activitylist-service/activities/search/activities", {
      start: offset,
      limit,
      startDate: "2000-01-01",
      endDate: new Date().toISOString().slice(0, 10)
    });
    const raw = await garmin.getGarminJSON(token, target);
    const rows = garmin.records(raw, ["activities", "data"]);
    const activities = garmin.safeActivityList(rows);
    return sendJSON(res, 200, {
      activities,
      nextOffset: offset + rows.length,
      hasMore: rows.length === limit
    });
  } catch (error) { return sendError(res, error); }
};

