const Epic = (() => {
  const day = key => Date.parse(key + "T00:00:00Z") / 86400000;
  function parse(markdown) {
    const start = markdown.match(/^Provisional start — (\d{4}-\d\d-\d\d)/m)?.[1];
    const phases = markdown.split(/\r?\n/).filter(line => /^\| -?\d/.test(line)).map(line => {
      const [, days, name, hours, longest, pair, focus] = line.split("|").map(s => s.trim());
      const [low, high] = hours.split(/[–-]/).map(Number);
      return { days: +days, name, low, high, longest: +longest, pair: +pair, focus };
    });
    if (!Number.isFinite(day(start)) || phases.at(-1)?.days !== -99999 ||
        phases.some((p,i) => !p.focus || !p.name || !(p.high >= p.low && p.low >= 0 && p.longest >= 0 && p.pair >= 0)
          || !(p.days < (phases[i-1]?.days ?? Infinity)))) throw Error("Invalid training reference");
    return { start, phases };
  }

  function assess(plan, date, records, partial) {
    const days = day(plan.start) - day(date);
    const phase = plan.phases.find(p => days >= p.days);
    const daily = Array(28).fill(0);
    const seen = new Set();
    let longest = 0;
    for (const a of records) {
      const age = day(date) - day(a.date);
      const minutes = Number(a.durationMinutes);
      if (!(age >= 0 && age < 28 && minutes > 0 && minutes <= 1440) ||
          !/cycl|bik|ride|mtb|spin(ning)?$/i.test(a.sport) || /motorcycl|motorbike|handcycl/i.test(a.sport) ||
          (a.id != null && seen.has(a.id))) continue;
      if (a.id != null) seen.add(a.id);
      daily[age] += minutes;
      longest = Math.max(longest, minutes);
    }
    const sum = values => values.reduce((a,b) => a+b,0);
    const weekly = sum(daily)/4;
    const last7 = sum(daily.slice(0,7));
    const pair = Math.max(...daily.slice(1).map((m,i) => Math.min(m,daily[i])));
    const sparse = !daily.slice(21).some(Boolean);
    const status = !phase.high ? phase.name : partial ? "Incomplete sync" :
      sparse ? "Building baseline" : last7 > phase.high*60 || weekly > phase.high*60 ? "Above range" :
      !last7 ? "Ease back in" : weekly < phase.low*60 ? "Below volume range" :
      longest < phase.longest ? "Build long rides" : pair < phase.pair ? "Build consecutive days" : "Within benchmarks";
    return { days, phase, weekly, last7, longest, pair, status, partial, sparse, daily };
  }

  function advice(report, score, checkin, date) {
    const { phase, days, status, daily, last7, weekly, longest, sparse, partial } = report;
    const weekday = new Date(date + "T12:00:00Z").getUTCDay();
    if (days <= 0) return [phase.name, 0, phase.focus];
    if (daily[0]) return ["Ride logged", 0, "Your ride counts toward the block. Leave any extra volume for another day."];
    if (score < 48 || checkin.soreness >= 4 || checkin.energy <= 2 || (phase.high && last7 > phase.high*60))
      return ["Recovery first", 0, "Take a rest day. Reassess energy and soreness tomorrow."];
    if (weekday === 1 || weekday === 5 || days === 1) return ["Rest day", 0, "Leave room for recovery. No catch-up session needed."];
    if (!phase.high || score < 66 || sparse || partial || !last7 || status === "Above range" || checkin.stress >= 4)
      return ["Optional easy spin", 25, "Keep it very easy or rest. Avoid adding volume to meet a benchmark."];
    if (daily[1] >= 120 && (!phase.pair || weekday !== 0 || score < 75))
      return ["Recovery day", 0, "Recover from yesterday’s long ride. Check how you feel tomorrow."];
    const budget = Math.min(phase.high*60, Math.max(90, weekly + 30)) - last7;
    if (budget < 20) return ["Rest day", 0, "You have enough recent riding for now. Keep the next day light."];
    const target = weekday === 6 ? Math.min(phase.longest, longest + 10) :
      weekday === 0 ? Math.min(phase.pair || 40, longest) : Math.min(60, longest, Math.round(weekly / 5));
    return [weekday === 6 ? "Endurance ride" : "Easy ride", Math.floor(Math.min(budget, Math.max(20,target))), phase.focus];
  }
  function goal(r, session, extra) {
    const p = r.phase;
    const target = p.high ? " vs " + p.low + "-" + p.high + "h/w" : "";
    return ("Finish Cape Epic MTB Mar 2028. " + r.days + "d left, " + p.name + ". " + r.status +
      ". 28d bike " + (r.weekly/60).toFixed(1) + "h/w" + target + ", long " + r.longest +
      "m, pair " + r.pair + "m/day. " + session[0] + " max " + session[1] + "m. Recovery first. No catch-up. " + extra).trim().slice(0,240);
  }
  return { parse, assess, advice, goal };
})();
if (typeof module !== "undefined") module.exports = Epic;
