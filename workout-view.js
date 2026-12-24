import {catalog, exercises, gear, isMainType, levels, phases, poses, zones} from './catalog.js?v=21';
import {curatedSource, evidence} from './evidence.js?v=18';
import {allowed, effort, exerciseRegions, protectiveZones, sideSwitchSeconds} from './planner.js?v=30';
import {hiitExercises, hiitGroups, hiitPoses, hiitSubgroups} from './hiit-library.js?v=5';

export function latestExerciseResults(history) {
  const latest = new Map();
  for (const entry of history) {
    const timestamp = Date.parse(entry.date);
    for (const result of entry.results) {
      const {id} = result.row;
      const previous = latest.get(id);
      if (!previous || timestamp >= previous.timestamp) {
        latest.set(id,{result,timestamp});
      }
    }
  }
  return latest;
}

export function weeklyActivity(history, now = new Date()) {
  const start = new Date(now);
  start.setHours(0,0,0,0);
  start.setDate(start.getDate() - (start.getDay()+6)%7);
  const end = new Date(start);
  end.setDate(end.getDate()+7);
  const days = new Set();
  let seconds = 0;
  for (const entry of history) {
    const date = new Date(entry.date);
    if (date < start || date >= end || entry.active <= 0) continue;
    days.add(date.getDay());
    seconds += entry.active;
  }
  return {days:days.size,seconds};
}

export function recentTrainingContext(history, now = new Date()) {
  const nowMs = now.getTime();
  const windowMs = 36 * 60 * 60 * 1000;
  const recentIds = new Set();
  const regionCounts = {upper:0, core:0, lower:0};
  let hadPain = false;
  let mainDone = 0;

  for (const entry of history) {
    const elapsed = nowMs - Date.parse(entry.date);
    if (!Number.isFinite(elapsed) || elapsed < 0 || elapsed > windowMs) continue;
    for (const res of entry.results ?? []) {
      const item = exercises[res.row?.id];
      if (!item) continue;
      if (res.status === 'pain') hadPain = true;
      if (!isMainType(item.type)) continue;
      if (res.status === 'done' || res.status === 'pain') {
        recentIds.add(item.id);
        if (res.status === 'done') {
          mainDone++;
          for (const r of exerciseRegions(item)) regionCounts[r]++;
        }
      }
    }
  }

  const totalRegion = regionCounts.upper + regionCounts.core + regionCounts.lower;
  let dominantRegion = null;
  let suggestedGoals = [];
  let message = '';

  if (hadPain) {
    suggestedGoals = ['recovery'];
    message = '直近のトレーニングで痛みによる停止がありました。無理をせず「ほぐし・回復」や、負担を避ける部位の設定をご検討ください。';
  } else if (mainDone >= 4 && totalRegion > 0) {
    const lowerShare = regionCounts.lower / totalRegion;
    const upperCoreShare = (regionCounts.upper + regionCounts.core) / totalRegion;
    if (lowerShare >= 0.55) {
      dominantRegion = 'lower';
      suggestedGoals = ['upper', 'recovery'];
      message = '直近のトレーニングは下半身中心でした。筋肉の回復を促すため、今日は「上半身・体幹」や「ほぐし・回復」もおすすめです。';
    } else if (upperCoreShare >= 0.72) {
      dominantRegion = 'upper';
      suggestedGoals = ['lower', 'recovery'];
      message = '直近のトレーニングは上半身・体幹中心でした。筋肉の回復を促すため、今日は「下半身強化」や「ほぐし・回復」もおすすめです。';
    }
  }

  return {recentIds: [...recentIds], hadPain, dominantRegion, suggestedGoals, message};
}

export const exerciseTypes = {warm:'準備運動',strength:'筋力',stretch:'柔軟性',cool:'整理運動',cardio:'有酸素'};
export const trainingTypes = {strength:exerciseTypes.strength,stretch:exerciseTypes.stretch,cardio:exerciseTypes.cardio};
export const libraryPoses = {...poses,...hiitPoses};
export const libraryGear = gear;
export const defaultLibraryFilters = {query:'',pose:'',type:'',classification:'',availableOnly:false,noJump:false};
export const hiitById = Object.fromEntries(hiitExercises.map(item=>[item.id,item]));

export function workoutBreakdown(rows) {
  const blocks = Object.keys(phases).map(phase=>({phase,seconds:0,count:0}));
  for (const [index,row] of rows.entries()) {
    const item = exercises[row.id];
    const phase = ['warm','cool'].includes(item.type) ? item.type : 'main';
    const block = blocks.find(block=>block.phase===phase);
    block.seconds += effort(row) + (item.sides ? sideSwitchSeconds : 0) + (index ? row.rest : 0);
    block.count++;
  }
  const total = blocks.reduce((sum,block)=>sum+block.seconds,0);
  return blocks.filter(block=>block.count).map(block=>({...block,percent:block.seconds/total*100}));
}

const normalize = value => value.normalize('NFKC').toLocaleLowerCase('ja')
  .replace(/[ァ-ヶ]/g, kana=>String.fromCharCode(kana.charCodeAt(0) - 0x60)).trim();
const groupsByZone = {shoulder:'arms',forearm:'arms',chest:'arms',upper:'arms',core:'abs',
  hip:'legs',quad:'legs',ham:'legs',calf:'legs'};

// These catalog IDs preserve the cooldown role and timing of the same movement.
const cooldownByMovement = {
  'calf-stretch':'cool-calf', 'side-bend':'cool-side', 'sit-ham':'cool-sit-ham',
  'sit-hips':'cool-sit-hip', 'back-ham':'cool-back-ham'
};
const mergedIds = new Set(Object.values(cooldownByMovement));
const library = new Map(catalog.filter(item=>Object.hasOwn(curatedSource,item.id) && !mergedIds.has(item.id)).map(item=> {
  const hiit = hiitById[item.id];
  const group = hiit?.group ?? groupsByZone[item.load[0]] ?? 'abs';
  const cooldown = exercises[cooldownByMovement[item.id]];
  const variants = cooldown ? [item,cooldown] : [item];
  const types = variants.map(variant=>variant.type);
  const target = evidence[item.id].target;
  const searchText = normalize([
    item.name, target, libraryPoses[item.pose], ...types.map(type=>trainingTypes[type]), hiitGroups[group],
    item.gear.length ? item.gear.map(key=>libraryGear[key]).join(' ') : '道具なし',
    ...item.load.map(key=>zones[key]),
    ...(hiit ? [
      hiit.name, hiitGroups[hiit.group], hiitSubgroups[hiit.subgroup].name,
      ...hiit.sources.map(source=>source.title)
    ] : [])
  ].join(' '));
  return [item.id,{...item,steps:cooldown?.steps ?? item.steps,types,variants,target,hiit,group,searchText}];
}));

export const libraryExercise = id => library.get(id);

export function filterExercises({
  query='',pose='',type='',classification='',availableOnly=false,noJump=false
}, settings) {
  const terms = normalize(query).split(/\s+/).filter(Boolean);
  const matches = [...library.values()].filter(item=>
    (!pose || item.pose===pose) && (!type || item.types.includes(type))
    && (!classification || item.group===classification || item.hiit?.subgroup===classification)
    && (!noJump || !item.jumps)
    && terms.every(term=>item.searchText.includes(term))
  );
  const options = {poses:Object.keys(poses),noJump};
  return matches.map(item=>({...item,available:item.variants.some(variant=>
    (!type || variant.type===type) && allowed(variant,options,settings)
  )})).filter(item=>!availableOnly || item.available);
}

const standingOnlyPoses = new Set(['stand','chair']);

export function planPrepSummary(rows) {
  const gearSet = new Set();
  const poseOrder = [];
  let needsFloor = false;
  for (const row of rows) {
    const item = exercises[row.id];
    if (!item) continue;
    for (const key of item.gear) gearSet.add(key);
    if (!poseOrder.includes(item.pose)) poseOrder.push(item.pose);
    if (!standingOnlyPoses.has(item.pose)) needsFloor = true;
  }
  const postureLabels = poseOrder.map(pose => libraryPoses[pose] ?? pose);
  const postureFlow = !postureLabels.length ? '—'
    : !needsFloor ? `${postureLabels.join(' → ')}（マット不要）`
    : `${postureLabels.join(' → ')}`;
  return {
    gear: [...gearSet],
    poses: poseOrder,
    needsFloor,
    postureFlow
  };
}

export function unavailableReason(item, settings, {type = '', noJump = false} = {}) {
  const options = {poses:Object.keys(poses), noJump};
  const variants = (item.variants ?? [item]).filter(variant => !type || variant.type === type);
  if (!variants.length || variants.some(variant => allowed(variant, options, settings))) return '';
  const sample = variants[0];
  const reasons = [];
  if (variants.every(variant => settings.excluded.includes(variant.id))) {
    reasons.push('除外設定中');
  }
  if (noJump && variants.every(variant => variant.jumps)) {
    reasons.push('ジャンプなし設定で対象外');
  }
  const minLevel = Math.min(...variants.map(variant => variant.level));
  if (minLevel > settings.level) {
    reasons.push(`負荷「${levels[minLevel]}」以上`);
  }
  const missingGear = sample.gear.filter(key => !settings.gear.includes(key));
  if (missingGear.length) {
    reasons.push(`道具（${missingGear.map(key => libraryGear[key]).join('・')}）が必要`);
  }
  const blocked = protectiveZones(sample).filter(zone => settings.blocked.includes(zone));
  if (blocked.length) {
    reasons.push(`保護部位（${blocked.slice(0,2).map(zone => zones[zone]).join('・')}${blocked.length > 2 ? 'ほか' : ''}）に該当`);
  }
  return reasons.join(' · ') || '現在の設定では対象外';
}
