const $ = (id) => document.getElementById(id);
let loadedActivities = [];
let nextOffset = 0;
let hasMore = true;
let isLoading = false;
let autoLoadPaused = false;

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}
async function api(path) {
  const response = await fetch(path, { credentials: "same-origin", cache: "no-store" });
  let payload = {};
  try { payload = await response.json(); } catch { /* The message below covers unexpected responses. */ }
  if (!response.ok) throw new Error(payload.error || `Request failed (${response.status}).`);
  return payload;
}
function formatDate(key) {
  const date = new Date(`${key}T12:00:00`);
  if (Number.isNaN(date.getTime())) return "Date unavailable";
  return new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" }).format(date);
}
function monthLabel(key) {
  const date = new Date(`${key}-01T12:00:00`);
  return new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" }).format(date);
}
function durationLabel(minutes) {
  const total = Math.max(0, Math.round(Number(minutes) || 0));
  const hours = Math.floor(total / 60);
  return hours ? `${hours}h ${String(total % 60).padStart(2, "0")}m` : `${total} min`;
}
function renderHistory() {
  const sorted = [...loadedActivities].sort((a, b) => b.date.localeCompare(a.date) || String(b.id).localeCompare(String(a.id)));
  const groups = new Map();
  for (const activity of sorted) {
    const month = activity.date.slice(0, 7);
    if (!groups.has(month)) groups.set(month, []);
    groups.get(month).push(activity);
  }
  let totalMinutes = 0;
  for (const item of sorted) totalMinutes += Number(item.durationMinutes || 0);
  const names = new Set(sorted.map((item) => item.id));
  $("historyActivityCount").textContent = String(names.size);
  $("historyTrainingTime").textContent = durationLabel(totalMinutes);
  $("historyActivityNote").textContent = hasMore ? "Keep scrolling for older sessions" : "All available history loaded";
  if (!sorted.length) {
    $("historyGroups").innerHTML = "";
    return;
  }
  $("historyGroups").innerHTML = [...groups.entries()].map(([month, activities]) => {
    const rows = activities.map((item) => {
      const sport = String(item.sport || "Activity");
      const isRide = /ride|cycle|bike/i.test(sport);
      const isRun = /run|walk|hike/i.test(sport);
      const typeClass = isRide ? "ride-type" : "run-type";
      const icon = isRide || isRun ? "↗" : "◌";
      const distance = Number(item.distanceKm || 0);
      const detail = distance ? `${distance.toFixed(1)} km · ${durationLabel(item.durationMinutes)}` : durationLabel(item.durationMinutes);
      const url = item.url && item.url !== "#" ? `<a class="garmin-link" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">View on Garmin Connect ↗</a>` : "";
      return `<div class="activity-row history-row"><div class="activity-type ${typeClass}">${icon}</div><div class="activity-name"><strong>${escapeHtml(item.name || sport)}</strong><small>${escapeHtml(formatDate(item.date))} · ${escapeHtml(sport)}</small>${url}</div><div class="activity-distance">${escapeHtml(detail)}</div></div>`;
    }).join("");
    return `<section class="history-month-group"><h3 class="history-month-heading">${escapeHtml(monthLabel(month))}</h3>${rows}</section>`;
  }).join("");
}
async function loadPage() {
  if (isLoading || !hasMore) return;
  isLoading = true;
  $("loadOlder").hidden = true;
  $("historyLoading").hidden = nextOffset === 0;
  if (nextOffset === 0) $("historyMessage").textContent = "Loading your Garmin training history…";
  try {
    const data = await api(`/api/training-history?offset=${encodeURIComponent(nextOffset)}`);
    loadedActivities.push(...(Array.isArray(data.activities) ? data.activities : []));
    nextOffset = Number(data.nextOffset) || nextOffset + 100;
    hasMore = Boolean(data.hasMore);
    renderHistory();
    $("historyMessage").textContent = hasMore
      ? `Showing ${loadedActivities.length} activities so far. Scroll down to load older sessions.`
      : loadedActivities.length ? `Showing all ${loadedActivities.length} activities available from Garmin.` : "No Garmin activities were found for this account.";
  } catch (error) {
    autoLoadPaused = true;
    $("historyMessage").innerHTML = escapeHtml(error.message);
    if (nextOffset === 0 && /sign in/i.test(error.message)) $("historyMessage").innerHTML = `Sign in on <a href="/">Today</a> and sync Garmin, then return here to browse your training log.`;
    $("loadOlder").textContent = nextOffset === 0 ? "Try loading again" : "Retry older activities";
    $("loadOlder").hidden = false;
  } finally {
    isLoading = false;
    $("historyLoading").hidden = true;
    if (hasMore && loadedActivities.length > 0) {
      $("loadOlder").textContent = "Load older activities ↓";
      $("loadOlder").hidden = false;
    }
  }
}

$("loadOlder").addEventListener("click", () => { autoLoadPaused = false; void loadPage(); });

async function initialize() {
  try {
    const session = await api("/api/session");
    if (!session.authenticated) throw new Error("Sign in to access your private training log.");
    await loadPage();
  } catch (error) {
    $("historyMessage").innerHTML = `Sign in on <a href="/">Today</a> and sync Garmin, then return here to browse your training log.`;
    $("historyActivityNote").textContent = "Sign-in required";
  }
}

if ("IntersectionObserver" in window) {
  const observer = new IntersectionObserver((entries) => {
    if (!autoLoadPaused && entries.some((entry) => entry.isIntersecting)) void loadPage();
  }, { rootMargin: "420px" });
  observer.observe($("historySentinel"));
}
initialize();

