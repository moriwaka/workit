import {catalog, exercises, poses, gear, zones, purposes, goals, regions, regionZones, isMainType} from './catalog.js?v=21';
import {curatedSource} from './evidence.js?v=18';

export const defaultSettings = {
  gear: ['wall'], blocked: [], excluded: [], level: 0, voice: true, volume: 75, known: [], adjustments: {}
};

export const repSeconds = 4;
export const sideSwitchSeconds = 3;
const maxPlanRows = 64;
const cooldownTargets = {10:60,15:90,20:120,30:180,40:240};
const mainTypeBits = {strength:1,stretch:2,cardio:4};
const comparisonBeamSize = 64;
const maxCandidateUnits = 44;
export const ratingLabels = {easy:'余裕あり', okay:'ちょうどよい', hard:'きつい'};
// Keep the old overlap status readable in existing histories and backups.
export const statusLabels = {done:'完了', skipped:'スキップ', excluded:'今後も除外', pain:'痛みで停止', stopped:'中断', overlap:'負荷の重複でスキップ'};

const regionKeys = Object.keys(regions);
const regionSets = Object.fromEntries(regionKeys.map(key => [key, new Set(regionZones[key])]));
const regionBits = Object.fromEntries(regionKeys.map((key, index) => [key, 1 << index]));
const zoneKeys = Object.keys(zones);
const zoneBits = Object.fromEntries(zoneKeys.map((key, index) => [key, 1 << index]));
const gearKeys = Object.keys(gear);
const gearBits = Object.fromEntries(gearKeys.map((key, index) => [key, 1 << index]));

const bitCount = mask => {
  let n = 0;
  let x = mask;
  while (x) { n += x & 1; x >>= 1; }
  return n;
};

const exerciseRegionInfo = new Map(catalog.map(item => {
  const list = regionKeys.filter(key => item.load.some(zone => regionSets[key].has(zone)));
  const mask = list.reduce((bits, key) => bits | regionBits[key], 0);
  return [item.id, {list, mask}];
}));

export function exerciseRegions(exercise) {
  return exerciseRegionInfo.get(exercise.id)?.list ?? [];
}

// Detect explicit left/right exercise pairs so both sides are scheduled together.
const sidePairMap = new Map();
const rightSidePartner = new Map();
for (const item of catalog) {
  let partner = null;
  if (item.id.endsWith('-right')) partner = item.id.slice(0,-6) + '-left';
  else if (item.id.endsWith('-r')) partner = item.id.slice(0,-2) + '-l';
  else if (item.id.includes('-right-')) partner = item.id.replace('-right-','-left-');
  else if (item.id.startsWith('hiit-right-')) partner = item.id.replace('hiit-right-','hiit-left-');
  if (partner && Object.hasOwn(exercises, partner)) {
    sidePairMap.set(item.id, partner);
    sidePairMap.set(partner, item.id);
    rightSidePartner.set(item.id, partner);
  }
}

export function sidePartner(id) {
  return sidePairMap.get(id) ?? null;
}

export function effectiveSettings(options, settings) {
  if (!options || (options.level === undefined && options.gear === undefined)) return settings;
  // Menu-side options may narrow generation constraints, but never relax current user settings.
  return {
    ...settings,
    ...(options.level === undefined ? {} : {level: Math.min(options.level, settings.level)}),
    ...(options.gear === undefined ? {} : {gear: options.gear.filter(item => settings.gear.includes(item))})
  };
}

export function selectedGoal(options) {
  return options?.goal && Object.hasOwn(goals, options.goal) ? options.goal : null;
}

const upright = new Set(['stand','standFloor','standKneel','chair']);
const armSupportPoses = new Set(['plank','standFloor','all4','chair']);

const protectiveZoneMap = new Map(catalog.map(item => {
  const set = new Set(item.load);
  if (armSupportPoses.has(item.pose)
      || (item.pose === 'side' && (item.subgroup === 'planks' || item.name.includes('サイドプランク')))) {
    set.add('shoulder');
    set.add('forearm');
  }
  if (item.pose === 'prone' || item.pose === 'plank' || item.pose === 'standFloor') set.add('core');
  if (item.jumps) {
    set.add('calf');
    if (upright.has(item.pose)) set.add('quad');
  }
  return [item.id, [...set]];
}));

export function protectiveZones(exercise) {
  return protectiveZoneMap.get(exercise.id) ?? exercise.load;
}

const exerciseMuscleInfo = new Map(catalog.map(item => {
  const loadMask = item.load.reduce((bits, zone) => bits | (zoneBits[zone] ?? 0), 0);
  const fatigueMask = protectiveZones(item).reduce((bits, zone) => bits | (zoneBits[zone] ?? 0), 0);
  const regionMask = exerciseRegionInfo.get(item.id)?.mask ?? 0;
  return [item.id, {
    id: item.id,
    loadMask,
    fatigueMask,
    primaryZone: item.load[0] ?? '',
    subgroup: item.subgroup ?? item.motion ?? '',
    regionMask
  }];
}));

export function muscleOverlapCost(first, second) {
  if (!first || !second) return 0;
  const a = first.loadMask !== undefined ? first : exerciseMuscleInfo.get(first.id);
  const b = second.loadMask !== undefined ? second : exerciseMuscleInfo.get(second.id);
  if (!a || !b) return 0;
  let cost = 0;
  if (a.id === b.id) cost += 14;
  if (a.subgroup && a.subgroup === b.subgroup) cost += 3.5;
  const sharedLoad = bitCount(a.loadMask & b.loadMask);
  if (sharedLoad) {
    const unionLoad = bitCount(a.loadMask | b.loadMask) || 1;
    cost += sharedLoad * 1.4 + (sharedLoad / unionLoad) * 3.0;
  }
  if (a.primaryZone && a.primaryZone === b.primaryZone) cost += 2.2;
  const extraFatigue = (a.fatigueMask & b.fatigueMask) & ~(a.loadMask & b.loadMask);
  if (extraFatigue) cost += bitCount(extraFatigue) * 0.9;
  if (a.regionMask && a.regionMask === b.regionMask) cost += 0.4;
  return cost;
}

export function allowed(exercise, options, settings) {
  const s = effectiveSettings(options, settings);
  return Object.hasOwn(curatedSource,exercise.id)
    && (exercise.requiredPoses ?? [exercise.pose]).every(pose=>options.poses.includes(pose))
    && (!exercise.jumps || !options.noJump)
    && exercise.level <= s.level
    && exercise.gear.every(item => s.gear.includes(item))
    && !protectiveZones(exercise).some(zone => s.blocked.includes(zone))
    && !s.excluded.includes(exercise.id);
}

function isSchedulable(item, options, settings) {
  if (!allowed(item, options, settings)) return false;
  const partnerId = sidePartner(item.id);
  return !partnerId || allowed(exercises[partnerId], options, settings);
}

const restBaseByLevel = {
  stretch: [25, 22, 18],
  cardio: [35, 30, 22],
  strength: [30, 25, 20]
};

export function dose(exercise, settings, options = {}) {
  const s = effectiveSettings(options, settings);
  const goal = selectedGoal(options);
  const adjustment = s.adjustments[exercise.id] || 0;
  const restShift = goal === 'burn' ? -5 : goal === 'recovery' ? 2 : 0;
  const clampRest = base => Math.max(10, Math.min(180, base + restShift - adjustment * 3));
  switch (exercise.type) {
    case 'warm': return {id:exercise.id, seconds:45, rest:12};
    case 'cool': return {id:exercise.id, seconds:45, rest:10};
    case 'stretch': {
      const bonus = goal === 'recovery' ? (exercise.sides ? 3 : 5) : 0;
      const base = Math.max(10, 15 + s.level * 3 + adjustment * 3 + bonus);
      return {id:exercise.id, seconds: base * (exercise.sides ? 2 : 1), rest: clampRest(restBaseByLevel.stretch[s.level])};
    }
    case 'cardio': {
      const bonus = goal === 'burn' ? (exercise.sides ? 2 : 5) : 0;
      const base = Math.max(10, 15 + s.level * 5 + adjustment * 2 + bonus);
      return {id:exercise.id, seconds: base * (exercise.sides ? 2 : 1), rest: clampRest(restBaseByLevel.cardio[s.level])};
    }
    case 'strength': {
      // High-difficulty strength moves need slightly longer recovery outside circuit goals to preserve form.
      const baseRest = exercise.level >= 2 && goal !== 'burn'
        ? Math.max(25, restBaseByLevel.strength[s.level])
        : restBaseByLevel.strength[s.level];
      const rest = clampRest(baseRest);
      if (exercise.timed) return {id:exercise.id, seconds: 2 * Math.max(5, 10 + s.level * 2 + adjustment), rest};
      const levelGap = Math.max(0, s.level - exercise.level);
      const gapBonus = exercise.sides ? Math.min(1, levelGap) : Math.min(2, levelGap);
      const perSide = Math.max(2, Math.min(exercise.sides ? 30 : 60, 4 + s.level * 2 + adjustment + gapBonus));
      return {id:exercise.id, reps: perSide * (exercise.sides ? 2 : 1), rest};
    }
  }
}

export function effort(row) {
  return row.seconds ?? row.reps * repSeconds;
}

function scheduledEffort(row) {
  return effort(row) + (exercises[row.id].sides ? sideSwitchSeconds : 0);
}

export function estimate(rows) {
  return totalTime(rows,scheduledEffort);
}

function totalTime(rows, workTime) {
  return rows.reduce((total, row, index) => total + workTime(row) + (index ? row.rest : 0), 0);
}

export function setLabels(rows) {
  const totals = new Map();
  const counts = new Map();
  for (const {id} of rows) totals.set(id,(totals.get(id) ?? 0)+1);
  return rows.map(({id})=>{
    const count = (counts.get(id) ?? 0)+1;
    counts.set(id,count);
    return totals.get(id)>1 ? `${count}セット目` : '';
  });
}

const floorChange = (first,second)=>Number(upright.has(first)!==upright.has(second));
const phaseOf = item => isMainType(item.type) ? 'main' : item.type;

export function selectedTrainingTypes(options) {
  const goal = selectedGoal(options);
  if (goal && goals[goal].types) return [...goals[goal].types];
  const {types, purpose} = options ?? {};
  return types ?? (purpose==='mixed' ? ['strength','stretch'] : isMainType(purpose) ? [purpose] : []);
}

export function floorChanges(rows,{includePhaseBoundaries=true}={}) {
  return rows.slice(1).reduce((count,row,index) => {
    const previous = exercises[rows[index].id];
    const current = exercises[row.id];
    if (!includePhaseBoundaries && phaseOf(previous)!==phaseOf(current)) return count;
    return count + floorChange(previous.pose,current.pose);
  },0);
}

const breathingMotions = new Set(['sitBreathe','breatheBack','standingStill']);

export function arrangePhasePostures(rows) {
  const ordered = ['warm','main','cool'].flatMap(phase=>rows
    .filter(({id})=>phaseOf(exercises[id])===phase)
    .sort((a,b)=>{
      if (phase==='cool') {
        const breathDiff = Number(breathingMotions.has(exercises[a.id].motion)) - Number(breathingMotions.has(exercises[b.id].motion));
        if (breathDiff) return breathDiff;
      }
      return Number(upright.has(exercises[b.id].pose))-Number(upright.has(exercises[a.id].pose));
    }));
  if (ordered.length && ordered[0]!==rows[0]) {
    // The first row has no preceding rest. Preserve the total when it moves.
    const oldFirst = ordered.indexOf(rows[0]);
    ordered[oldFirst] = {...rows[0],rest:ordered[0].rest};
    ordered[0] = {...ordered[0],rest:rows[0].rest};
  }
  return ordered;
}

const phaseExercises = {
  stand:{warm:['march','warm-heel','warm-knee','warm-shoulder','warm-elbow'],cool:['slow-march','cool-calf','cool-side','cool-stand-breath']},
  sit:{warm:['sit-ankles','warm-sit-hip','warm-sit-wrist'],cool:['cool-sit-ankles','cool-sit-ham','cool-sit-hip','sit-breathe']},
  back:{warm:['heel-slide','warm-pelvic'],cool:['cool-slide','cool-back-ham','back-breathe']},
  all4:{warm:['rock-warm'],cool:['rock-cool','cool-child']},
  side:{warm:['warm-side-clam'],cool:['cool-side-clam']}
};

function phasePlan(pool, targetPose, phase, minutes, firstMove, goalKey) {
  const candidatePoses = [targetPose,...Object.keys(poses).filter(pose=>pose!==targetPose
    && !floorChange(targetPose,pose)),...Object.keys(poses).filter(pose=>floorChange(targetPose,pose))];
  const available = new Set(pool.map(item=>item.id));
  const groups = candidatePoses.map(pose=>phaseExercises[pose]?.[phase].filter(id=>available.has(id)) ?? [])
    .filter(items=>items.length);
  const [ids,...otherGroups] = groups;
  if (!ids) return [];
  if (ids.includes('march') && ids.includes('warm-elbow')) ids.splice(ids.indexOf('warm-elbow'),1);
  if (ids.includes('slow-march') && ids.includes('cool-stand-breath')) ids.splice(ids.indexOf('cool-stand-breath'),1);
  if (ids.includes('sit-ankles') && ids.includes('warm-sit-wrist')) ids.splice(ids.indexOf('warm-sit-wrist'),1);
  if (phase === 'warm' && (goalKey === 'upper' || firstMove?.load.includes('shoulder')) && ids.includes('warm-shoulder')) {
    ids.splice(ids.indexOf('warm-shoulder'),1);
    ids.push('warm-shoulder');
  } else if (phase === 'warm' && (goalKey === 'lower' || firstMove?.load.includes('quad')) && ids.includes('warm-knee')) {
    ids.splice(ids.indexOf('warm-knee'),1);
    ids.push('warm-knee');
  }
  const rows = phaseRows(ids,phase,minutes);
  if (phase==='warm') return rows;

  // Reserve recovery time before choosing how many main exercises fit.
  const target = cooldownTargets[minutes] ?? 0;
  for (const group of otherGroups) {
    if (estimate(rows)>=target) break;
    for (const row of phaseRows(group,phase,minutes)) {
      const item = exercises[row.id];
      const isBreathing = breathingMotions.has(item.motion);
      if (isBreathing ? rows.some(other=>breathingMotions.has(exercises[other.id].motion))
          || (row.id==='cool-stand-breath' && group.includes('slow-march'))
        : estimate(rows)>=target) continue;
      rows.push(row);
    }
  }
  return rows.sort((a,b)=>cooldownOrder(exercises[a.id])-cooldownOrder(exercises[b.id]));
}

function phaseRows(ids,phase,minutes) {
  const standard = minutes >= 20;
  return ids.map((id,index)=>{
    const item = exercises[id];
    let seconds;
    if (item.held) seconds = (standard ? 20 : 15) * (item.sides ? 2 : 1);
    else if (id === 'march') seconds = standard ? 150 : 90;
    else if (id === 'slow-march') seconds = standard ? 225 : 90;
    else if (item.pose === 'stand') seconds = standard ? (id === 'warm-heel' ? 60 : 45) : 30;
    else if (item.pose === 'all4') seconds = 35;
    else seconds = standard ? 60 : 40;
    return {id,seconds,rest:phase==='warm' && index===0 ? 0 : 10};
  });
}

function cooldownOrder(item) {
  if (item.id==='slow-march') return 0;
  if (breathingMotions.has(item.motion)) return 3;
  return item.held ? 2 : 1;
}

function mixPhase(rows,pool,phase,minutes,spareSeconds,spareRows) {
  const pose = exercises[rows[0].id].pose;
  const duration = estimate(rows);
  const minimum = phase==='cool' ? Math.min(duration,cooldownTargets[minutes] ?? 0) : 0;
  for (const item of pool) {
    if (item.pose===pose || rows.some(row=>row.id===item.id)) continue;
    if (phase==='cool' && breathingMotions.has(item.motion)
        && rows.some(row=>breathingMotions.has(exercises[row.id].motion))) continue;
    const [extra] = phaseRows([item.id],phase,minutes);
    extra.rest = 10;
    const index = rows.findLastIndex((row,i)=>i>0 && (phase==='warm' || (item.held && exercises[row.id].held))
      && scheduledEffort(extra)-scheduledEffort(row)<=spareSeconds
      && duration+scheduledEffort(extra)-scheduledEffort(row)>=minimum);
    if (index>=0) return rows.with(index,extra);
    if (spareRows && scheduledEffort(extra)+extra.rest<=spareSeconds) {
      const next = phase==='cool' ? rows.findIndex(row=>cooldownOrder(exercises[row.id])>cooldownOrder(item)) : -1;
      return rows.toSpliced(next<0 ? rows.length : next,0,extra);
    }
  }
  return rows;
}

function levelFitScore(item, targetLevel, stretchMaxLevel = targetLevel) {
  if (item.type === 'stretch') {
    if (targetLevel === 0) return 1.0;
    const cap = Math.min(targetLevel, stretchMaxLevel);
    if (targetLevel === 1) return item.level >= cap ? 2.2 : 1.5;
    return item.level >= cap ? 2.8 : item.level === 1 ? 2.1 : 1.2;
  }
  if (targetLevel === 0) return 1.0;
  if (targetLevel === 1) return item.level === 1 ? 2.4 : 0.5;
  return item.level === 2 ? 3.2 : item.level === 1 ? 1.5 : -0.4;
}

function focusFitScore(regionList, focusSet) {
  if (!focusSet) return 1.0;
  if (!regionList.length) return 0;
  const hits = regionList.filter(region => focusSet.has(region)).length;
  if (hits === regionList.length) return 1.6;
  if (hits > 0) return 1.0;
  return -1.4;
}

function goalBonusScore(item, goalKey, regionList) {
  if (goalKey === 'burn') {
    return (item.type === 'cardio' ? 0.65 : 0) + (regionList.length >= 2 ? 0.35 : 0);
  }
  if (goalKey === 'recovery') {
    return item.held ? 0.45 : 0.1;
  }
  if (goalKey === 'balance') {
    return regionList.length >= 2 ? 0.25 : 0;
  }
  return 0;
}

function buildMoveUnits(main, options, settings, openings, closings, warmTimes, coolTimes, random) {
  const goalKey = selectedGoal(options);
  const goalSpec = goalKey ? goals[goalKey] : null;
  const focusSet = goalSpec?.focusRegions ? new Set(goalSpec.focusRegions) : null;
  const recentSet = options?.recentIds?.length ? new Set(options.recentIds) : null;
  const hasActiveAndStretch = main.some(item => item.type === 'stretch')
    && main.some(item => item.type === 'strength' || item.type === 'cardio');
  const hasFloorStretch = hasActiveAndStretch
    && main.some(item => item.type === 'stretch' && !upright.has(item.pose))
    && main.some(item => (item.type === 'strength' || item.type === 'cardio') && !upright.has(item.pose));
  const stretchLevels = main.filter(item => item.type === 'stretch').map(item => item.level);
  const stretchMaxLevel = stretchLevels.length ? Math.max(...stretchLevels) : settings.level;
  const mainById = new Map(main.map(item => [item.id, item]));
  const units = [];

  for (const item of main) {
    const partnerId = sidePartner(item.id);
    if (partnerId) {
      if (!mainById.has(partnerId) || !rightSidePartner.has(item.id)) continue;
      const partner = mainById.get(partnerId);
      const firstRow = dose(item, settings, options);
      const secondRow = dose(partner, settings, options);
      // Keep the transition between opposite sides brief so paired unilateral sets stay cohesive.
      const rows = [firstRow, {...secondRow, rest: Math.min(secondRow.rest, 10)}];
      const regInfo = exerciseRegionInfo.get(item.id) ?? {list:[], mask:0};
      const muscleInfo = exerciseMuscleInfo.get(item.id);
      const gMask = item.gear.reduce((bits, key) => bits | (gearBits[key] ?? 0), 0);
      const focusFit = focusFitScore(regInfo.list, focusSet);
      const levelFit = levelFitScore(item, settings.level, stretchMaxLevel);
      const freshness = recentSet && (recentSet.has(item.id) || recentSet.has(partner.id)) ? -0.75 : 0;
      const goalBonus = goalBonusScore(item, goalKey, regInfo.list) + freshness;
      const time = rows.reduce((sum, row) => sum + scheduledEffort(row) + row.rest, 0);
      units.push({
        id: item.id,
        items: [item, partner],
        item,
        rows,
        rowCount: 2,
        type: item.type,
        typeBit: mainTypeBits[item.type],
        pose: item.pose,
        isUpright: upright.has(item.pose),
        level: Math.max(item.level, partner.level),
        regionList: regInfo.list,
        regionMask: regInfo.mask,
        loadMask: muscleInfo.loadMask,
        fatigueMask: muscleInfo.fatigueMask,
        primaryZone: muscleInfo.primaryZone,
        subgroup: muscleInfo.subgroup,
        gearMask: gMask,
        hasGear: gMask !== 0,
        gearAligned: gMask !== 0 && focusFit > 0,
        focusFit,
        levelFit,
        goalBonus,
        priority: random(),
        time,
        opening: openings[item.id],
        closing: closings[partner.id],
        warmTime: warmTimes[item.id],
        coolTime: coolTimes[partner.id]
      });
      continue;
    }

    const row = dose(item, settings, options);
    const regInfo = exerciseRegionInfo.get(item.id) ?? {list:[], mask:0};
    const muscleInfo = exerciseMuscleInfo.get(item.id);
    const gMask = item.gear.reduce((bits, key) => bits | (gearBits[key] ?? 0), 0);
    const focusFit = focusFitScore(regInfo.list, focusSet);
    const levelFit = levelFitScore(item, settings.level, stretchMaxLevel);
    // Avoid static stretches between standing and floor strength blocks when floor stretches are available.
    const stretchPlacement = hasFloorStretch && item.type === 'stretch'
      ? (upright.has(item.pose) ? -0.7 : 0.45)
      : 0;
    const freshness = recentSet?.has(item.id) ? -0.75 : 0;
    const goalBonus = goalBonusScore(item, goalKey, regInfo.list) + stretchPlacement + freshness;
    units.push({
      id: item.id,
      items: [item],
      item,
      rows: [row],
      rowCount: 1,
      type: item.type,
      typeBit: mainTypeBits[item.type],
      pose: item.pose,
      isUpright: upright.has(item.pose),
      level: item.level,
      regionList: regInfo.list,
      regionMask: regInfo.mask,
      loadMask: muscleInfo.loadMask,
      fatigueMask: muscleInfo.fatigueMask,
      primaryZone: muscleInfo.primaryZone,
      subgroup: muscleInfo.subgroup,
      gearMask: gMask,
      hasGear: gMask !== 0,
      gearAligned: gMask !== 0 && focusFit > 0,
      focusFit,
      levelFit,
      goalBonus,
      priority: random(),
      time: scheduledEffort(row) + row.rest,
      opening: openings[item.id],
      closing: closings[item.id],
      warmTime: warmTimes[item.id],
      coolTime: coolTimes[item.id]
    });
  }

  return selectCandidateUnits(units);
}

function selectCandidateUnits(units) {
  if (units.length <= maxCandidateUnits) {
    return units.map((unit, index) => ({...unit, index}));
  }
  const rank = unit => unit.focusFit * 3.0 + unit.levelFit * 2.2 + unit.goalBonus * 1.2 + unit.priority * 1.4;
  const chosen = new Set();
  const add = unit => {
    if (chosen.size < maxCandidateUnits) chosen.add(unit);
  };

  // Always retain equipment exercises so chosen gear can be actively incorporated.
  for (const unit of units.filter(item => item.hasGear).sort((a,b) => rank(b) - rank(a))) {
    add(unit);
  }

  // Ensure coverage across type x posture-block x primary muscle zone buckets.
  const buckets = new Map();
  for (const unit of units) {
    const key = `${unit.type}:${unit.isUpright ? 'u' : 'f'}:${unit.primaryZone || 'none'}`;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(unit);
  }
  const bucketLists = [...buckets.values()].map(list => list.sort((a,b) => rank(b) - rank(a)));
  for (let depth = 0; chosen.size < maxCandidateUnits; depth++) {
    let added = false;
    for (const list of bucketLists) {
      if (depth < list.length) {
        add(list[depth]);
        added = true;
      }
      if (chosen.size >= maxCandidateUnits) break;
    }
    if (!added) break;
  }

  return [...chosen].map((unit, index) => ({...unit, index}));
}

const floorPoseOrder = {sit:0, back:1, side:2, all4:3, kneel:4, plank:5, prone:6};
const uprightPoseOrder = {stand:0, chair:1, standKneel:2, standFloor:3};

function intensityWeight(unit) {
  const typeWeight = unit.type === 'cardio' ? 2.4 : unit.type === 'strength' ? 1.5 : 0.4;
  return typeWeight + unit.level * 1.2 + (unit.item.jumps ? 0.8 : 0) + (unit.regionList.length >= 2 ? 0.3 : 0);
}

function poseTransitionCost(a, b, poseRank) {
  if (!a || !b || a.pose === b.pose) return 0;
  return 0.45 + 0.12 * Math.abs((poseRank[a.pose] ?? 9) - (poseRank[b.pose] ?? 9));
}

function arrangeUnitSequence(units, {prevUnit = null, poseRank, curve = false}) {
  if (units.length <= 1) return [...units];
  const intensities = curve ? units.map(intensityWeight) : null;
  const minI = curve ? Math.min(...intensities) : 0;
  const spanI = curve ? Math.max(0.001, Math.max(...intensities) - minI) : 1;
  const normIntensity = unit => (intensityWeight(unit) - minI) / spanI;

  const curveCost = (unit, pos, len) => {
    if (!curve || len < 3) return 0;
    const progress = pos / (len - 1);
    const ideal = 1 - Math.abs(progress - 0.5) * 1.4;
    return Math.abs(normIntensity(unit) - ideal) * 0.15;
  };

  const totalCost = seq => {
    let cost = 0;
    const n = seq.length;
    if (prevUnit) {
      cost += muscleOverlapCost(prevUnit, seq[0]);
      if (prevUnit.isUpright === seq[0].isUpright) cost += poseTransitionCost(prevUnit, seq[0], poseRank);
      if (n > 1) cost += muscleOverlapCost(prevUnit, seq[1]) * 0.35;
    }
    for (let i = 0; i < n; i++) {
      cost += curveCost(seq[i], i, n);
      if (i > 0) {
        cost += muscleOverlapCost(seq[i - 1], seq[i]) + poseTransitionCost(seq[i - 1], seq[i], poseRank);
      }
      if (i > 1) {
        cost += muscleOverlapCost(seq[i - 2], seq[i]) * 0.35;
      }
    }
    return cost;
  };

  // Multi-start greedy across distinct starting units, then fast swap/relocate refinement.
  const seenStart = new Set();
  let bestSeq = null;
  let bestScore = Infinity;

  for (let start = 0; start < units.length; start++) {
    const startKey = `${units[start].id}:${units[start].pose}`;
    if (seenStart.has(startKey)) continue;
    seenStart.add(startKey);

    const remaining = units.filter((_, index) => index !== start);
    const seq = [units[start]];
    while (remaining.length) {
      const prev = seq.at(-1);
      const prev2 = seq.length >= 2 ? seq.at(-2) : prevUnit;
      const pos = seq.length;
      let pick = 0;
      let pickCost = Infinity;
      for (let i = 0; i < remaining.length; i++) {
        const cand = remaining[i];
        let step = muscleOverlapCost(prev, cand) + poseTransitionCost(prev, cand, poseRank) + curveCost(cand, pos, units.length);
        if (prev2) step += muscleOverlapCost(prev2, cand) * 0.35;
        if (step < pickCost) {
          pickCost = step;
          pick = i;
        }
      }
      seq.push(remaining.splice(pick, 1)[0]);
    }
    const score = totalCost(seq);
    if (score < bestScore) {
      bestScore = score;
      bestSeq = seq;
    }
  }

  // Local search: swap and relocate moves to eliminate any remaining adjacent muscle overlap.
  const hasAdjacentOverlap = seq => {
    if (prevUnit && muscleOverlapCost(prevUnit, seq[0]) > 0) return true;
    for (let i = 1; i < seq.length; i++) {
      if (muscleOverlapCost(seq[i - 1], seq[i]) > 0) return true;
    }
    return false;
  };
  if (hasAdjacentOverlap(bestSeq)) {
    for (let iter = 0; iter < 12; iter++) {
      let improved = false;
      for (let i = 0; i < bestSeq.length; i++) {
        for (let j = i + 1; j < bestSeq.length; j++) {
          const swapped = [...bestSeq];
          [swapped[i], swapped[j]] = [swapped[j], swapped[i]];
          const score = totalCost(swapped);
          if (score + 1e-6 < bestScore) {
            bestScore = score;
            bestSeq = swapped;
            improved = true;
          }
        }
      }
      if (bestSeq.length <= 20) {
        for (let i = 0; i < bestSeq.length; i++) {
          for (let j = 0; j < bestSeq.length; j++) {
            if (i === j || j === i - 1) continue;
            const relocated = [...bestSeq];
            const [item] = relocated.splice(i, 1);
            relocated.splice(j, 0, item);
            const score = totalCost(relocated);
            if (score + 1e-6 < bestScore) {
              bestScore = score;
              bestSeq = relocated;
              improved = true;
            }
          }
        }
      }
      if (!improved || !hasAdjacentOverlap(bestSeq)) break;
    }
  }

  return bestSeq;
}

function orderBlockUnits(blockUnits, isUpright, prevUnit = null) {
  if (!blockUnits.length) return [];
  const active = blockUnits.filter(unit => unit.type !== 'stretch');
  const stretches = blockUnits.filter(unit => unit.type === 'stretch');
  const poseRank = isUpright ? uprightPoseOrder : floorPoseOrder;
  const orderedActive = arrangeUnitSequence(active, {prevUnit, poseRank, curve: true});
  const orderedStretches = arrangeUnitSequence(stretches, {
    prevUnit: orderedActive.at(-1) ?? prevUnit,
    poseRank,
    curve: false
  });
  return [...orderedActive, ...orderedStretches];
}

function orderMainUnits(units) {
  const uprightUnits = units.filter(unit => unit.isUpright);
  const floorUnits = units.filter(unit => !unit.isUpright);
  const orderedUpright = orderBlockUnits(uprightUnits, true, null);
  const orderedFloor = orderBlockUnits(floorUnits, false, orderedUpright.at(-1) ?? null);
  return [...orderedUpright, ...orderedFloor];
}

export function generate(options, settings, random = Math.random) {
  const selected = selectedTrainingTypes(options);
  if (!selected.length) return null;
  const s = effectiveSettings(options, settings);
  const goalKey = selectedGoal(options);
  const goalSpec = goalKey ? goals[goalKey] : null;
  const pool = catalog.filter(item => allowed(item, options, s));
  const warm = pool.filter(item => item.type === 'warm');
  const cool = pool.filter(item => item.type === 'cool');
  const main = pool.filter(item => isMainType(item.type) && selected.includes(item.type));
  if (!warm.length || !cool.length || !main.length) return null;

  const seconds = options.minutes * 60;
  const byId = (items, key) => Object.fromEntries(items.map(item=>[item.id,
    phasePlan(key==='warm' ? warm : cool,item.pose,key,options.minutes,item,goalKey)]));
  const openings = byId(main,'warm');
  const closings = byId(main,'cool');
  const warmTimes = Object.fromEntries(main.map(item=>[item.id,estimate(openings[item.id])]));
  const coolTimes = Object.fromEntries(main.map(item=>[item.id,estimate(closings[item.id])+10]));
  const extended = options.minutes >= 30;
  const maxRepeats = extended ? 3 : 2;
  const moves = buildMoveUnits(main, options, s, openings, closings, warmTimes, coolTimes, random);
  if (!moves.length) return null;
  const maxRounds = extended ? Math.min(maxPlanRows, moves.length * maxRepeats) : 16;

  const targetRatios = goalSpec?.ratios
    ? Object.fromEntries(selected.map(type => [type, goalSpec.ratios[type] ?? (1 / selected.length)]))
    : Object.fromEntries(selected.map(type => [type, 1 / selected.length]));
  const ratioTotal = Object.values(targetRatios).reduce((a,b) => a + b, 0) || 1;
  for (const key of Object.keys(targetRatios)) targetRatios[key] /= ratioTotal;

  const focusRegions = goalSpec?.focusRegions ?? null;
  const focusZoneMask = focusRegions
    ? focusRegions.flatMap(region => regionZones[region]).reduce((bits, key) => bits | (zoneBits[key] ?? 0), 0)
    : zoneKeys.reduce((bits, key) => bits | zoneBits[key], 0);
  const wantBalanceRegions = !focusRegions && selected.length > 0;
  const usableAlignedGearMask = moves.reduce((mask, move) => move.gearAligned ? (mask | move.gearMask) : mask, 0);
  const usableAnyGearMask = moves.reduce((mask, move) => mask | move.gearMask, 0);
  const subgroupMap = new Map();
  for (const move of moves) {
    const key = move.subgroup || move.id;
    if (!subgroupMap.has(key)) subgroupMap.set(key, subgroupMap.size);
    move.subgroupIndex = subgroupMap.get(key);
  }
  const subgroupCount = subgroupMap.size;

  function scoreQuality(c) {
    const n = Math.max(1, c.rowCount);
    const u = Math.max(1, c.unitCount);
    let score = 0;

    // 1. Goal & regional focus / whole-body balance
    if (focusRegions) {
      score += (c.focusSum / n) * 5.2;
      if (focusRegions.length > 1) {
        const covered = focusRegions.filter(key => c.regionCounts[regionKeys.indexOf(key)] > 0).length;
        score += covered * 1.4;
      }
    } else if (wantBalanceRegions) {
      const covered = c.regionCounts.filter(count => count > 0).length;
      const maxR = Math.max(...c.regionCounts);
      const minR = Math.min(...c.regionCounts);
      score += covered * 2.1 - ((maxR - minR) / n) * 2.8;
    }

    // 2. Type ratio adherence
    if (selected.length > 1) {
      let l1 = 0;
      for (const type of selected) {
        l1 += Math.abs((c.typeCounts[type] / n) - targetRatios[type]);
      }
      score += (1 - l1 / 2) * 5.2;
    }

    // 3. Level suitability
    score += (c.levelFitSum / n) * 3.2;

    // 4. Active equipment utilization
    if (usableAnyGearMask) {
      const alignedCount = bitCount(c.gearMask & usableAlignedGearMask);
      const otherCount = bitCount(c.gearMask & ~usableAlignedGearMask);
      score += alignedCount * 6.2 + otherCount * 2.0;
      const cap = Math.max(bitCount(usableAnyGearMask), Math.ceil(n * 0.25));
      score += Math.min(c.gearRowCount, cap) * 0.7;
    }

    // 5. Muscle-zone variety, anti-overlap flow, goal bonus, posture economy, and deterministic randomness
    score += (c.distinct / u) * 3.4;
    score += (c.distinctSubgroups / u) * 2.2;
    score += bitCount(c.zoneMask & focusZoneMask) * 0.55;
    score += (c.goalBonusSum / n) * 1.6;
    score -= (c.repeatPenalty / u) * 0.45;
    score -= c.floorChanges * 0.65 + c.poseChanges * 0.1;
    score += (c.preference / u) * 1.5;
    return score;
  }

  function compareRound(a, b) {
    return b.typeCount - a.typeCount
      || b.quality - a.quality
      || b.distinct - a.distinct
      || a.floorChanges - b.floorChanges
      || a.poseChanges - b.poseChanges
      || b.total - a.total
      || b.preference - a.preference;
  }

  function compareFinished(a, b) {
    if (b.typeCount !== a.typeCount) return b.typeCount - a.typeCount;
    const aFit = seconds - a.total <= 75;
    const bFit = seconds - b.total <= 75;
    if (aFit !== bFit) return Number(bFit) - Number(aFit);
    if (!aFit && !bFit) {
      if (Math.abs(b.total - a.total) > 30) return b.total - a.total;
      return b.quality - a.quality || b.total - a.total;
    }
    if (extended) {
      const aDeep = a.rowCount > 16;
      const bDeep = b.rowCount > 16;
      if (aDeep !== bDeep) return Number(bDeep) - Number(aDeep);
    }
    return b.quality - a.quality || b.total - a.total;
  }

  let beam = [{
    units: [], counts: new Uint8Array(moves.length), subgroupCounts: new Uint8Array(subgroupCount),
    rowCount: 0, unitCount: 0, distinct: 0, distinctSubgroups: 0,
    types: 0, typeCount: 0, typeCounts: {strength:0, stretch:0, cardio:0},
    regionCounts: [0, 0, 0], zoneMask: 0, gearMask: 0, gearRowCount: 0,
    focusSum: 0, levelFitSum: 0, goalBonusSum: 0, repeatPenalty: 0,
    time: 0, total: 0, floorChanges: 0, poseChanges: 0, preference: 0, quality: -Infinity
  }];
  let best = null;

  for (let round = 0; round < maxRounds && beam.length; round++) {
    const expanded = [];
    for (const candidate of beam) {
      for (const move of moves) {
        const repetitions = candidate.counts[move.index];
        if (repetitions >= maxRepeats) continue;
        const first = candidate.first ?? move;
        const {opening, warmTime} = first;
        const {closing, coolTime} = move;
        const time = candidate.time + move.time;
        const total = time + warmTime + coolTime;
        const rowCount = candidate.rowCount + move.rowCount;
        if (!opening.length || !closing.length || total > seconds || rowCount + opening.length + closing.length > maxPlanRows) continue;
        const lastPose = candidate.lastPose ?? move.pose;
        const standingFloorChanges = candidate.floorChanges + floorChange(lastPose, move.pose);
        if (standingFloorChanges > 1) continue;

        const nextTypeCounts = {...candidate.typeCounts};
        nextTypeCounts[move.type] += move.rowCount;
        const nextRegionCounts = [...candidate.regionCounts];
        for (const r of move.regionList) nextRegionCounts[regionKeys.indexOf(r)] += move.rowCount;
        const stepRepeat = candidate.lastUnit ? muscleOverlapCost(candidate.lastUnit, move) : 0;

        const next = {
          parent: candidate,
          move,
          first,
          lastPose: move.pose,
          lastUnit: move,
          rowCount,
          unitCount: candidate.unitCount + 1,
          distinct: candidate.distinct + Number(repetitions === 0),
          distinctSubgroups: candidate.distinctSubgroups + Number(candidate.subgroupCounts[move.subgroupIndex] === 0),
          types: candidate.types | move.typeBit,
          typeCount: candidate.typeCount + Number(!(candidate.types & move.typeBit)),
          typeCounts: nextTypeCounts,
          regionCounts: nextRegionCounts,
          zoneMask: candidate.zoneMask | move.loadMask,
          gearMask: candidate.gearMask | move.gearMask,
          gearRowCount: candidate.gearRowCount + (move.hasGear ? move.rowCount : 0),
          focusSum: candidate.focusSum + move.focusFit * move.rowCount,
          levelFitSum: candidate.levelFitSum + move.levelFit * move.rowCount,
          goalBonusSum: candidate.goalBonusSum + move.goalBonus * move.rowCount,
          repeatPenalty: candidate.repeatPenalty + stepRepeat,
          time,
          total,
          opening,
          closing,
          floorChanges: standingFloorChanges,
          poseChanges: candidate.poseChanges + Number(lastPose !== move.pose),
          preference: candidate.preference + move.priority
        };
        next.quality = scoreQuality(next);
        expanded.push(next);
      }
    }
    if (!expanded.length) break;
    expanded.sort(compareRound);
    beam = expanded.slice(0, comparisonBeamSize).map(({parent, move, ...state}) => {
      const counts = parent.counts.slice();
      counts[move.index]++;
      const subgroupCounts = parent.subgroupCounts.slice();
      subgroupCounts[move.subgroupIndex]++;
      return {...state, counts, subgroupCounts, units: [...parent.units, move]};
    });
    for (const candidate of beam) {
      if (!best || compareFinished(candidate, best) < 0) best = candidate;
    }
  }
  if (!best) return null;

  const orderedUnits = orderMainUnits(best.units);
  const orderedMainRows = orderedUnits.flatMap(unit => unit.rows.map(row => ({...row})));
  const firstMain = orderedUnits[0].item;
  const lastMain = orderedUnits.at(-1).items.at(-1);
  let opening = openings[firstMain.id]?.length ? openings[firstMain.id] : best.opening;
  let closing = closings[lastMain.id]?.length ? closings[lastMain.id] : best.closing;
  if (estimate(opening) + best.time + estimate(closing) + 10 > seconds
      || opening.length + orderedMainRows.length + closing.length > maxPlanRows) {
    opening = best.opening;
    closing = best.closing;
  }

  const baseTotal = estimate(opening) + best.time + estimate(closing) + 10;
  const spareSeconds = Math.max(0, seconds - baseTotal);
  const spareRows = Math.max(0, maxPlanRows - orderedMainRows.length - opening.length - closing.length);
  const mixedOpening = mixPhase(opening, warm, 'warm', options.minutes, spareSeconds, spareRows);
  const mixedClosing = mixPhase(closing, cool, 'cool', options.minutes,
    spareSeconds + estimate(opening) - estimate(mixedOpening),
    spareRows + opening.length - mixedOpening.length);
  return arrangePhasePostures([...mixedOpening, ...orderedMainRows, ...mixedClosing]);
}

export function summarizePlan(rows, options, settings) {
  const s = effectiveSettings(options, settings);
  const selected = selectedTrainingTypes(options);
  const goalKey = selectedGoal(options);
  const main = rows.filter(row => isMainType(exercises[row.id].type));
  const regionCounts = {upper:0, core:0, lower:0};
  const levelCounts = [0, 0, 0];
  const typeCounts = {strength:0, stretch:0, cardio:0};
  const usedGearSet = new Set();
  let mainGearRows = 0;

  for (const row of main) {
    const item = exercises[row.id];
    typeCounts[item.type]++;
    levelCounts[item.level]++;
    for (const r of exerciseRegions(item)) regionCounts[r]++;
    if (item.gear.length) {
      mainGearRows++;
      for (const g of item.gear) usedGearSet.add(g);
    }
  }
  const regionTotal = Object.values(regionCounts).reduce((a,b) => a + b, 0) || 1;
  const regionPercents = Object.fromEntries(regionKeys.map(key => [key, Math.round(regionCounts[key] / regionTotal * 100)]));

  const usedGear = s.gear.filter(g => usedGearSet.has(g));
  const unusedGear = [];
  for (const g of s.gear) {
    if (usedGearSet.has(g)) continue;
    const allForGear = catalog.filter(item => Object.hasOwn(curatedSource, item.id)
      && isMainType(item.type) && item.gear.includes(g));
    const typeMatched = allForGear.filter(item => selected.includes(item.type));
    const poseMatched = typeMatched.filter(item => (item.requiredPoses ?? [item.pose]).every(pose => options.poses.includes(pose)));
    const levelMatched = poseMatched.filter(item => item.level <= s.level);
    const eligible = levelMatched.filter(item => isSchedulable(item, options, s));

    if (!typeMatched.length) {
      unusedGear.push({gear:g, reason:'type', message:`「${gear[g]}」を使う種目は現在の目的の対象外です。`});
    } else if (!poseMatched.length) {
      const neededPoses = [...new Set(typeMatched.flatMap(item => item.requiredPoses ?? [item.pose]))]
        .filter(pose => !options.poses.includes(pose));
      unusedGear.push({gear:g, reason:'pose', neededPoses,
        message:`「${gear[g]}」は「${neededPoses.map(p => poses[p]).join('・')}」を選ぶと組み込めます。`});
    } else if (!levelMatched.length) {
      const minLevel = Math.min(...poseMatched.map(item => item.level));
      unusedGear.push({gear:g, reason:'level', minLevel,
        message:`「${gear[g]}」の種目は負荷を上げると組み込めます。`});
    } else if (!eligible.length) {
      unusedGear.push({gear:g, reason:'restricted',
        message:`「${gear[g]}」の種目は避ける部位・除外・ジャンプ設定により対象外です。`});
    } else {
      unusedGear.push({gear:g, reason:'fit',
        message:`「${gear[g]}」の種目は時間配分の都合で今回は見送られました。`});
    }
  }

  return {
    goal: goalKey,
    level: s.level,
    selectedGear: [...s.gear],
    usedGear,
    unusedGear,
    mainTotalRows: main.length,
    mainGearRows,
    regions: regionCounts,
    regionPercents,
    levels: levelCounts,
    types: typeCounts
  };
}

export const menuMinutes = [10,15,20,30,40];

function mainTypes(rows) {
  return new Set(rows?.map(row=>exercises[row.id].type).filter(isMainType));
}

export function explainPlan(options, settings, rows) {
  const s = effectiveSettings(options, settings);
  const time = rows ? estimate(rows) : 0;
  const selected = selectedTrainingTypes(options);
  const gap = options.minutes*60-time;
  if (!selected.length) return {reason:'types',gap,time,missing:[],eligibleMain:0,suggestions:[]};
  const types = mainTypes(rows);
  const missing = selected.filter(type=>!types.has(type));
  if (rows && gap<=75 && !missing.length) return null;

  const eligible = catalog.filter(item=>isSchedulable(item,options,s));
  const eligibleMain = eligible.filter(item=>isMainType(item.type) && selected.includes(item.type));
  const eligibleTypes = new Set(eligibleMain.map(item=>item.type));
  const reason = !options.poses.length ? 'poses'
    : !eligibleMain.length ? 'main'
    : !eligible.some(item=>item.type==='warm') ? 'warm'
    : !eligible.some(item=>item.type==='cool') ? 'cool'
    : missing.some(type=>!eligibleTypes.has(type)) ? 'type'
    : rows ? 'sequence' : 'fit';

  const suggestions = [];
  const tryOption = (change, kind, value) => {
    const next = {...options,...change};
    const candidate = generate(next,s,()=>0);
    if (!candidate) return;
    const duration = estimate(candidate);
    const nextTypes = mainTypes(candidate);
    const addsType = missing.some(type=>nextTypes.has(type)) && [...types].every(type=>nextTypes.has(type));
    const keepsTypes = [...types].every(type=>nextTypes.has(type));
    const fitsBetter = next.minutes*60-duration < gap
      && (kind==='time' ? next.minutes*60-duration<=75 : duration>=time);
    if (!rows || addsType || (keepsTypes && (fitsBetter || duration >= time+45))) {
      suggestions.push({kind,value,options:next,rows:candidate,time:duration,addsType});
    }
  };

  for (const pose of Object.keys(phaseExercises)) {
    if (!options.poses.includes(pose)) tryOption({poses:[...options.poses,pose]},'pose',pose);
  }
  if (rows && gap>75) {
    const shorter = menuMinutes.find(minutes=>minutes<options.minutes && minutes*60>=time-75);
    if (shorter) tryOption({minutes:shorter},'time',shorter);
  } else if (!rows && options.minutes<40) {
    for (const longer of menuMinutes.filter(minutes=>minutes>options.minutes)) {
      tryOption({minutes:longer},'time',longer);
      if (suggestions.some(item=>item.kind==='time')) break;
    }
  }
  if (!rows && options.poses.length) {
    for (const type of Object.keys(mainTypeBits)) {
      if (selected.length!==1 || selected[0]!==type) tryOption({goal:'custom',types:[type]},'type',type);
    }
  }
  suggestions.sort((a,b)=>Number(b.addsType)-Number(a.addsType)
    || (options.minutes*60-a.time<0) - (options.minutes*60-b.time<0)
    || Math.abs(options.minutes*60-a.time)-Math.abs(options.minutes*60-b.time));
  return {reason,gap,time,missing,eligibleMain:eligibleMain.length,suggestions:suggestions.slice(0,3)};
}

function findPartnerIndex(rows, index) {
  const current = rows[index];
  if (!current) return -1;
  const partnerId = sidePartner(current.id);
  if (!partnerId) return -1;
  const phase = phaseOf(exercises[current.id]);
  const order = rightSidePartner.has(current.id) ? [index + 1, index - 1] : [index - 1, index + 1];
  for (const candidate of order) {
    if (candidate >= 0 && candidate < rows.length
        && rows[candidate].id === partnerId
        && phaseOf(exercises[rows[candidate].id]) === phase) {
      return candidate;
    }
  }
  return rows.findIndex((row, i) => i !== index && row.id === partnerId && phaseOf(exercises[row.id]) === phase);
}

export function replaceRow(rows, index, replacementRow, options, settings) {
  const s = effectiveSettings(options, settings);
  const partnerIndex = findPartnerIndex(rows, index);
  const newPartnerId = sidePartner(replacementRow.id);
  const replacement = newPartnerId
    ? (() => {
        const partnerDose = dose(exercises[newPartnerId], s, options);
        return [replacementRow, {...partnerDose, rest: Math.min(partnerDose.rest, 10)}];
      })()
    : [replacementRow];
  if (partnerIndex >= 0) {
    const first = Math.min(index, partnerIndex);
    const second = Math.max(index, partnerIndex);
    const next = [...rows.slice(0, first), ...replacement, ...rows.slice(first + 1, second), ...rows.slice(second + 1)];
    return arrangePhasePostures(next);
  }
  const next = [...rows.slice(0, index), ...replacement, ...rows.slice(index + 1)];
  return arrangePhasePostures(next);
}

export function alternatives(rows, index, options, settings) {
  const s = effectiveSettings(options, settings);
  const current = exercises[rows[index].id];
  const selected = selectedTrainingTypes(options);
  const goalKey = selectedGoal(options);
  const focusSet = goalKey && goals[goalKey].focusRegions ? new Set(goals[goalKey].focusRegions) : null;
  const currentPartner = sidePartner(current.id);
  const partnerIndex = findPartnerIndex(rows, index);
  const isPaired = partnerIndex >= 0;
  const candidates = catalog.filter(item => {
    if (item.id === current.id || item.id === currentPartner) return false;
    if (!allowed(item, options, s)) return false;
    if (!(item.type === current.type || (selected.includes(item.type) && selected.includes(current.type)))) return false;
    if (['warm','cool'].includes(current.type)) {
      return Boolean(current.held) === Boolean(item.held) && !rows.some(row => row.id === item.id);
    }
    const candidatePartner = sidePartner(item.id);
    if (!isPaired) return !candidatePartner;
    if (!candidatePartner) return true;
    return rightSidePartner.has(item.id) && allowed(exercises[candidatePartner], options, s);
  });
  const firstIndex = isPaired ? Math.min(index, partnerIndex) : index;
  const lastIndex = isPaired ? Math.max(index, partnerIndex) : index;
  const prevNeighbor = firstIndex > 0 && isMainType(exercises[rows[firstIndex - 1].id].type)
    ? exercises[rows[firstIndex - 1].id] : null;
  const nextNeighbor = lastIndex + 1 < rows.length && isMainType(exercises[rows[lastIndex + 1].id].type)
    ? exercises[rows[lastIndex + 1].id] : null;
  const rank = item => Number(item.pose === current.pose) * 4
    + (isMainType(item.type)
      ? levelFitScore(item, s.level)
        + focusFitScore(exerciseRegions(item), focusSet)
        + (item.gear.length ? 1.2 : 0)
        - (muscleOverlapCost(prevNeighbor, item) + muscleOverlapCost(nextNeighbor, item)) * 0.45
      : 0);
  return candidates.map(item => {
    const row = dose(item, s, options);
    if (['warm','cool'].includes(current.type)) {
      if (item.held) row.seconds = (options.minutes>=20 ? 20 : 15) * (item.sides ? 2 : 1);
      else row.seconds = Math.min(item.pose==='all4' ? 35 : 90,rows[index].seconds);
      if (item.sides) row.seconds = Math.max(2,row.seconds - row.seconds % 2);
      row.rest = rows[index].rest;
    }
    return row;
  }).filter(row => {
    const next = replaceRow(rows, index, row, options, s);
    return next.length <= maxPlanRows && estimate(next) <= options.minutes * 60;
  })
    .sort((a,b) => rank(exercises[b.id]) - rank(exercises[a.id]));
}

function uniqueKeys(list, table) {
  if (!Array.isArray(list) || list.some(key => typeof key !== 'string' || !Object.hasOwn(table,key))) {
    throw new Error('バックアップの設定項目が不正です。');
  }
  return [...new Set(list)];
}

const numberBetween = (n, low, high) => Number.isInteger(n) && n >= low && n <= high;

export function validate(data) {
  if (data?.version !== 1 || !Array.isArray(data.saved) || !Array.isArray(data.history) || !data.settings) {
    throw new Error('workit のバックアップ（バージョン1）を選んでください。');
  }
  const s = data.settings;
  if (s.adjustments !== undefined && (typeof s.adjustments !== 'object' || s.adjustments === null || Array.isArray(s.adjustments))) {
    throw new Error('バックアップの強度または音声設定が不正です。');
  }
  const adjustmentEntries = Object.entries(s.adjustments ?? {});
  if (!numberBetween(s.level, 0, 2) || !numberBetween(s.volume, 0, 100) || typeof s.voice !== 'boolean'
    || adjustmentEntries.some(([key,value]) => !Object.hasOwn(exercises,key) || !numberBetween(value,-2,2))) {
    throw new Error('バックアップの強度または音声設定が不正です。');
  }
  const settings = {
    gear: uniqueKeys(s.gear, gear), blocked: uniqueKeys(s.blocked, zones),
    excluded: uniqueKeys(s.excluded, exercises), known: uniqueKeys(s.known, exercises),
    level:s.level, volume:s.volume, voice:s.voice, adjustments:Object.fromEntries(adjustmentEntries)
  };
  const id = val => typeof val === 'string' && /^[\w-]{1,64}$/.test(val);
  const name = val => typeof val === 'string' && val.trim().length && val.length <= 100;
  const dates = val => typeof val === 'string' && Number.isFinite(Date.parse(val));
  const cleanRow = row => {
    if (!row || typeof row !== 'object' || !Object.hasOwn(exercises,row.id) || !numberBetween(row.rest,0,180)
      || (row.reps === undefined ? !numberBetween(row.seconds,1,600)
        : row.seconds !== undefined || !numberBetween(row.reps,1,60))) throw new Error('種目データが不正です。');
    if (exercises[row.id].sides && (row.seconds ?? row.reps) % 2) throw new Error('左右の種目データが不正です。');
    return row.reps === undefined ? {id:row.id, rest:row.rest, seconds:row.seconds} : {id:row.id, rest:row.rest, reps:row.reps};
  };
  const saved = data.saved.map(entry => {
    if (!entry || typeof entry !== 'object' || !id(entry.id) || !name(entry.name)
      || !numberBetween(entry.options?.minutes,10,40) || !Array.isArray(entry.rows)
      || entry.rows.length < 3 || entry.rows.length > maxPlanRows) throw new Error('保存メニューが不正です。');
    const rows = entry.rows.map(cleanRow);
    const order = rows.map(row=>({warm:0,strength:1,stretch:1,cardio:1,cool:2})[exercises[row.id].type]);
    // Older menus used the same format and did not budget for side switches.
    if (totalTime(rows,effort) > entry.options.minutes*60 || order[0]!==0 || order.at(-1)!==2
      || !order.includes(1) || order.some((phase,index)=>index>0 && phase<order[index-1])) {
      throw new Error('保存メニューの並び順が不正です。');
    }
    const {goal,purpose,types,minutes,noJump,level,gear:optionGear} = entry.options;
    if (goal!==undefined && (typeof goal!=='string' || !Object.hasOwn(goals,goal))) {
      throw new Error('保存メニューの目的が不正です。');
    }
    if (level!==undefined && !numberBetween(level,0,2)) {
      throw new Error('保存メニューの負荷設定が不正です。');
    }
    const cleanGear = optionGear===undefined ? undefined : uniqueKeys(optionGear,gear);
    const selection = types===undefined
      ? (purpose===undefined ? (goal && goals[goal].types ? {} : null) : {purpose})
      : {types:uniqueKeys(types,mainTypeBits)};
    if (!selection || (selection.purpose!==undefined && (typeof purpose!=='string' || !Object.hasOwn(purposes,purpose)))
      || (selection.types!==undefined && !selection.types.length)) {
      throw new Error('保存メニューの運動の種類が不正です。');
    }
    if (noJump!==undefined && typeof noJump!=='boolean') {
      throw new Error('保存メニューのジャンプ設定が不正です。');
    }
    return {id:entry.id, name:entry.name, options:{
      ...(goal===undefined ? {} : {goal}),
      ...selection, minutes, poses:uniqueKeys(entry.options.poses,poses),
      ...(noJump===undefined ? {} : {noJump}),
      ...(level===undefined ? {} : {level}),
      ...(cleanGear===undefined ? {} : {gear:cleanGear})
    }, rows};
  });
  const history = data.history.map(entry => {
    if (!entry || typeof entry !== 'object' || !id(entry.id) || !name(entry.name) || !dates(entry.date) || !numberBetween(entry.active,0,86400)
      || typeof entry.ended !== 'boolean' || !Array.isArray(entry.results) || entry.results.length > maxPlanRows
      || (entry.rating !== '' && !Object.hasOwn(ratingLabels,entry.rating))) throw new Error('履歴の形式が不正です。');
    const results = entry.results.map(item => {
      if (!item || typeof item !== 'object') throw new Error('履歴の種目データが不正です。');
      const row = cleanRow(item.row);
      if (!Object.hasOwn(statusLabels,item.status) || (item.rating && !Object.hasOwn(ratingLabels,item.rating))) {
        throw new Error('履歴の種目データが不正です。');
      }
      return {row, status:item.status, rating:item.rating || ''};
    });
    return {id:entry.id, name:entry.name, date:entry.date, active:entry.active, ended:entry.ended, results, rating:entry.rating};
  });
  for (const entries of [saved,history]) {
    if (new Set(entries.map(entry => entry.id)).size !== entries.length) throw new Error('同じ記録が複数あります。');
  }
  return {version:1, settings, saved, history};
}
