const { requireSession, readBody, sendJSON, sendError } = require("../lib/auth");
const store = require("../lib/store");

function validDate(value) { return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T12:00:00Z`)); }
function validCheckin(value) {
  return value && typeof value === "object" &&
    ["energy", "soreness", "stress"].every((key) => Number.isInteger(Number(value[key])) && Number(value[key]) >= 1 && Number(value[key]) <= 5);
}

module.exports = async function checkin(req, res) {
  try {
    const session = requireSession(req);
    if (req.method === "GET") {
      const date = req.query?.date;
      if (!validDate(date)) return sendJSON(res, 400, { error: "Choose a valid check-in date." });
      const checkin = await store.getJSON(`velocoach:user:${session.uid}:checkin:${date}`);
      return sendJSON(res, 200, { checkin });
    }
    if (req.method === "POST") {
      const body = readBody(req);
      if (!validDate(body.date) || !validCheckin(body.checkin)) return sendJSON(res, 400, { error: "Check-in details are incomplete or out of range." });
      const checkin = { energy: Number(body.checkin.energy), soreness: Number(body.checkin.soreness), stress: Number(body.checkin.stress), updatedAt: new Date().toISOString() };
      await store.setJSON(`velocoach:user:${session.uid}:checkin:${body.date}`, checkin);
      return sendJSON(res, 200, { checkin });
    }
    res.setHeader("Allow", "GET, POST");
    return sendJSON(res, 405, { error: "Method not allowed." });
  } catch (error) { return sendError(res, error); }
};

