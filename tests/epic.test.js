const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const Epic = require("../epic");
const guide = fs.readFileSync("cape-epic.md","utf8");
const plan = Epic.parse(guide);
const date = days => new Date(Date.parse(plan.start)-days*86400000).toISOString().slice(0,10);
const ride = (days, durationMinutes, sport="mountain_biking") => ({ date:date(days),durationMinutes,sport,id:days });

test("markdown phase boundaries, taper, race and recovery", () => {
  for (const p of plan.phases.slice(0,-1)) {
    assert.equal(Epic.assess(plan,date(p.days),[]).phase,p);
    assert.notEqual(Epic.assess(plan,date(p.days-1),[]).phase,p);
  }
  assert.throws(() => Epic.parse("<html>404</html>"));
});

test("cycling only, four rolling weeks, no duplicates or future sessions", () => {
  const records = [ride(401,90),ride(401,90),ride(400,30,"VirtualRide"),ride(399,80),
    ride(427,60,"indoor_cycling"),ride(428,80),ride(402,100,"run")];
  const r = Epic.assess(plan,date(400),records,false);
  assert.deepEqual([r.weekly,r.last7,r.longest,r.pair],[45,120,90,30]);
  assert.equal(r.status,"Below volume range");
  assert.equal(Epic.assess(plan,date(400),records,true).status,"Incomplete sync");
  assert.equal(Epic.assess(plan,date(400),records.slice(0,3)).status,"Building baseline");
});

test("stage practice requires consecutive days and recovery wins", () => {
  const records = [1,8,15,22,4,11,18,25].map(n=>ride(60+n,240));
  const check = () => Epic.assess(plan,date(60),records,false);
  assert.equal(check().status,"Build consecutive days");
  records.push(ride(69,120));
  assert.equal(check().status,"Within benchmarks");
  const session = Epic.advice(check(),85,{energy:4,soreness:5},date(60));
  assert.equal(session[1],0);
  assert.equal(Epic.goal(check(),session,"x".repeat(400)).length,240);
});

test("dashboard runs locally, reuses an unchanged AI request and skips calls on rest days", async () => {
  const elements = {};
  const html = fs.readFileSync("index.html","utf8");
  const document = {
    addEventListener(){},querySelectorAll(){return []},
    getElementById(id) {
      assert.ok(html.includes('id="'+id+'"'), id);
      return elements[id] ??= { style:{},dataset:{},value:"",setAttribute(){},removeAttribute(){},
        querySelectorAll(){return []},addEventListener(event,fn){this[event]=fn} };
    }
  };
  const calls = [];
  const saved = new Map();
  const context = vm.createContext({document, Epic, localStorage:{
    getItem(key){return saved.get(key) ?? null},setItem(key,value){saved.set(key,value)}},
    Date:class extends Date {constructor(...args){super(...(args.length?args:["2027-01-06T12:00:00"]))}},
    fetch:async (path,options)=>{
      calls.push([path,options]);
      return {ok:true,text:async()=>guide,json:async()=>({plan:{title:"Spin",sport:"Ride",duration_minutes:20,steps:[]}})};
    }});
  const run = code=>vm.runInContext(code,context);
  run(fs.readFileSync("app.js","utf8").replace(/initialize\(\);\s*$/,""));
  await run("loadEpic()");
  assert.doesNotMatch(elements.weekDays.innerHTML, /data-achievement="(met|active)"/);
  assert.equal(run('achievement([{sport:"running",durationMinutes:60}], sessionOptions.spin).level'), "active");
  assert.equal(run('achievement([{sport:"cycling",durationMinutes:60}], sessionOptions.rest).level'), "active");
  assert.equal(run('achievement([], sessionOptions.spin)'), null);
  assert.equal(run('achievement([{sport:"cycling",durationMinutes:60}], sessionOptions.tempo).level'), "active");
  assert.equal(run('achievement([{sport:"cycling",name:"Tempo ride",durationMinutes:60}], sessionOptions.tempo).level'), "met");
  assert.equal(run('achievement([{sport:"strength_training",durationMinutes:30}], sessionOptions.strength).level'), "met");
  run('currentUserId = "other"; updateAccountUI(false)');
  assert.equal(elements.epicEnabled.checked,false);
  run('currentUserId = "owner"; updateAccountUI(true)');
  assert.equal(elements.epicEnabled.checked,true);
  run(`authenticated = liveGarmin = true; garminDate = daysAgo(0);
    activities = Array.from({length:27},(_,i)=>({date:daysAgo(i+1),sport:"cycling",durationMinutes:25}));
    updateTrainingAdvice();`);
  assert.match(elements.epicReport.innerHTML,/Weekly average/);
  assert.equal(calls.filter(([url])=>url==="/api/coach").length,0);
  await elements.generatePlan.click();
  await elements.generatePlan.click();
  run("applyCheckin({energy:1,soreness:5})");
  assert.equal(elements.workoutTitle.textContent,"Recovery first");
  await elements.generatePlan.click();
  const requests = calls.filter(([url])=>url==="/api/coach");
  assert.equal(requests.length,1);
  const body = JSON.parse(requests[0][1].body);
  assert.match(body.goal,/Cape Epic/);
  assert.equal(body.activities.length,6);
  run(`applyCheckin({energy:4,soreness:1,stress:2});
    currentAiPlan = null;
    updateTrainingAdvice();
    const plannedMinutes = dailyWorkout.duration;
    activities.unshift({date:daysAgo(0),sport:"cycling",durationMinutes:plannedMinutes-1});
    updateTrainingAdvice();`);
  assert.match(elements.weekDays.innerHTML, /data-achievement="active"[^>]+aria-current="date"/);
  run('activities.unshift({date:daysAgo(0),sport:"indoor_cycling",durationMinutes:1}); updateTrainingAdvice()');
  assert.match(elements.weekDays.innerHTML, /data-achievement="met"[^>]+aria-current="date"/);
  assert.match(elements.workoutWhy.textContent, /Target met/);
  const logged = elements.weekHours.textContent;
  const before = calls.length;
  elements.nextWeek.click();
  assert.equal(elements.weekHeading.textContent, "Next week");
  assert.match(elements.weekDays.innerHTML, /2027-01-11/);
  assert.equal(elements.workoutTitle.textContent, "Long ride");
  assert.equal(elements.weekHours.textContent, logged);
  assert.equal(elements.weekLegend.hidden, true);
  assert.doesNotMatch(elements.weekDays.innerHTML, /data-achievement="(met|active)"/);
  run('localStorage.setItem(weekKey(weekDates()),JSON.stringify(["rest","spin","strength","spin","rest","tempo","trail"]))');
  elements.nextWeek.click();
  assert.equal(elements.weekHeading.textContent, "In 2 weeks");
  assert.match(elements.weekNote.textContent, /Lighter week/);
  assert.equal(elements.workoutTitle.textContent, "Long ride");
  elements.prevWeek.click();
  assert.equal(elements.workoutTitle.textContent, "Tempo ride");
  elements.resetWeek.click();
  assert.equal(elements.weekHeading.textContent, "This week");
  assert.equal(elements.prevWeek.disabled, true);
  assert.match(elements.workoutWhy.textContent, /Target met/);
  assert.equal(calls.length, before);
  elements.epicEnabled.checked = false;
  elements.epicEnabled.change();
  run("updateAccountUI(true)");
  assert.equal(elements.epicEnabled.checked,false);
});
