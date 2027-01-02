const demo = {
  metrics: { sleepHours: 7.8, sleepScore: 82, hrv: 58, hrvBaseline: 54, bodyBattery: 76, restingHeartRate: 49, stressLevel: 32 },
  checkin: { energy: 4, soreness: 2, stress: 2 },
  activities: [
    { id: "demo-1", name: "Easy run", sport: "Run", date: daysAgo(1), durationMinutes: 42, distanceKm: 5.8, url: "#" },
    { id: "demo-2", name: "Outdoor ride", sport: "Ride", date: daysAgo(2), durationMinutes: 72, distanceKm: 28.4, url: "#" },
    { id: "demo-3", name: "Progression run", sport: "Run", date: daysAgo(3), durationMinutes: 48, distanceKm: 7.1, url: "#" },
    { id: "demo-4", name: "Strength training", sport: "WeightTraining", date: daysAgo(5), durationMinutes: 52, distanceKm: 0, url: "#" },
    { id: "demo-5", name: "Recovery jog", sport: "Run", date: daysAgo(6), durationMinutes: 44, distanceKm: 6.2, url: "#" }
  ]
};

let activities = demo.activities;
let currentMetrics = { ...demo.metrics };
let currentCheckin = { ...demo.checkin };
let hasUserCheckin = false;
let selectedOffset = 0;
let authenticated = false;
let currentUser = null;
let currentUserId = "";
let garminConnected = false;
let liveGarmin = false;
let syncError = "";
let currentAiPlan = null;
let currentAiPlanDate = "";
let selectedTrendPeriod = "week";
let trendCache = {};
let epicPlan, epicError = false, garminDate = "", garminPartial = false;
let lastRequest, lastPlan;
const epicKey = () => goalStorageKey() + ":epic";
const usingEpic = () => $("epicEnabled").checked;

const $ = (id) => document.getElementById(id);
function localDateKey(date) { return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`; }
function daysAgo(count) { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - count); return localDateKey(d); }
function selectedDate() { const date = new Date(); date.setHours(12, 0, 0, 0); date.setDate(date.getDate() + selectedOffset); return date; }
function fmtDate(date, options = { month: "long", day: "numeric" }) { return new Intl.DateTimeFormat(undefined, options).format(date); }
function escapeHtml(value) { return String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch])); }
function showModal(id) { $(id).hidden = false; document.body.classList.add("modal-open"); const first = $(id).querySelector("input,button,a"); if (first) setTimeout(() => first.focus(), 30); }
function hideModal(id) { $(id).hidden = true; if (!["modalBackdrop", "connectBackdrop", "loginBackdrop"].some((x) => !$(x).hidden)) document.body.classList.remove("modal-open"); }
function setStatus(id, text, error = false) { const el = $(id); el.textContent = text; el.style.color = error ? "#bd6b5c" : "#839087"; }
async function api(path, options = {}) {
  const response = await fetch(path, { credentials: "same-origin", cache: "no-store", ...options, headers: { ...(options.body ? { "Content-Type": "application/json" } : {}), ...(options.headers || {}) } });
  let payload = {};
  try { payload = await response.json(); } catch { /* The UI will show a plain fallback below. */ }
  if (!response.ok) throw new Error(payload.error || `Request failed (${response.status}).`);
  return payload;
}

function checkinStorageKey(date) { return `velo-coach-checkin:${currentUserId || "guest"}:${date}`; }
function goalStorageKey() { return `velo-coach-training-goal:${currentUserId || "guest"}`; }
function updateConnectionUI() {
  $("connectLabel").textContent = garminConnected ? "Sync Garmin" : "Connect Garmin";
  $("garminKeyForm").hidden = garminConnected;
  $("syncGarmin").hidden = !garminConnected;
  $("replaceGarminKey").hidden = !garminConnected;
  $("disconnectGarmin").hidden = !garminConnected;
}
function updateAccountUI(epicDefault = false) {
  const name = currentUser?.name || "Sign in";
  $("profileName").textContent = name;
  $("profileEmail").textContent = currentUser?.email || "Google account";
  $("profileAvatar").textContent = currentUser?.name ? currentUser.name.trim().charAt(0).toUpperCase() : "G";
  $("profileButton").setAttribute("aria-label", authenticated ? `Sign out ${name}` : "Sign in with Google");
  $("welcomeSubtitle").textContent = currentUser?.name ? `Welcome, ${currentUser.name.split(/\s+/)[0]}. Your training and recovery in one clear view.` : "Your training and recovery in one clear view.";
  $("trainingGoal").value = localStorage.getItem(goalStorageKey()) || "Build sustainable aerobic fitness";
  const preference = localStorage.getItem(epicKey());
  $("epicEnabled").checked = preference === null
    ? epicDefault || /cape epic/i.test($("trainingGoal").value)
    : preference === "yes";
  lastRequest = lastPlan = null;
  updateTrainingAdvice();
  updateConnectionUI();
}

function applyCheckin(checkin) {
  currentCheckin = { ...demo.checkin, ...checkin };
  if (currentAiPlan && coachRequest() !== lastRequest) clearAiPlan("Check-in updated. Showing the local suggestion.");
  $("energyInput").value = currentCheckin.energy;
  $("sorenessInput").value = currentCheckin.soreness;
  $("stressInput").value = currentCheckin.stress;
  updateSliderOutputs();
  updateSignals();
  updateTrainingAdvice();
}

function updateSliderOutputs() {
  $("energyOutput").value = `${$("energyInput").value} / 5`;
  $("sorenessOutput").value = `${$("sorenessInput").value} / 5`;
  $("stressOutput").value = `${$("stressInput").value} / 5`;
}

function daysSince(key) {
  const date = new Date(`${key}T12:00:00`);
  const today = new Date(); today.setHours(12, 0, 0, 0);
  return Math.round((today - date) / 86400000);
}

function readinessScore() {
  const sleep = currentMetrics.sleepHours === null || currentMetrics.sleepHours === undefined ? (liveGarmin ? 7 : demo.metrics.sleepHours) : Number(currentMetrics.sleepHours);
  const energy = Number(currentCheckin.energy);
  const soreness = Number(currentCheckin.soreness);
  const stress = Number(currentCheckin.stress);
  const battery = currentMetrics.bodyBattery === null || currentMetrics.bodyBattery === undefined ? (liveGarmin ? 50 : demo.metrics.bodyBattery) : Number(currentMetrics.bodyBattery);
  const garminStress = currentMetrics.stressLevel;
  const hrv = currentMetrics.hrv;
  const hrvBaseline = currentMetrics.hrvBaseline;
  const relativeDays = (activity) => daysSince(activity.date) + selectedOffset;
  const recentMinutes = activities.filter((a) => relativeDays(a) >= 0 && relativeDays(a) <= 2).reduce((sum, a) => sum + a.durationMinutes, 0);
  const hrvContribution = hrv !== null && hrv !== undefined && hrvBaseline !== null && hrvBaseline !== undefined
    ? Math.max(-8, Math.min(8, (Number(hrv) - Number(hrvBaseline)) * 0.5))
    : 0;
  const stressContribution = garminStress === null || garminStress === undefined ? 0 : Math.max(-6, Math.min(5, (45 - Number(garminStress)) * 0.12));
  let score = 64 + (sleep - 7) * 4 + (energy - 3) * 4 + (3 - soreness) * 4 + (3 - stress) * 3 + (battery - 50) * 0.25 + hrvContribution + stressContribution;
  if (recentMinutes > 100) score -= 6;
  else if (recentMinutes > 70) score -= 3;
  return Math.max(25, Math.min(96, Math.round(score)));
}

function updateSignals() {
  const sleep = currentMetrics.sleepHours === null || currentMetrics.sleepHours === undefined ? (liveGarmin ? null : demo.metrics.sleepHours) : Number(currentMetrics.sleepHours);
  const sleepScore = currentMetrics.sleepScore;
  const hrv = currentMetrics.hrv;
  const hrvBaseline = currentMetrics.hrvBaseline;
  const battery = currentMetrics.bodyBattery;
  const garminStress = currentMetrics.stressLevel;
  const energy = Number(currentCheckin.energy);
  const soreness = Number(currentCheckin.soreness);
  const stress = Number(currentCheckin.stress);
  $("sleepValue").textContent = sleep === null ? "—" : `${Math.floor(sleep)}h ${String(Math.round((sleep % 1) * 60)).padStart(2, "0")}m`;
  $("heroSleepValue").textContent = $("sleepValue").textContent;
  $("sleepHint").textContent = sleep === null ? "Not available from Garmin today" : sleepScore !== null && sleepScore !== undefined ? `Garmin score ${Math.round(sleepScore)} / 100` : liveGarmin ? "Garmin sleep summary" : "Sample sleep value";
  $("sleepQuality").textContent = sleep === null ? "—" : sleep >= 7.5 ? "GOOD" : sleep >= 6.5 ? "OKAY" : "LOW";
  $("sleepQuality").className = `signal-quality ${sleep === null ? "neutral" : sleep >= 7.5 ? "good" : "neutral"}`;
  $("hrvValue").textContent = hrv === null || hrv === undefined ? "—" : `${Math.round(hrv)} ms`;
  const hrvDifference = Number(hrv) - Number(hrvBaseline);
  $("hrvHint").textContent = hrv === null || hrv === undefined ? "Not available from Garmin today" : hrvBaseline !== null && hrvBaseline !== undefined ? `${hrvDifference >= 0 ? "+" : ""}${Math.round(hrvDifference)} ms vs. weekly average` : "Overnight average";
  $("hrvQuality").textContent = hrv === null || hrv === undefined ? "—" : hrvBaseline === null || hrvBaseline === undefined ? "TRACK" : hrvDifference >= -3 ? "GOOD" : "LOWER";
  $("hrvQuality").className = `signal-quality ${hrv === null || hrv === undefined || hrvBaseline === null || hrvBaseline === undefined ? "neutral" : hrvDifference >= -3 ? "good" : "neutral"}`;
  $("batteryValue").textContent = battery === null || battery === undefined ? "—" : `${Math.round(battery)} / 100`;
  $("batteryHint").textContent = battery === null || battery === undefined ? "Not available from Garmin today" : battery >= 70 ? "Plenty in reserve" : battery >= 45 ? "Some room to move" : "Keep today light";
  $("batteryQuality").textContent = battery === null || battery === undefined ? "—" : battery >= 65 ? "GOOD" : battery >= 45 ? "OKAY" : "LOW";
  $("batteryQuality").className = `signal-quality ${battery === null || battery === undefined ? "neutral" : battery >= 65 ? "good" : battery >= 45 ? "neutral" : "high"}`;
  $("garminStressValue").textContent = garminStress === null || garminStress === undefined ? "—" : `${Math.round(garminStress)} / 100`;
  $("garminStressHint").textContent = garminStress === null || garminStress === undefined ? "Not available from Garmin today" : "Average stress level";
  $("garminStressQuality").textContent = garminStress === null || garminStress === undefined ? "—" : garminStress <= 25 ? "LOW" : garminStress <= 50 ? "MID" : "HIGH";
  $("garminStressQuality").className = `signal-quality ${garminStress === null || garminStress === undefined ? "neutral" : garminStress <= 25 ? "good" : garminStress <= 50 ? "neutral" : "high"}`;
  $("dataNote").textContent = liveGarmin
    ? `Garmin: sleep, HRV, Body Battery, and stress. Your check-in: energy ${energy}/5, soreness ${soreness}/5, self stress ${stress}/5.`
    : `Sample Garmin signals. Your check-in: energy ${energy}/5, soreness ${soreness}/5, self stress ${stress}/5.`;
}

// Example sessions fill the remaining days until a weekly coach is available.
const sessionOptions = {
  spin: { title: "Easy ride", duration: 40, icon: "🚲︎", effort: "Easy", why: "Build riding consistency.", steps: [["Ride easily", "Stay conversational and finish fresh."]] },
  run: { title: "Easy run", duration: 40, icon: "↗", effort: "Easy", why: "Keep a conversational pace.", steps: [["Easy run", "Choose a familiar route."]] },
  strength: { title: "Strength", duration: 30, icon: "◆", effort: "Moderate", why: "Focus on controlled movements.", steps: [["Strength", "Use your usual strength routine."]] },
  tempo: { title: "Tempo ride", duration: 60, icon: "🚲︎", effort: "Moderate", why: "Keep the harder efforts steady.", steps: [["Warm up", "10 min · Easy spin"], ["Tempo intervals", "40 min · 4 × 6 min steady, 4 min easy after each"], ["Cool down", "10 min · Light spin"]] },
  long: { title: "Long ride", duration: 110, icon: "🚲︎", effort: "Easy", why: "Ride at a sustainable pace.", steps: [["Endurance ride", "Choose a familiar route and allow time for breaks."]] },
  rest: { title: "Rest", duration: 0, icon: "☾", why: "Take a day off structured training.", steps: [["Recovery day", "No workout scheduled."]] }
};
const exampleWeek = ["run", "strength", "tempo", "rest", "run", "long", "rest"];
const epicPreview = [
  [0, 40, 30, 40, 0, 80, 30],
  [0, 45, 30, 45, 0, 90, 30],
  [0, 50, 30, 45, 0, 100, 35],
  [0, 35, 20, 30, 0, 60, 20]
];
let weekOffset = 0;
let dailyWorkout;
let previewDate = "";

function weekDates(offset = weekOffset) {
  const monday = new Date();
  monday.setHours(12, 0, 0, 0);
  monday.setDate(monday.getDate() - (monday.getDay() + 6) % 7 + offset * 7);
  return exampleWeek.map((_, index) => {
    const date = new Date(monday);
    date.setDate(date.getDate() + index);
    return date;
  });
}

function weekKey(dates) {
  return `velo-coach-week:${currentUserId || "guest"}:${localDateKey(dates[0])}`;
}

function readPlan(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}

function weekPlan(dates) {
  const stored = readPlan(weekKey(dates));
  const saved = Array.isArray(stored) ? stored : stored?.choices;
  // Anchor the example cycle to a Monday so a week keeps its schedule as it approaches.
  const monday = Date.parse(localDateKey(dates[0]));
  const elapsedWeeks = Math.floor((monday - Date.UTC(2026, 11, 28)) / 604800000);
  const cycle = (elapsedWeeks % epicPreview.length + epicPreview.length) % epicPreview.length;
  const preview = stored?.epicPreview ?? (usingEpic() && weekOffset > 0);
  const defaults = preview ? ["rest","spin","strength","spin","rest","long","trail"]
    : usingEpic() ? ["rest","spin","strength","spin","rest","spin","rest"] : exampleWeek;
  const options = { ...sessionOptions };
  if (preview) {
    const minutes = epicPreview[cycle];
    const ride = (title, duration, why) => ({
      ...sessionOptions.spin, title, duration, why,
      steps: [["Warm up", "5 min · Easy spin"], ["Ride", (duration - 10) + " min · Comfortable pace"], ["Cool down", "5 min · Easy spin"]]
    });
    options.spin = ride("Easy ride", minutes[1], "Keep the effort comfortable and finish with energy to spare.");
    options.long = ride("Long ride", minutes[5], "Choose a familiar route and practise eating and drinking on the bike.");
    options.trail = ride("Trail ride", minutes[6], "Practise smooth braking and cornering on familiar trails.");
    options.strength = { ...sessionOptions.strength, duration: minutes[2] };
  }
  const choices = defaults.map((fallback, index) => Object.hasOwn(options, saved?.[index]) ? saved[index] : fallback);
  return { options, choices, saved, preview, lighter: preview && cycle === 3 };
}

function activityIcon(sport) {
  if (/bike|cycl|ride/i.test(sport)) return "🚲︎";
  if (/run|walk|hik/i.test(sport)) return "↗";
  if (/strength|weight/i.test(sport)) return "◆";
  return "◌";
}

function recordedDay(records) {
  const duration = records.reduce((sum, item) => sum + item.durationMinutes, 0);
  if (!records.length) {
    return { title: "No activity", duration: 0, icon: "–", steps: [], why: "No activity recorded for this day." };
  }
  const first = records[0];
  return {
    title: records.length > 1 ? `${records.length} sessions` : first.sport.replaceAll("_", " "),
    icon: activityIcon(first.sport), duration, completed: true, count: records.length,
    why: liveGarmin ? "Recorded on Garmin" : "Sample activity",
    steps: records.map(item => [item.name || item.sport, `${item.durationMinutes} min` + (Number.isFinite(item.distanceKm) ? ` · ${item.distanceKm.toFixed(1)} km` : "")])
  };
}

function formatMinutes(minutes) {
  if (minutes < 60) return `${minutes} min`;
  const remainder = minutes % 60;
  return `${Math.floor(minutes / 60)}h${remainder ? " " + remainder + "m" : ""}`;
}

function dayTarget(key, date, today, records, planned) {
  const saved = readPlan(key);
  if (date < today || garminDate !== today || records.length || garminPartial ||
      (usingEpic() && !epicPlan)) return saved || planned;

  const { title, duration, type } = date === today ? dailyWorkout : planned;
  const target = { title, duration, type };
  if (JSON.stringify(saved) !== JSON.stringify(target)) {
    try { localStorage.setItem(key, JSON.stringify(target)); } catch { /* Storage unavailable */ }
  }
  return target;
}

function achievement(records, target) {
  const sessions = records.filter(item => item.durationMinutes > 0);
  if (!sessions.length) return null;
  const label = "Activity logged";
  if (!target?.duration) return { level: "active", label };

  const description = target.type || target.title;
  const cycling = /cycl|ride|bike|mtb|spin/i.test(description);
  const running = /run|jog/i.test(description);
  const walking = /walk|hik/i.test(description);
  const strength = /strength|weight|resistance/i.test(description);
  const aerobic = /aerobic/i.test(description);
  const tempo = /tempo|interval|threshold/i.test(target.title);
  const matches = sessions.filter(({ sport, name }) => {
    const ride = /cycl|ride|bike|mtb|spin/i.test(sport) && !/motor|handcycl/i.test(sport);
    if (ride && (cycling || aerobic)) return !tempo || /tempo|interval|threshold/i.test(sport + " " + name);
    if ((running || aerobic) && /run|jog/i.test(sport)) return true;
    if ((walking || aerobic) && /walk|hik/i.test(sport)) return true;
    return strength && /strength|weight|resistance/i.test(sport);
  });
  const minutes = matches.reduce((total, item) => total + item.durationMinutes, 0);
  const met = minutes >= target.duration;
  const detail = `Planned ${target.title} · ${target.duration} min. ${minutes} min matched.`;
  return { level: met ? "met" : "active", label: met ? "Target met" : label, detail };
}

function renderWeek() {
  const dates = weekDates();
  const storageKey = weekKey(dates);
  const { options, choices, saved, lighter } = weekPlan(dates);
  const today = localDateKey(new Date());
  const coachDate = localDateKey(selectedDate());
  const days = dates.map((date, index) => {
    const key = localDateKey(date);
    const records = activities.filter(item => item.date === key);
    let session;
    const hasPlan = key > today || Object.hasOwn(options, saved?.[index]);
    const planned = hasPlan ? options[choices[index]] : null;
    const target = liveGarmin && !weekOffset ? dayTarget(`${storageKey}:target:${key}`, key, today, records, planned) : null;
    const result = liveGarmin && key <= today ? achievement(records, target) : null;
    if (key === coachDate && !result) session = dailyWorkout;
    else if (key > today) session = planned;
    else session = recordedDay(records);
    return { ...session, date, key, result };
  });
  const active = days.find(day => day.key === previewDate) || (weekOffset ? days[5] : null);
  const showingCoach = !active || active.key === coachDate;
  const selected = showingCoach ? days.find(day => day.key === coachDate) || dailyWorkout : active;
  const selectedKey = showingCoach ? coachDate : active.key;
  const count = days.reduce((sum, day) => sum + (day.count || Number(day.duration > 0)), 0);
  const monday = localDateKey(weekOffset ? weekDates(0)[0] : dates[0]);
  const logged = activities.filter(item => item.date >= monday && item.date <= today);
  const loggedMinutes = logged.reduce((sum, item) => sum + item.durationMinutes, 0);
  $("weekHours").textContent = formatMinutes(loggedMinutes);
  $("activityCount").textContent = logged.length;
  const minutes = days.reduce((sum, day) => sum + day.duration, 0);
  const time = formatMinutes(minutes);
  const first = dates[0], last = dates[6];
  const shortDate = { month: "short", day: "numeric" };
  $("weekHeading").textContent = weekOffset === 0 ? "This week" : weekOffset === 1 ? "Next week" : `In ${weekOffset} weeks`;
  $("weekDates").textContent = `${fmtDate(first, shortDate)} – ${fmtDate(last, shortDate)} ${last.getFullYear()}`;
  $("prevWeek").disabled = weekOffset === 0;
  $("resetWeek").hidden = weekOffset === 0;
  $("weekLegend").hidden = weekOffset > 0;
  $("weekDays").dataset.future = String(weekOffset > 0);
  $("weekTotal").textContent = `${count} session${count === 1 ? "" : "s"} · ${time}`;
  $("adjustPlan").hidden = today === localDateKey(last);
  $("weekNote").textContent = weekOffset
    ? "Example schedule · " + (lighter ? "Lighter week. " : "") + "Sessions may change with your recovery."
    : $("adjustPlan").hidden ? "" : "Upcoming sessions are examples. Adjust them to fit your week.";
  const focusedDate = document.activeElement?.dataset.weekDate;
  $("weekDays").innerHTML = days.map(day => {
    const label = fmtDate(day.date, { weekday: "short", day: "numeric" });
    const status = day.result;
    return `<button type="button" class="week-day" data-achievement="${status?.level || ""}" data-week-date="${day.key}" aria-pressed="${day.key === selectedKey}" aria-current="${day.key === today ? "date" : "false"}" aria-controls="weekDetail">
      <span class="day-label">${label}${day.key === today ? ' <small>Today</small>' : ""}${status ? ` <span class="day-check" aria-label="${status.label}">${status.level === "met" ? "✓✓" : "✓"}</span>` : ""}</span>
      <span class="day-icon" aria-hidden="true">${day.icon}</span>
      <strong>${escapeHtml(day.title)}</strong>
      <span>${day.duration ? day.duration + " min" : "—"}</span>
    </button>`;
  }).join("");
  if (focusedDate) $("weekDays").querySelector(`[data-week-date="${focusedDate}"]`)?.focus({ preventScroll: true });

  const date = showingCoach ? selectedDate() : active.date;
  $("sessionDay").textContent = selectedKey === today ? "Today’s session" : fmtDate(date, { weekday: "long", month: "short", day: "numeric" });
  $("returnToday").hidden = weekOffset > 0 || selectedKey === today;
  $("workoutTitle").textContent = selected.title;
  $("workoutMinutes").textContent = selected.duration ? selected.duration + " min" : "";
  $("workoutType").textContent = selected.type || "";
  $("workoutEffort").textContent = selected.effort || "";
  $("workoutWhy").textContent = selected.result
    ? [selected.result.label, selected.result.detail, selected.why].filter(Boolean).join(" · ")
    : selected.why;
  $("workoutSteps").innerHTML = selected.steps.map(([title, detail]) => {
    const match = detail.match(/^(\d+ min) · (.+)$/);
    return `<div class="step-row"><div><strong>${escapeHtml(title)}</strong><small>${escapeHtml(match ? match[2] : detail)}</small></div>${match ? `<b>${match[1]}</b>` : ""}</div>`;
  }).join("");
  $("routeSuggestion").hidden = !showingCoach || Boolean(selected.result) || !currentAiPlan || currentAiPlan.route_mode === "none" || !(currentAiPlan.route_distance_km > 0);
}

function showWeek(offset) {
  weekOffset = Math.max(0, offset);
  previewDate = "";
  renderWeek();
}

$("prevWeek").addEventListener("click", () => showWeek(weekOffset - 1));
$("nextWeek").addEventListener("click", () => showWeek(weekOffset + 1));
$("resetWeek").addEventListener("click", () => showWeek(0));

$("weekDays").addEventListener("click", event => {
  const button = event.target.closest("[data-week-date]");
  if (!button) return;
  previewDate = button.dataset.weekDate;
  if (previewDate === localDateKey(new Date()) && selectedOffset !== 0) {
    selectedOffset = 0;
    updateDate();
  } else renderWeek();
});

$("returnToday").addEventListener("click", () => {
  previewDate = "";
  if (selectedOffset !== 0) {
    selectedOffset = 0;
    updateDate();
  } else renderWeek();
  $("weekDays").querySelector('[aria-current="date"]')?.focus();
});

$("adjustPlan").addEventListener("click", () => {
  const dates = weekDates();
  const { options, choices } = weekPlan(dates);
  const today = localDateKey(new Date());
  $("planError").textContent = "";
  $("planFields").replaceChildren();
  dates.forEach((date, index) => {
    if (localDateKey(date) <= today) return;
    const label = document.createElement("label");
    label.textContent = fmtDate(date, { weekday: "short", day: "numeric" });
    const select = document.createElement("select");
    select.name = index;
    for (const [key, session] of Object.entries(options)) {
      const text = session.duration ? `${session.title} · ${session.duration} min` : session.title;
      select.add(new Option(text, key, false, choices[index] === key));
    }
    label.append(select);
    $("planFields").append(label);
  });
  $("editorTitle").textContent = "Adjust plan · " + $("weekDates").textContent;
  $("planForm").dataset.week = weekKey(dates);
  $("planEditor").showModal();
});

$("cancelPlan").addEventListener("click", () => $("planEditor").close());
$("planForm").addEventListener("submit", event => {
  event.preventDefault();
  const dates = weekDates();
  const key = weekKey(dates);
  if (event.currentTarget.dataset.week !== key) {
    $("planError").textContent = "The week or account has changed. Reopen the plan to edit it.";
    return;
  }
  const { choices, preview } = weekPlan(dates);
  for (const [index, value] of new FormData(event.currentTarget)) choices[index] = value;
  try { localStorage.setItem(key, JSON.stringify({ choices, epicPreview: preview })); }
  catch { $("planError").textContent = "Unable to save the plan on this device."; return; }
  $("planEditor").close();
  renderWeek();
});

function epicContext() {
  const date = localDateKey(selectedDate());
  if (!usingEpic() || !epicPlan || !liveGarmin || garminDate !== date) return null;
  const report = Epic.assess(epicPlan, date, activities, garminPartial);
  return { report, session: Epic.advice(report, readinessScore(), currentCheckin, date) };
}

function renderEpic(context) {
  const box = $("epicReport");
  if (!epicPlan) {
    box.textContent = epicError ? "Training guide unavailable. Reload to try again." : "Loading training reference…";
    return;
  }
  const r = context?.report || Epic.assess(epicPlan, localDateKey(selectedDate()), [], true);
  const p = r.phase;
  const show = minutes => formatMinutes(Math.round(minutes)) || "0 min";
  const tile = (label, value, target) => `<div>${label}<strong>${value}</strong>${target}</div>`;
  const next = {
    "Above range": "Give yourself a lighter week before adding more time.",
    "Ease back in": "Restart with a short easy ride when rested.",
    "Below volume range": "Keep a repeatable routine. Add time gradually when recovered.",
    "Build long rides": "Gradually extend one easy ride while keeping weekly time steady.",
    "Build consecutive days": "Try a short easy second day after a comfortable ride before extending the pair.",
    "Within benchmarks": "Keep this rhythm and check how well you recover between rides."
  }[r.status];
  const message = !usingEpic() ? "Enable coaching to compare your rides and tailor daily suggestions on this device." :
    !context ? "Sync Garmin to compare 28 days of cycling. Sample data is excluded." :
    r.partial ? "Some Garmin data is missing. Check sync before comparing." :
    r.sparse ? "No rides in the oldest seven days. Check history before judging progress." :
    (next ? next + " " : "") + "Based on 28 days of Garmin cycling, including indoor rides. Check for gaps before adjusting training.";
  box.innerHTML = `<b>${escapeHtml(p.name)}</b> · ${r.days > 0 ? r.days + " days to " : ""}provisional start ${epicPlan.start}
    <br>${escapeHtml(p.focus)}
    ${context && p.high ? `<div class="epic-grid">
      ${tile("Weekly average",show(r.weekly),p.low+"–"+p.high+" h/week")}
      ${tile("Longest ride",show(r.longest),"Aim for "+show(p.longest))}
      ${tile("Best consecutive days",show(r.pair)+" each",p.pair ? "Aim for "+show(p.pair)+" each" : "Optional this phase")}
      ${tile("Last 7 days",show(r.last7),escapeHtml(r.status))}
    </div>` : "<br>"}${message}`;
}

$("epicEnabled").addEventListener("change", () => {
  localStorage.setItem(epicKey(), usingEpic() ? "yes" : "no");
  previewDate = "";
  clearAiPlan(usingEpic() ? "Local coaching is active. AI detail is optional." : "");
});

async function loadEpic() {
  try {
    const response = await fetch("/cape-epic.md", { cache: "no-cache" });
    if (!response.ok) throw Error();
    epicPlan = Epic.parse(await response.text());
    $("epicPhases").innerHTML = epicPlan.phases.map(p =>
      `<p><b>${escapeHtml(p.name)}</b> · ${p.days > 0 ? p.days + "+ days left" : p.days === -7 ? "Event week" : "After the race"}
      ${p.high ? " · "+p.low+"–"+p.high+" h/week" : ""}<br>${escapeHtml(p.focus)}</p>`).join("");
  } catch { epicError = true; }
  updateTrainingAdvice();
}

function updateTrainingAdvice() {
  const score = readinessScore();
  const relativeDays = (activity) => daysSince(activity.date) + selectedOffset;
  const recentMinutes = activities.filter((a) => relativeDays(a) >= 0 && relativeDays(a) <= 2).reduce((sum, a) => sum + a.durationMinutes, 0);
  const weekMinutes = activities.filter((a) => relativeDays(a) >= 0 && relativeDays(a) < 7).reduce((sum, a) => sum + a.durationMinutes, 0);
  const soreness = Number(currentCheckin.soreness);
  const energy = Number(currentCheckin.energy);
  let title, type, duration, effort, why, summary, steps;
  if (score < 48 || soreness >= 5) {
    title = "Recovery first"; type = "Walk or full rest"; duration = 25; effort = "Very easy";
    why = "Your Garmin signals and check-in point to recovery today. A short walk is enough; rest is a productive option too.";
    summary = "Your body is asking for a lighter day. Let recovery do some of the work, and come back when you feel more settled.";
    steps = [["Take the pressure off", "20–25 min · easy walk or full rest"], ["Check in again", "Notice whether energy comes back later"]];
  } else if (score < 66 || recentMinutes > 100 || (weekMinutes > 300 && energy < 4)) {
    title = "Easy reset"; type = "Light aerobic"; duration = 30; effort = "Keep it conversational";
    why = "A gentle session keeps your rhythm while leaving room for sleep and recovery to catch up.";
    summary = "You can keep the habit today, but there’s no need to chase a hard effort. Leave feeling better than you started.";
    steps = [["Warm into it", "8 min · easy and unhurried"], ["Stay relaxed", "15 min · nose-breathing pace"], ["Wind down", "7 min · gentle cooldown"]];
  } else if (score >= 80 && weekMinutes < 260 && recentMinutes < 70) {
    title = "Steady aerobic"; type = "Easy run, ride, or walk"; duration = 42; effort = "Comfortable effort";
    why = "Your Garmin signals look positive and recent training leaves room to build. Keep this smooth and finish with plenty in reserve.";
    summary = "Your recovery looks ready for a focused base session. Keep today smooth, then give yourself an easy landing.";
    steps = [["Settle in", "10 min · relaxed, conversational"], ["Find your rhythm", "25 min · smooth and steady"], ["Ease out", "7 min · gentle cooldown"]];
  } else {
    title = "Steady aerobic"; type = "Easy aerobic"; duration = 38; effort = "Smooth, not forced";
    why = "Your signals are steady. A relaxed aerobic session supports consistency without adding unnecessary strain.";
    summary = "You’re in a good place for an uncomplicated session. Keep your effort smooth and let consistency lead.";
    steps = [["Settle in", "8 min · easy movement"], ["Stay steady", "24 min · conversational pace"], ["Ease out", "6 min · gentle cooldown"]];
  }
  $("readinessScore").textContent = score;
  $("readinessRing").style.background = `conic-gradient(${score < 50 ? "#c99075" : score < 68 ? "#c8ad75" : "#6f9a75"} 0 ${score}%, #dce8da ${score}% 100%)`;
  $("readinessRing").setAttribute("aria-label", `Readiness estimate ${score} out of 100`);
  $("coachUpdated").textContent = score >= 80 ? "A GOOD DAY TO BUILD" : score >= 65 ? "KEEP IT STEADY" : "MAKE ROOM TO RECOVER";
  $("coachSummary").textContent = summary;
  const context = epicContext();
  renderEpic(context);
  if (usingEpic()) {
    [title, duration, why] = context?.session || ["Awaiting data", 0, "Sync Garmin and load the training guide to start local coaching."];
    type = duration ? "Cycling" : "";
    effort = duration ? "Conversational" : "";
    steps = duration ? [["Warm up", "5 min · gentle spin"], ["Ride", (duration-10)+" min · relaxed pace on familiar terrain"], ["Cool down", "5 min · easy spin"]] : [["Next step", why]];
    $("coachUpdated").textContent = "CAPE EPIC · LOCAL";
    $("coachSummary").textContent = context ? title + " · " + why : "Sync Garmin and load the training guide to start local coaching.";
  }
  if (currentAiPlan) {
    title = currentAiPlan.title;
    type = currentAiPlan.sport;
    duration = currentAiPlan.duration_minutes;
    effort = currentAiPlan.intensity;
    why = currentAiPlan.rationale;
    steps = currentAiPlan.steps.map((step) => [step.label, step.detail]);
    $("coachUpdated").textContent = "PERSONALIZED FOR TODAY";
    $("coachSummary").textContent = currentAiPlan.summary;
    $("routeStatus").textContent = "Your location is requested only when you tap the route button. It isn’t sent to OpenAI or saved by Velo Coach.";
    $("routeLink").hidden = true;
  }
  dailyWorkout = { title, type, duration, effort, why, steps, icon: activityIcon(type) };
  renderWeek();
}

function clearAiPlan(message = "") {
  currentAiPlan = null;
  currentAiPlanDate = "";
  $("routeSuggestion").hidden = true;
  $("routeLink").hidden = true;
  setStatus("aiStatus", message || (liveGarmin ? "Set your goal, then generate a fresh plan from your synced Garmin data." : "Sync Garmin first to use your real training data. Your goal is saved on this device."));
  updateTrainingAdvice();
}

function buildRouteUrl(latitude, longitude, targetKm, mode) {
  const radiusKm = Math.max(0.2, Math.min(12, Number(targetKm) / 6.24));
  const latDelta = radiusKm / 111.32;
  const lonDelta = radiusKm / (111.32 * Math.max(0.15, Math.cos(latitude * Math.PI / 180)));
  const points = [
    [longitude, latitude],
    [longitude + lonDelta, latitude],
    [longitude + lonDelta, latitude + latDelta],
    [longitude, latitude + latDelta],
    [longitude - lonDelta, latitude],
    [longitude, latitude]
  ];
  const wps = points.map(([lon, lat]) => `${lon.toFixed(6)},${lat.toFixed(6)}`).join(",");
  return `https://valhalla.openstreetmap.de/directions?profile=${encodeURIComponent(mode)}&wps=${encodeURIComponent(wps)}`;
}

function renderActivities() {
  $("activityList").innerHTML = activities.slice(0, 3).map((item) => {
    const sport = String(item.sport || "Activity");
    const isRide = /ride|cycle|bike/i.test(sport);
    const isRun = /run|walk|hike/i.test(sport);
    const iconClass = isRide ? "ride-type" : "run-type";
    const dateText = relativeDate(item.date);
    const distance = Number(item.distanceKm || 0);
    const dateLink = item.url && item.url !== "#" ? `<a class="garmin-link" href="${escapeHtml(item.url)}" target="_blank" rel="noreferrer">View on Garmin Connect</a>` : "";
    return `<div class="activity-row"><div class="activity-type ${iconClass}">${isRide ? "↗" : isRun ? "↗" : "◌"}</div><div class="activity-name"><strong>${escapeHtml(item.name || sport)}</strong><small>${escapeHtml(dateText)} · ${Math.round(item.durationMinutes || 0)} min</small>${dateLink}</div><div class="activity-distance">${distance ? `${distance.toFixed(1)} <small>km</small>` : `${Math.round(item.durationMinutes || 0)} <small>min</small>`}</div>${item.url && item.url !== "#" ? "" : `<span class="activity-arrow">↗</span>`}</div>`;
  }).join("") || `<div class="empty-activities">No recent activities yet. Sync Garmin to start mapping your training.</div>`;
  updateSignals();
  updateTrainingAdvice();
}

function trendRange(period) {
  const end = new Date(); end.setHours(12, 0, 0, 0);
  let start = new Date(end);
  if (period === "week") start.setDate(start.getDate() - 6);
  else if (period === "month") start = new Date(end.getFullYear(), end.getMonth(), 1, 12);
  else start = new Date(end.getFullYear(), end.getMonth() - 5, 1, 12);
  return { start: localDateKey(start), end: localDateKey(end) };
}

function trendBuckets(period, range, data) {
  const sleep = new Map((data.sleep || []).map((row) => [row.date, Number(row.sleepHours)]));
  const minutes = new Map();
  let sessionCount = 0;
  for (const activity of data.activities || []) {
    const value = Number(activity.durationMinutes || 0);
    if (!activity.date || !value) continue;
    minutes.set(activity.date, (minutes.get(activity.date) || 0) + value);
    sessionCount++;
  }
  const buckets = [];
  if (period === "sixmonths") {
    const first = new Date(`${range.start}T12:00:00`);
    for (let index = 0; index < 6; index++) {
      const month = new Date(first.getFullYear(), first.getMonth() + index, 1, 12);
      const key = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, "0")}`;
      const days = Array.from(minutes.keys()).filter((date) => date.startsWith(key));
      const monthSleep = [...sleep.entries()].filter(([date]) => date.startsWith(key)).map(([, hours]) => hours).filter(Number.isFinite);
      buckets.push({ label: new Intl.DateTimeFormat(undefined, { month: "short" }).format(month), title: new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" }).format(month), sleep: monthSleep.length ? monthSleep.reduce((sum, hours) => sum + hours, 0) / monthSleep.length : null, minutes: days.reduce((sum, date) => sum + minutes.get(date), 0), sessions: [...minutes.entries()].filter(([date]) => date.startsWith(key)).length, nights: monthSleep.length });
    }
  } else {
    const start = new Date(`${range.start}T12:00:00`);
    const end = new Date(`${range.end}T12:00:00`);
    for (let date = new Date(start); date <= end; date.setDate(date.getDate() + 1)) {
      const key = localDateKey(date);
      const label = period === "week" ? new Intl.DateTimeFormat(undefined, { weekday: "short" }).format(date).slice(0, 1) : (date.getDate() === 1 || date.getDate() % 5 === 0 ? String(date.getDate()) : "");
      buckets.push({ label, title: new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" }).format(date), sleep: sleep.has(key) ? sleep.get(key) : null, minutes: minutes.get(key) || 0, sessions: (data.activities || []).filter((activity) => activity.date === key).length, nights: sleep.has(key) ? 1 : 0 });
    }
  }
  return { buckets, sessionCount, sleepCount: (data.sleep || []).length };
}

function graphMarkup(buckets, type) {
  const values = buckets.map((bucket) => type === "sleep" ? bucket.sleep : bucket.minutes).filter((value) => value !== null && Number.isFinite(value));
  const max = type === "sleep" ? Math.max(9, Math.ceil(Math.max(0, ...values))) : Math.max(60, ...values);
  const bars = buckets.map((bucket) => {
    const value = type === "sleep" ? bucket.sleep : bucket.minutes;
    const missing = value === null || !Number.isFinite(value);
    const height = missing || value <= 0 ? 0 : Math.max(4, Math.round((value / max) * 100));
    const displayValue = missing ? "No sleep data" : type === "sleep" ? `${value.toFixed(1)} hours` : `${Math.round(value)} training minutes`;
    const className = type === "sleep" ? "sleep-trend-bar" : "training-trend-bar";
    const number = type === "sleep" ? (missing ? "" : `${value.toFixed(1)}h`) : (value > 0 && buckets.length <= 7 ? `${Math.round(value)}m` : "");
    return `<div class="trend-column" title="${escapeHtml(`${bucket.title}: ${displayValue}`)}"><span class="trend-number">${number}</span><div class="trend-bar-track"><div class="trend-bar ${className}${missing || value <= 0 ? " missing" : ""}" style="height:${height}%"></div></div><span class="trend-label">${escapeHtml(bucket.label)}</span></div>`;
  }).join("");
  return `<div class="trend-bars" style="--trend-count:${buckets.length}">${bars}</div>`;
}

function renderTrends(period, range, data) {
  const { buckets, sessionCount, sleepCount } = trendBuckets(period, range, data);
  $("sleepLegendLabel").textContent = period === "sixmonths" ? "Monthly average sleep" : "Hours slept";
  $("trainingLegendLabel").textContent = period === "sixmonths" ? "Monthly training total" : "Training minutes";
  $("sleepTrendGraph").innerHTML = graphMarkup(buckets, "sleep");
  $("trainingTrendGraph").innerHTML = graphMarkup(buckets, "training");
  const sleepValues = buckets.map((bucket) => bucket.sleep).filter((value) => value !== null && Number.isFinite(value));
  const avgSleep = sleepValues.length ? sleepValues.reduce((sum, value) => sum + value, 0) / sleepValues.length : null;
  $("sleepTrendSummary").textContent = avgSleep === null ? "No sleep summaries were returned for this period." : period === "sixmonths" ? `Average ${avgSleep.toFixed(1)} hours across ${sleepCount} recorded nights.` : `Average ${avgSleep.toFixed(1)} hours across ${sleepCount} recorded ${sleepCount === 1 ? "night" : "nights"}.`;
  const totalMinutes = buckets.reduce((sum, bucket) => sum + bucket.minutes, 0);
  const totalHours = Math.floor(totalMinutes / 60);
  $("trainingTrendSummary").textContent = `${totalHours ? `${totalHours}h ` : ""}${totalMinutes % 60}m across ${sessionCount} ${sessionCount === 1 ? "session" : "sessions"}.`;
}

async function loadTrends(period = selectedTrendPeriod, force = false) {
  selectedTrendPeriod = period;
  document.querySelectorAll("[data-trend-period]").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.trendPeriod === period)));
  if (!authenticated || !liveGarmin) {
    $("sleepTrendSummary").textContent = "Sign in and sync Garmin to view your sleep history.";
    $("trainingTrendSummary").textContent = "Sign in and sync Garmin to view your training history.";
    $("sleepTrendGraph").innerHTML = "";
    $("trainingTrendGraph").innerHTML = "";
    return;
  }
  const range = trendRange(period);
  const cacheKey = `${period}:${range.start}:${range.end}`;
  if (!force && trendCache[cacheKey]) { renderTrends(period, range, trendCache[cacheKey]); return; }
  $("sleepTrendSummary").textContent = "Loading Garmin sleep history…";
  $("trainingTrendSummary").textContent = "Loading Garmin activity history…";
  try {
    const data = await api(`/api/trends?start=${encodeURIComponent(range.start)}&end=${encodeURIComponent(range.end)}`);
    trendCache[cacheKey] = data;
    renderTrends(period, range, data);
    if (data.sleepPartial || data.activitiesPartial) $("sleepTrendSummary").textContent += " Some Garmin history may be incomplete.";
  } catch (error) {
    $("sleepTrendSummary").textContent = error.message;
    $("trainingTrendSummary").textContent = "Trend data couldn’t be loaded.";
  }
}

function relativeDate(key) {
  const diff = daysSince(key);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  if (diff < 7) return new Intl.DateTimeFormat(undefined, { weekday: "long" }).format(new Date(`${key}T12:00:00`));
  return fmtDate(new Date(`${key}T12:00:00`), { month: "short", day: "numeric" });
}

async function loadCheckinForDate() {
  const key = localDateKey(selectedDate());
  const local = localStorage.getItem(checkinStorageKey(key));
  if (local) {
    try { applyCheckin(JSON.parse(local)); hasUserCheckin = true; } catch { hasUserCheckin = false; applyCheckin(liveGarmin ? { energy: 3, soreness: 3, stress: 3 } : demo.checkin); }
  } else { hasUserCheckin = false; applyCheckin(liveGarmin ? { energy: 3, soreness: 3, stress: 3 } : demo.checkin); }
  if (authenticated) {
    try {
      const data = await api(`/api/checkin?date=${encodeURIComponent(key)}`);
      if (key === localDateKey(selectedDate()) && authenticated && data.checkin) { hasUserCheckin = true; applyCheckin(data.checkin); localStorage.setItem(checkinStorageKey(key), JSON.stringify(data.checkin)); }
    } catch { /* Check-ins can still be kept in this browser. */ }
  }
}

function updateSourcePill(label, isLive = false) {
  $("sourcePill").innerHTML = `<span class="source-dot ${isLive ? "live" : ""}"></span><span>${escapeHtml(label)}</span>`;
}

async function loadGarminData() {
  const date = localDateKey(selectedDate());
  const data = await api(`/api/garmin?date=${encodeURIComponent(date)}&days=28`);
  if (!authenticated || !garminConnected || date !== localDateKey(selectedDate())) return data;
  garminDate = date;
  garminPartial = Boolean(data.partial || data.rangeDays < 28 || data.activities?.length >= 100);
  activities = Array.isArray(data.activities) ? data.activities : [];
  currentMetrics = { sleepHours: null, sleepScore: null, hrv: null, hrvBaseline: null, bodyBattery: null, restingHeartRate: null, stressLevel: null, ...(data.metrics || {}) };
  liveGarmin = true;
  if (!hasUserCheckin) { currentCheckin = { energy: 3, soreness: 3, stress: 3 }; updateSignals(); }
  if (!currentAiPlan || coachRequest() !== lastRequest) clearAiPlan(usingEpic() ? "Local guidance uses Garmin. Request AI details only when useful." : "");
  syncError = data.partial ? "Garmin connected. Some metrics weren’t available for this date." : "";
  updateSourcePill("Garmin synced", true);
  updateConnectionUI();
  renderActivities();
  return data;
}

async function checkSession() {
  try {
    const data = await api("/api/session");
    authenticated = Boolean(data.authenticated);
    currentUser = data.user || null;
    currentUserId = currentUser?.id || "";
    previewDate = "";
    garminConnected = Boolean(data.garminConnected);
    updateAccountUI(authenticated && data.epicDefault === true);
    const googleError = new URLSearchParams(location.search).get("google_error");
    if (googleError) {
      const messages = {
        not_configured: "Google login setup is incomplete. The owner needs to configure Google OAuth, the invited email list, and Upstash storage in Vercel.",
        not_invited: "This Google account isn’t on the private access list. Ask Markus to add its email in Vercel.",
        cancelled: "Google sign-in was cancelled. Try again when you’re ready."
      };
      setStatus("loginStatus", messages[googleError] || "Google sign-in didn’t finish. Check the Vercel configuration and try again.", true);
      showModal("loginBackdrop");
      history.replaceState(null, "", location.pathname);
    }
    return authenticated;
  } catch {
    authenticated = false; currentUser = null; currentUserId = ""; garminConnected = false;
    updateAccountUI();
    return false;
  }
}

function updateDate() {
  weekOffset = 0;
  previewDate = "";
  if (currentAiPlan && currentAiPlanDate !== localDateKey(selectedDate())) clearAiPlan("You changed the selected date. Generate a plan for that day when ready.");
  const date = selectedDate();
  $("todayDate").textContent = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" }).format(date).toUpperCase();
  $("dateLabel").textContent = selectedOffset === 0 ? "Today" : selectedOffset === -1 ? "Yesterday" : fmtDate(date, { month: "short", day: "numeric" });
  $("dateNext").disabled = selectedOffset >= 0;
  void loadCheckinForDate();
  if (authenticated && liveGarmin) void loadGarminData().catch((error) => { syncError = error.message; });
}

async function initialize() {
  updateDate();
  renderActivities();
  if (await checkSession()) {
    await loadCheckinForDate();
    if (garminConnected) {
      try { await loadGarminData(); await loadTrends(); }
      catch (error) { syncError = error.message; }
    } else {
      updateSourcePill("Connect Garmin");
      setStatus("garminStatus", "Add your Garmin Personal API key to finish setting up your account.");
      showModal("connectBackdrop");
    }
  }
}

$("openCheckin").addEventListener("click", () => { applyCheckin(currentCheckin); showModal("modalBackdrop"); });
$("checkinLink").addEventListener("click", () => { applyCheckin(currentCheckin); showModal("modalBackdrop"); });
$("modalClose").addEventListener("click", () => hideModal("modalBackdrop"));
$("connectClose").addEventListener("click", () => hideModal("connectBackdrop"));
$("loginClose").addEventListener("click", () => hideModal("loginBackdrop"));
[$("modalBackdrop"), $("connectBackdrop"), $("loginBackdrop")].forEach((backdrop) => backdrop.addEventListener("click", (event) => { if (event.target === backdrop) hideModal(backdrop.id); }));
document.addEventListener("keydown", (event) => { if (event.key === "Escape") ["modalBackdrop", "connectBackdrop", "loginBackdrop"].forEach(hideModal); });
$("datePrev").addEventListener("click", () => { selectedOffset = Math.max(-6, selectedOffset - 1); updateDate(); });
$("dateNext").addEventListener("click", () => { selectedOffset = Math.min(0, selectedOffset + 1); updateDate(); });
[...document.querySelectorAll("[data-trend-period]")].forEach((button) => button.addEventListener("click", () => { void loadTrends(button.dataset.trendPeriod); }));
[$("energyInput"), $("sorenessInput"), $("stressInput")].forEach((input) => input.addEventListener("input", updateSliderOutputs));

const savedGoal = localStorage.getItem(goalStorageKey());
$("trainingGoal").value = savedGoal || "Build sustainable aerobic fitness";
$("trainingGoal").addEventListener("input", () => {
  localStorage.setItem(goalStorageKey(), $("trainingGoal").value.trim().slice(0, 240));
  if (currentAiPlan) clearAiPlan("Your goal changed. Generate a fresh plan to match it.");
});

function coachRequest() {
  const context = epicContext();
  const goal = $("trainingGoal").value.trim();
  const recent = context ? activities.filter(a => {
    const age = daysSince(a.date) + selectedOffset;
    return age >= 0 && age < 7;
  }).slice(0, 7) : activities.slice(0, 28);
  return JSON.stringify({
    date: localDateKey(selectedDate()),
    goal: context ? Epic.goal(context.report, context.session, goal) : goal || "Build sustainable aerobic fitness",
    readinessEstimate: readinessScore(), metrics: currentMetrics,
    checkin: currentCheckin, checkinProvided: hasUserCheckin,
    activities: recent.map(({ date, sport, name, durationMinutes, distanceKm }) =>
      ({ date, sport, name: context ? undefined : name, durationMinutes, distanceKm }))
  });
}

$("generatePlan").addEventListener("click", async () => {
  if (!authenticated) { setStatus("aiStatus", "Sign in first, then sync Garmin to use your private training data.", true); showModal("loginBackdrop"); return; }
  if (!liveGarmin) { setStatus("aiStatus", "Sync Garmin first so the plan uses your real training data.", true); return; }
  if (garminDate !== localDateKey(selectedDate()) || (usingEpic() && !epicPlan)) {
    setStatus("aiStatus", "Wait for the selected day’s data and training guide before requesting a plan.", true);
    return;
  }
  const context = epicContext();
  if (context && !context.session[1]) {
    setStatus("aiStatus", "No extra workout suggested. Keeping the local guidance without an AI call.");
    return;
  }
  const body = coachRequest();
  const owner = currentUserId;
  const button = $("generatePlan");
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  setStatus("aiStatus", "Reviewing your goal, recent training, recovery signals, and check-in…");
  try {
    const reused = body === lastRequest;
    const data = reused ? { plan: lastPlan } : await api("/api/coach", { method: "POST", body });
    if (!liveGarmin || owner !== currentUserId || body !== coachRequest()) {
      setStatus("aiStatus", "Inputs changed. The earlier plan was discarded.");
      return;
    }
    if (!data.plan || !Array.isArray(data.plan.steps)) throw Error("Plan unavailable. Using local coaching.");
    lastRequest = body;
    lastPlan = data.plan;
    if (context && (data.plan.duration_minutes > context.session[1] || data.plan.duration_minutes <= 0)) {
      setStatus("aiStatus", "Keeping the local suggestion to stay within today’s riding limit.");
      return;
    }
    previewDate = "";
    currentAiPlan = data.plan;
    currentAiPlanDate = localDateKey(selectedDate());
    updateTrainingAdvice();
    setStatus("aiStatus", reused ? "Reused the last plan without an AI call." : "AI plan ready. Identical requests reuse this plan while the page stays open.");
  } catch (error) { setStatus("aiStatus", error.message, true); }
  finally { button.disabled = false; button.removeAttribute("aria-busy"); }
});

$("suggestRoute").addEventListener("click", () => {
  if (!currentAiPlan || !currentAiPlan.route_distance_km) return;
  if (!navigator.geolocation) { setStatus("routeStatus", "This browser can’t share your location. Open the route suggestion on a device with location enabled.", true); return; }
  const plan = currentAiPlan;
  const button = $("suggestRoute");
  button.disabled = true;
  setStatus("routeStatus", "Getting your location for this route only…");
  navigator.geolocation.getCurrentPosition(({ coords }) => {
    if (plan !== currentAiPlan) { button.disabled = false; return; }
    const mode = currentAiPlan.route_mode;
    const url = buildRouteUrl(coords.latitude, coords.longitude, currentAiPlan.route_distance_km, mode);
    const link = $("routeLink");
    link.href = url;
    link.textContent = `Open ${mode === "bicycle" ? "cycling" : "walking or running"} route · about ${Number(currentAiPlan.route_distance_km).toFixed(1)} km ↗`;
    link.hidden = false;
    setStatus("routeStatus", "Route prepared from your current location. The mapped distance may differ from the target.");
    button.disabled = false;
  }, (error) => {
    const message = error.code === 1 ? "Location permission was declined. Allow location access in your browser to suggest a route." : error.code === 3 ? "Location lookup timed out. Tap the route button to try again." : "Couldn’t get your location. Check your device location settings and try again.";
    setStatus("routeStatus", message, true);
    button.disabled = false;
  }, { enableHighAccuracy: false, maximumAge: 0, timeout: 12000 });
});

$("checkinForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const checkin = { energy: Number($("energyInput").value), soreness: Number($("sorenessInput").value), stress: Number($("stressInput").value), updatedAt: new Date().toISOString() };
  hasUserCheckin = true;
  if (currentAiPlan) clearAiPlan("Your check-in changed. Generate a fresh plan to include it.");
  const key = localDateKey(selectedDate());
  localStorage.setItem(checkinStorageKey(key), JSON.stringify(checkin));
  applyCheckin(checkin);
  if (authenticated) {
    try { await api("/api/checkin", { method: "POST", body: JSON.stringify({ date: key, checkin }) }); setStatus("modalStatus", "Saved to your private training space."); }
    catch (error) { setStatus("modalStatus", `Saved on this device. ${error.message}`, true); }
  } else setStatus("modalStatus", "Saved on this device. Sign in to sync this check-in across devices.");
  setTimeout(() => hideModal("modalBackdrop"), 650);
});

$("connectButton").addEventListener("click", async () => {
  if (!authenticated) { setStatus("loginStatus", ""); showModal("loginBackdrop"); return; }
  showModal("connectBackdrop");
  if (garminConnected) await syncGarminNow();
  else setStatus("garminStatus", "Paste the Garmin Personal API key for your own account to finish connecting.");
});

$("syncGarmin").addEventListener("click", async () => {
  await syncGarminNow();
});

$("garminKeyForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const input = $("garminApiKey");
  const button = $("saveGarminKey");
  button.disabled = true;
  setStatus("garminStatus", "Checking and encrypting your Garmin key…");
  try {
    await api("/api/garmin-key", { method: "POST", body: JSON.stringify({ apiKey: input.value }) });
    input.value = "";
    garminConnected = true;
    updateConnectionUI();
    updateSourcePill("Garmin connected", true);
    setStatus("garminStatus", "Your Garmin key is saved encrypted for your Google account. Syncing your data…");
    await syncGarminNow();
  } catch (error) { setStatus("garminStatus", error.message, true); }
  finally { button.disabled = false; }
});

$("replaceGarminKey").addEventListener("click", () => {
  $("garminKeyForm").hidden = false;
  $("syncGarmin").hidden = true;
  $("replaceGarminKey").hidden = true;
  setStatus("garminStatus", "Enter a replacement key. The saved key remains in place unless the new key is accepted.");
  $("garminApiKey").focus();
});

$("disconnectGarmin").addEventListener("click", async () => {
  const button = $("disconnectGarmin");
  button.disabled = true;
  try {
    await api("/api/garmin-key", { method: "DELETE" });
    currentAiPlan = lastRequest = lastPlan = null; previewDate = "";
    garminConnected = false; liveGarmin = false; activities = []; currentMetrics = { sleepHours: null, sleepScore: null, hrv: null, hrvBaseline: null, bodyBattery: null, restingHeartRate: null, stressLevel: null }; trendCache = {};
    updateConnectionUI(); updateSourcePill("Connect Garmin"); renderActivities(); await loadTrends();
    setStatus("garminStatus", "Your encrypted Garmin key was removed from Velo Coach.");
  } catch (error) { setStatus("garminStatus", error.message, true); }
  finally { button.disabled = false; }
});

async function syncGarminNow() {
  const button = $("syncGarmin");
  const connectButton = $("connectButton");
  const buttonMarkup = button.innerHTML;
  button.disabled = true;
  connectButton.disabled = true;
  button.setAttribute("aria-busy", "true");
  connectButton.setAttribute("aria-busy", "true");
  button.textContent = "Syncing Garmin data…";
  $("connectLabel").textContent = "Syncing…";
  setStatus("garminStatus", "Reading your Garmin summaries…");
  try {
    const data = await loadGarminData();
    trendCache = {};
    await loadTrends(selectedTrendPeriod, true);
    const count = Array.isArray(data.activities) ? data.activities.length : 0;
    const activityText = `${count} recent ${count === 1 ? "activity" : "activities"}`;
    setStatus("garminStatus", data.partial
      ? `Synced ${activityText}. Some Garmin summaries weren’t available; missing values are shown as unavailable.`
      : `Synced ${activityText} and available recovery summaries.`);
    setTimeout(() => hideModal("connectBackdrop"), 700);
  } catch (error) {
    syncError = error.message;
    setStatus("garminStatus", error.message, true);
  } finally {
    button.disabled = false;
    connectButton.disabled = false;
    button.removeAttribute("aria-busy");
    connectButton.removeAttribute("aria-busy");
    button.innerHTML = buttonMarkup;
    updateConnectionUI();
  }
}

$("profileButton").addEventListener("click", async () => {
  if (authenticated) {
    try { await api("/api/session", { method: "DELETE" }); } catch { /* The signed cookie will expire with the browser. */ }
    authenticated = false; liveGarmin = false; hasUserCheckin = false; trendCache = {}; currentMetrics = { ...demo.metrics }; activities = demo.activities;
    currentUser = null; currentUserId = ""; garminConnected = false; currentAiPlan = null; previewDate = "";
    weekOffset = 0;
    applyCheckin(demo.checkin); updateSourcePill("Sample data"); renderActivities();
    updateAccountUI();
    void loadTrends();
    return;
  }
  showModal("loginBackdrop");
});

$("mobileMenu").addEventListener("click", () => $("sidebar").classList.toggle("open"));
$("sidebar").querySelectorAll(".nav-item").forEach((link) => link.addEventListener("click", () => { $("sidebar").classList.remove("open"); $("sidebar").querySelectorAll(".nav-item").forEach((item) => item.classList.remove("active")); link.classList.add("active"); }));
$("helpButton").addEventListener("click", () => { showModal("connectBackdrop"); setStatus("garminStatus", "The readiness estimate combines Garmin sleep, HRV, Body Battery, recent training, and your check-in. It’s a personal guide, not a medical measure."); });
$("whyLink").addEventListener("click", (event) => { event.preventDefault(); showModal("connectBackdrop"); setStatus("garminStatus", "The readiness estimate combines Garmin sleep, HRV, Body Battery, recent training, and your check-in. It’s a personal guide, not a medical measure."); });

void loadEpic();
initialize();
