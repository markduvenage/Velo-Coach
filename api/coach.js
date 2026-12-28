const { requireSession, readBody, sendJSON, sendError } = require("../lib/auth");

const planSchema = {
  type: "object",
  additionalProperties: false,
  required: ["title", "sport", "duration_minutes", "intensity", "summary", "rationale", "steps", "route_distance_km", "route_mode"],
  properties: {
    title: { type: "string" },
    sport: { type: "string" },
    duration_minutes: { type: "integer" },
    intensity: { type: "string" },
    summary: { type: "string" },
    rationale: { type: "string" },
    steps: { type: "array", items: { type: "object", additionalProperties: false, required: ["label", "detail"], properties: { label: { type: "string" }, detail: { type: "string" } } } },
    route_distance_km: { type: "number" },
    route_mode: { type: "string", enum: ["bicycle", "pedestrian", "none"] }
  }
};

function cleanNumber(value, min = 0, max = 10000) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : null;
}

function cleanContext(body) {
  const metrics = body.metrics && typeof body.metrics === "object" ? body.metrics : {};
  const checkin = body.checkin && typeof body.checkin === "object" ? body.checkin : {};
  const allowedMetrics = ["sleepHours", "sleepScore", "hrv", "hrvBaseline", "bodyBattery", "restingHeartRate", "stressLevel"];
  const cleanMetrics = {};
  for (const key of allowedMetrics) cleanMetrics[key] = cleanNumber(metrics[key], 0, 300);
  return {
    date: typeof body.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : new Date().toISOString().slice(0, 10),
    goal: typeof body.goal === "string" ? body.goal.trim().slice(0, 240) : "Build sustainable aerobic fitness",
    readinessEstimate: cleanNumber(body.readinessEstimate, 0, 100),
    metrics: cleanMetrics,
    checkinProvided: body.checkinProvided === true,
    checkin: body.checkinProvided === true
      ? { energy: cleanNumber(checkin.energy, 1, 5), soreness: cleanNumber(checkin.soreness, 1, 5), stress: cleanNumber(checkin.stress, 1, 5) }
      : null,
    activities: (Array.isArray(body.activities) ? body.activities : []).slice(0, 28).map((item) => ({
      date: typeof item.date === "string" ? item.date.slice(0, 10) : "",
      sport: typeof item.sport === "string" ? item.sport.slice(0, 40) : "Activity",
      name: typeof item.name === "string" ? item.name.slice(0, 80) : "",
      durationMinutes: cleanNumber(item.durationMinutes, 0, 1440),
      distanceKm: cleanNumber(item.distanceKm, 0, 1000)
    }))
  };
}

module.exports = async function coach(req, res) {
  try {
    requireSession(req);
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST");
      return sendJSON(res, 405, { error: "Method not allowed." });
    }
    if (!process.env.OPENAI_API_KEY) return sendJSON(res, 503, { error: "AI coaching isn’t configured yet. Add OPENAI_API_KEY in Vercel, then redeploy." });

    const context = cleanContext(readBody(req));
    const openaiResponse = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "gpt-6-luna",
        store: false,
        max_output_tokens: 1200,
        instructions: "You are a cautious personal endurance training coach. Use the supplied Garmin summaries, recent activities, daily check-in when provided, and stated goal to make one practical plan for the selected day. Treat missing values and an unprovided check-in as unknown; never treat app defaults as real measurements. Keep intensity conservative when sleep, recovery, soreness, stress, or recent load suggest fatigue. Never diagnose illness or injury. Avoid exact pace or heart-rate prescriptions unless the data supports it. Give 2 to 4 clear steps. If recovery or missing data makes outdoor training a poor choice, set route_mode to none and route_distance_km to 0. Otherwise choose bicycle for cycling goals or pedestrian for run/walk goals and give a reasonable total route distance in km. Do not ask for or invent a location. Return only the requested structured plan.",
        input: [{ role: "user", content: [{ type: "input_text", text: `Create today’s training plan from this context:\n${JSON.stringify(context)}` }] }],
        text: { format: { type: "json_schema", name: "daily_training_plan", strict: true, schema: planSchema } }
      })
    });

    const result = await openaiResponse.json().catch(() => ({}));
    if (!openaiResponse.ok) {
      const status = openaiResponse.status === 401 ? 503 : openaiResponse.status === 429 ? 503 : 502;
      return sendJSON(res, status, { error: openaiResponse.status === 401 ? "OpenAI rejected the configured API key. Check OPENAI_API_KEY in Vercel." : openaiResponse.status === 429 ? "OpenAI is temporarily rate limited. Please try again shortly." : "OpenAI couldn’t create a plan right now. Please try again." });
    }
    const outputText = (result.output || []).flatMap((item) => item.content || []).find((item) => item.type === "output_text")?.text;
    if (!outputText) return sendJSON(res, 502, { error: "OpenAI returned no training plan. Please try again." });
    let plan;
    try { plan = JSON.parse(outputText); } catch { return sendJSON(res, 502, { error: "The training plan response could not be read. Please try again." }); }
    return sendJSON(res, 200, { plan });
  } catch (error) { return sendError(res, error); }
};
