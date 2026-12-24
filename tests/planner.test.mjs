import assert from 'node:assert/strict';
import test from 'node:test';
import {catalog, exercises, goals, poses, purposes, frames, stepLayout, stepStages, heelDigFloor, heelDigStages, kneeRollStages, diagramFloor, footGuides} from '../catalog.js?v=20';
import {curatedSource, evidence, intensity, references} from '../evidence.js?v=18';
import {allowed, alternatives, arrangePhasePostures, defaultSettings, dose, estimate, floorChanges, generate, muscleOverlapCost, protectiveZones, replaceRow, sidePartner, summarizePlan, validate, explainPlan, setLabels} from '../planner.js?v=30';

const defaultOptions = {purpose:'stretch', minutes:15, poses:Object.keys(poses)};
const withinPhaseChanges = rows=>floorChanges(rows,{includePhaseBoundaries:false});

test('checked training types can be combined in any nonempty selection', () => {
  const choices = ['strength','stretch','cardio'];
  for (let mask=1; mask<8; mask++) {
    const types = choices.filter((_,index)=>mask & (1<<index));
    const options = {types,minutes:15,poses:['stand'],noJump:true};
    const plan = generate(options,defaultSettings,()=>.42);
    assert.ok(plan,types.join(','));
    const actual = new Set(plan.map(row=>exercises[row.id].type).filter(type=>choices.includes(type)));
    assert.deepEqual(actual,new Set(types));
  }
  const options = {types:[],minutes:15,poses:['stand']};
  assert.equal(generate(options,defaultSettings),null);
  assert.equal(explainPlan(options,defaultSettings,null).reason,'types');

  const limited = {...options,types:['stretch','cardio']};
  const settings = {...defaultSettings,excluded:catalog.filter(item=>item.type==='cardio').map(item=>item.id)};
  const plan = generate(limited,settings,()=>.42);
  assert.ok(plan);
  assert.deepEqual(explainPlan(limited,settings,plan).missing,['cardio']);
});

test('standing warm-up and cooldown can surround a floor-only main workout', () => {
  const options = {purpose:'strength',minutes:10,poses:['stand','back']};
  const permitted = ['march','bridge','slow-march'];
  const settings = {...defaultSettings,excluded:Object.keys(curatedSource).filter(id=>!permitted.includes(id))};
  const plan = generate(options,settings,()=>0);
  assert.ok(plan);
  assert.deepEqual(new Set(plan.map(row=>row.id)),new Set(permitted));
  assert.equal(floorChanges(plan),2);
  assert.equal(withinPhaseChanges(plan),0);
  assert.ok(estimate(plan)<=options.minutes*60);
});

test('substitutions may introduce a floor transition at either phase boundary', () => {
  const options = {purpose:'strength',minutes:10,poses:['stand','back']};
  const rows = [{id:'march',seconds:90,rest:0},{id:'squat',reps:4,rest:30},
    {id:'bridge',reps:4,rest:30},{id:'back-breathe',seconds:40,rest:10}];
  for (const [index,id] of [[0,'heel-slide'],[3,'slow-march']]) {
    const replacement = alternatives(rows,index,options,defaultSettings).find(row=>row.id===id);
    assert.ok(replacement,id);
    const changed = rows.with(index,replacement);
    assert.equal(floorChanges(changed),2);
    assert.equal(withinPhaseChanges(changed),1);
  }
});

test('both warm-up and cooldown can be generated with a change of posture', () => {
  const options = {types:['strength'],minutes:10,poses:['stand','back']};
  const permitted = ['march','heel-slide','warm-pelvic','bridge','cool-slide','back-breathe','slow-march'];
  const settings = {...defaultSettings,excluded:Object.keys(curatedSource).filter(id=>!permitted.includes(id))};
  const rows = generate(options,settings,()=>0);
  for (const type of ['warm','cool']) {
    const phase = rows.filter(({id})=>exercises[id].type===type);
    assert.deepEqual([...new Set(phase.map(({id})=>exercises[id].pose))],['stand','back']);
    if (type==='cool') assert.equal(phase.at(-1).id,'back-breathe');
  }
  assert.ok(estimate(rows)<=options.minutes*60);
});

test('swapping posture in both warm-up and cooldown keeps standing exercises first', () => {
  const options = {types:['strength'],minutes:10,poses:['stand','back']};
  const rows = [{id:'heel-slide',seconds:40,rest:0},{id:'warm-pelvic',seconds:40,rest:10},
    {id:'bridge',reps:4,rest:30},{id:'cool-slide',seconds:40,rest:10},{id:'back-breathe',seconds:40,rest:10}];
  const opening = alternatives(rows,0,options,defaultSettings).find(row=>row.id==='march');
  assert.ok(opening);
  const changed = arrangePhasePostures(rows.with(0,opening));
  const closing = alternatives(changed,4,options,defaultSettings).find(row=>row.id==='slow-march');
  assert.ok(closing);
  const final = arrangePhasePostures(changed.with(4,closing));
  assert.equal(withinPhaseChanges(final),2);
  assert.deepEqual(final.map(row=>row.id),['march','warm-pelvic','bridge','slow-march','cool-slide']);
});

test('standing-first sorting is stable per phase and preserves the workout time', () => {
  const rows = [{id:'heel-slide',seconds:40,rest:0},{id:'march',seconds:45,rest:10},
    {id:'warm-knee',seconds:30,rest:12},{id:'bridge',reps:4,rest:30},
    {id:'calf',reps:4,rest:25},{id:'sit-ham',seconds:30,rest:20},
    {id:'cool-slide',seconds:40,rest:10},{id:'slow-march',seconds:45,rest:15}];
  const sorted = arrangePhasePostures(rows);
  assert.deepEqual(sorted.map(row=>row.id),['march','warm-knee','heel-slide','calf','bridge','sit-ham','slow-march','cool-slide']);
  assert.equal(sorted[0].rest,0);
  assert.equal(sorted[2].rest,10);
  assert.equal(estimate(sorted),estimate(rows));
  assert.equal(rows[0].rest,0);
  assert.equal(withinPhaseChanges(sorted),3);
});

test('the transition limit still counts standing and floor round trips within the main phase', () => {
  const rows = ['heel-slide','fallout','sit-ham','sit-hips','sit-turn','sit-hips',
    'calf-stretch','side-bend','calf-stretch','rock-stretch','toe'].map(id => ({id}));
  assert.equal(floorChanges(rows),3);
  assert.equal(withinPhaseChanges(rows),2);
  const replacement = generate(defaultOptions,defaultSettings,()=>.42);
  assert.ok(replacement);
  assert.deepEqual(replacement,arrangePhasePostures(replacement));
});

test('generator keeps standing and floor in blocks while honoring excluded regions, equipment, and time', () => {
  let plans = 0;
  const originalPoses = ['stand','sit','back','all4','kneel','side'];
  const selections = Array.from({length:(1<<originalPoses.length)-1},(_,i)=>
    originalPoses.filter((_,bit)=>(i+1)&(1<<bit)));
  selections.push(['stand','plank'],['plank','all4'],['prone','back'],Object.keys(poses));
  for (const enabled of selections) {
    for (const purpose of Object.keys(purposes)) {
      for (const minutes of [10,15,20,30,40]) {
        for (const settings of [
          defaultSettings,
          {...defaultSettings,level:2,gear:['wall','step','band']},
          {...defaultSettings,blocked:['shoulder','calf'],gear:[]}
        ]) {
          const options = {purpose,minutes,poses:enabled};
          const plan = generate(options,settings,()=>.37);
          if (!plan) continue;
          plans++;
          assert.ok(estimate(plan)<=minutes*60);
          assert.ok(plan.every(row=>allowed(exercises[row.id],options,settings) && Object.hasOwn(curatedSource,row.id)));
          assert.deepEqual(plan,arrangePhasePostures(plan),JSON.stringify({options,plan}));
        }
      }
    }
  }
  assert.ok(plans>900);
});

test('30- and 40-minute plans extend past 16 sets and survive saving and backup restore', () => {
  const settings = {...defaultSettings,excluded:catalog.filter(item=>item.id.startsWith('hiit-')).map(item=>item.id)};
  for (const [minutes,selectedPoses] of [[30,['sit','back']],[40,Object.keys(poses)]]) {
    const options = {purpose:'mixed',minutes,poses:selectedPoses};
    const rows = generate(options,settings,()=>.42);
    const main = rows.filter(row=>['strength','stretch'].includes(exercises[row.id].type));
    assert.ok(main.length>16);
    assert.ok(estimate(rows)>=minutes*60-75);
    assert.ok(estimate(rows)<=minutes*60);
    assert.deepEqual(rows,arrangePhasePostures(rows));
    const labels = setLabels(rows);
    assert.ok(labels.includes('2セット目'));
    assert.ok(!labels.includes('4セット目'));
    assert.ok(rows.length>30);

    const saved = [{id:'test-saved',name:'テスト',options,rows}];
    const history = [{id:'test-history',name:'テスト',date:new Date(0).toISOString(),active:0,ended:false,
      rating:'',results:rows.map(row=>({row,status:'done',rating:''}))}];
    const restored = validate({version:1,settings,saved,history});
    assert.deepEqual(restored.saved,saved);
    assert.deepEqual(restored.history,history);
  }
  assert.deepEqual(setLabels([{id:'a'},{id:'b'},{id:'a'},{id:'a'}]),['1セット目','','2セット目','3セット目']);
});

test('substitutions preserve the posture and time limits', () => {
  const plan = generate(defaultOptions,defaultSettings,()=>.42);
  let substitutions = 0;
  for (const index of plan.keys()) {
    for (const option of alternatives(plan,index,defaultOptions,defaultSettings)) {
      const replaced = arrangePhasePostures(plan.with(index,option));
      assert.deepEqual(replaced,arrangePhasePostures(replaced));
      assert.ok(estimate(replaced)<=defaultOptions.minutes*60);
      substitutions++;
    }
  }
  assert.ok(substitutions>0);
});

test('same-region exercises can be generated, swapped and restored from a backup', () => {
  const options = {purpose:'strength',minutes:10,poses:['stand']};
  const settings = {...defaultSettings,excluded:Object.keys(curatedSource).filter(id=>
    exercises[id].type==='strength' && id!=='calf' && id!=='toe-raise')};
  const generated = generate(options,settings,()=>0);
  const main = generated.filter(row=>exercises[row.id].type==='strength');
  assert.ok(main.length>=2);
  assert.deepEqual(new Set(main.map(row=>row.id)),new Set(['calf','toe-raise']));
  assert.ok(main.every(row=>exercises[row.id].load.includes('calf')));

  const rows = [{id:'march',seconds:45,rest:0},{id:'calf',reps:4,rest:30},
    {id:'squat',reps:4,rest:30},{id:'slow-march',seconds:45,rest:10}];
  const swap = alternatives(rows,2,options,defaultSettings).find(row=>row.id==='toe-raise');
  assert.ok(swap);
  const saved = [{id:'test-saved',name:'テスト',options,rows:rows.with(2,swap)}];
  const history = [{id:'test-history',name:'テスト',date:new Date(0).toISOString(),active:0,ended:false,
    rating:'',results:[{row:swap,status:'overlap',rating:''}]}];
  const restored = validate({version:1,settings:defaultSettings,saved,history});
  assert.deepEqual(restored.saved,saved);
  assert.deepEqual(restored.history,history);
});

test('every exercise has a load description, intensity guidance, and references', () => {
  for (const exercise of catalog) {
    const entry = evidence[exercise.id];
    assert.ok(entry.target,exercise.id);
    assert.ok(intensity[exercise.type],exercise.id);
    assert.ok(entry.refs.length,exercise.id);
    assert.ok(entry.refs.every(ref=>new URL(references[ref][1]).protocol==='https:'),exercise.id);
  }
});

test('only source-checked exercises are eligible, including when swapping a move', () => {
  const options = {...defaultOptions,poses:['sit']};
  const plan = generate(options,defaultSettings,()=>.42);
  assert.ok(plan);
  assert.ok(plan.some(row=>row.id==='sit-ham'));
  assert.ok(!allowed(exercises['sit-march'],options,defaultSettings));
  for (const id of Object.keys(curatedSource)) {
    assert.ok(evidence[id].refs.includes(curatedSource[id]));
    assert.ok(references[curatedSource[id]]);
  }
  for (const index of plan.keys()) {
    assert.ok(alternatives(plan,index,options,defaultSettings).every(row=>Object.hasOwn(curatedSource,row.id)));
  }
});

test('warm-up progresses from light movement and cooldown slows down before stretch holds', () => {
  const standing = {...defaultOptions,poses:['stand'],minutes:20};
  const plan = generate(standing,defaultSettings,()=>.42);
  const warm = plan.filter(row=>exercises[row.id].type==='warm');
  const cool = plan.filter(row=>exercises[row.id].type==='cool');
  assert.equal(warm[0].id,'march');
  assert.ok(warm.length>=3);
  assert.ok(estimate(warm)>=300);
  assert.equal(cool[0].id,'slow-march');
  assert.ok(cool.slice(1).every(row=>exercises[row.id].held && row.seconds===40));
  assert.ok(estimate(cool)>=300);
  const backup = rows => ({version:1,settings:defaultSettings,history:[],
    saved:[{id:'demo',name:'テスト',rows,options:standing}]});
  assert.deepEqual(validate(backup(plan)).saved[0].rows,plan);
  const old = [{id:'march',seconds:120,rest:0},{id:'side-bend',seconds:30,rest:25},
    {id:'slow-march',seconds:120,rest:10}];
  assert.deepEqual(validate(backup(old)).saved[0].rows,old);
  assert.throws(()=>validate(backup([old[0],old[2],old[1],old[2]])));
});

test('20-minute plans reserve cooldown time when the final exercise has only one matching recovery movement', () => {
  const seatedRecovery = ['cool-sit-ankles','cool-sit-ham','sit-breathe'];
  const settings = {...defaultSettings,excluded:Object.keys(curatedSource).filter(id=>
    exercises[id].pose!=='all4' && !seatedRecovery.includes(id))};
  const options = {types:['strength'],minutes:20,poses:['all4','sit']};
  const plan = generate(options,settings,()=>0);
  assert.ok(plan);
  const cool = plan.filter(row=>exercises[row.id].type==='cool');
  assert.equal(cool[0].id,'rock-cool');
  assert.equal(cool.at(-1).id,'sit-breathe');
  assert.ok(estimate(cool)>=120);
  assert.ok(estimate(plan)<=1200);
  assert.ok(plan.every(row=>allowed(exercises[row.id],options,settings)));
});

test('each menu length reserves a cooldown budget when enough recovery movements are available', () => {
  for (const [minutes,minimum] of [[10,60],[15,90],[20,120],[30,180],[40,240]]) {
    const options = {types:['strength','stretch'],minutes,poses:Object.keys(poses),noJump:true};
    const plan = generate(options,defaultSettings,()=>.42);
    const cool = plan.filter(row=>exercises[row.id].type==='cool');
    assert.ok(estimate(cool)>=minimum,`${minutes} minutes`);
    assert.equal(new Set(cool.map(row=>row.id)).size,cool.length);
    assert.ok(estimate(plan)<=minutes*60);
  }
});

test('a hands-and-knees-only menu can follow slow movement with a gentle stretch', () => {
  const options = {types:['strength'],minutes:20,poses:['all4'],noJump:true};
  const plan = generate(options,defaultSettings,()=>.42);
  const cool = plan.filter(row=>exercises[row.id].type==='cool');
  assert.deepEqual(cool.map(row=>row.id),['rock-cool','cool-child']);
  assert.ok(cool.every(row=>allowed(exercises[row.id],options,defaultSettings)));
  assert.ok(estimate(plan)<=1200);
});

test('seated and supine preparations and recovery stay on the selected posture', () => {
  for (const pose of ['sit','back']) {
    const plan = generate({...defaultOptions,poses:[pose]},defaultSettings,()=>.42);
    assert.ok(plan);
    assert.ok(plan.every(row=>exercises[row.id].pose===pose));
    assert.ok(plan.filter(row=>exercises[row.id].type==='warm').length>=2);
    const cool = plan.filter(row=>exercises[row.id].type==='cool');
    assert.ok(exercises[cool.at(-1).id].id.endsWith('-breathe'));
    assert.ok(cool[0].id==='cool-slide' || cool[0].id==='cool-sit-ankles');
  }
});

test('limited plans report duration and only offer changes backed by an eligible menu', () => {
  const options = {purpose:'mixed',minutes:20,poses:['sit']};
  const settings = {...defaultSettings,blocked:['shoulder']};
  const rows = generate(options,settings,()=>0);
  const result = explainPlan(options,settings,rows);
  assert.equal(result.time,estimate(rows));
  assert.equal(result.gap,1200-estimate(rows));
  assert.equal(result.reason,'sequence');
  assert.ok(result.suggestions.some(item=>item.kind==='pose'));
  for (const item of result.suggestions) {
    assert.equal(item.time,estimate(item.rows));
    assert.ok(item.rows.every(row=>allowed(exercises[row.id],item.options,settings)));
    assert.deepEqual(item.rows,arrangePhasePostures(item.rows));
  }
  const noPose = explainPlan({...options,poses:[]},settings,null);
  assert.equal(noPose.reason,'poses');
  assert.ok(noPose.suggestions.every(item=>item.kind==='pose'));
  const noMain = explainPlan({...options,purpose:'strength',poses:['all4']},
    {...settings,excluded:catalog.filter(item=>item.pose==='all4' && item.type==='strength').map(item=>item.id)},null);
  assert.equal(noMain.reason,'main');
  const fit = {...options,poses:['stand']};
  const complete = generate(fit,defaultSettings,()=>0);
  assert.equal(explainPlan({...fit,minutes:estimate(complete)/60},defaultSettings,complete),null);
});

test('expanded catalog provides beginner options without equipment or shoulder load', () => {
  const settings = {...defaultSettings,gear:[],blocked:['shoulder']};
  const standing = {purpose:'mixed',minutes:15,poses:['stand']};
  const candidate = generate(standing,settings,()=>.42);
  assert.ok(candidate);
  assert.ok(allowed(exercises['mountain-basic'],standing,settings));
  assert.ok(allowed(exercises['elbow-range'],standing,settings));
  assert.ok(!allowed(exercises.mountain,standing,settings));
  const side = {...standing,poses:['side'],purpose:'strength'};
  const sidePlan = generate(side,settings,()=>.42);
  assert.ok(sidePlan, 'side-lying should work as the only enabled posture');
  assert.ok(sidePlan.every(row=>exercises[row.id].pose==='side'));
  assert.ok(sidePlan.some(row=>row.id==='side-clam' || row.id==='side-leg-raise'));
  assert.ok(!allowed(exercises['side-band-clam'],side,settings));
  assert.ok(!allowed(exercises['quad-arm'],{...standing,poses:['all4']},{...defaultSettings,level:1,blocked:['forearm']}));
});

test('step-up plants heel and toe on the platform while the knee and body move', () => {
  const poses=frames(exercises['step-up']);
  const labels=stepStages.map(stage=>stage.button).filter(Boolean);
  assert.deepEqual(labels,['台の前','片足を置く','両足が台上','片足を下ろす']);
  const [start,,placed,lifting,both,,lowered]=poses;
  assert.deepEqual([start.lf[1],start.rf[1]],[stepLayout.floor-3,stepLayout.floor-3]);
  for(const pose of [placed,lifting,both,lowered]) {
    assert.deepEqual(pose.lf,placed.lf);
    assert.deepEqual(pose.lt,placed.lt);
    assert.equal(pose.lf[1],stepLayout.top-3);
  }
  assert.ok(both.hip[1]<placed.hip[1]);
  assert.ok(lowered.hip[1]>both.hip[1]);
  assert.equal(both.rf[1],stepLayout.top-3);
  assert.equal(lowered.rf[1],stepLayout.floor-3);
  for(const [i,first] of poses.entries()) {
    const next=poses[(i+1)%poses.length];
    for (const tip of ['lf','lt','rf','rt']) {
      for(let progress=0;progress<=100;progress++) {
        const [x,y]=first[tip].map((p,axis)=>p+(next[tip][axis]-p)*progress/100);
        if(x>=stepLayout.left-2 && x<=stepLayout.right+2) assert.ok(y<=stepLayout.top-3);
      }
    }
  }
});

test('front-facing knees track the feet, and planted toes stay fixed in calf raises', () => {
  for(const pose of frames(exercises.squat)) {
    for(const side of ['l','r']) {
      const [heelX,heelY]=pose[side+'f'];
      const [toeX,toeY]=pose[side+'t'];
      const [kneeX]=pose[side+'k'];
      assert.ok(kneeX>=Math.min(heelX,toeX)-1 && kneeX<=Math.max(heelX,toeX)+1);
      assert.equal(heelY,toeY);
    }
  }
  const [down,up]=frames(exercises.calf);
  assert.deepEqual(down.lt,up.lt);
  assert.deepEqual(down.rt,up.rt);
  assert.ok(up.lf[1]<down.lf[1]);
  for(const exercise of catalog) {
    assert.ok(frames(exercise).every(pose=>['lf','lt','rf','rt'].every(key=>pose[key].every(Number.isFinite))));
  }
});

test('alternating foot demonstrations start and return with both feet on the floor', () => {
  for (const id of ['march','slow-march']) {
    const [start,first,center,second,end]=frames(exercises[id]);
    assert.deepEqual(center,start);
    assert.deepEqual(end,start);
    assert.notDeepEqual(first,start);
    assert.notDeepEqual(second,start);
    assert.notDeepEqual(first,second);
    assert.equal(start.lf[1],start.rf[1]);
  }
});

test('guide waits for equipment or posture changes and advances automatically otherwise', async () => {
  globalThis.matchMedia=()=>({matches:false});
  globalThis.requestAnimationFrame=()=>{};
  globalThis.document={hidden:false};
  globalThis.window={};
  const {Guide}=await import('../guide.js?v=18');
  const settings={...defaultSettings,voice:false,known:['march','warm-heel','wall-push','sit-hips']};
  const rows=[
    {id:'march',seconds:5,rest:0},{id:'warm-heel',seconds:5,rest:2},
    {id:'wall-push',reps:4,rest:2},{id:'wall-push',reps:4,rest:2},{id:'sit-hips',seconds:10,rest:2}
  ];
  const guide=new Guide({name:'テスト',rows},settings,{save(){},render(){},finish(){}});
  const endRest=()=>{guide.offset=guide.limit+1;guide.tick();};
  try {
    guide.begin();
    guide.complete();
    assert.equal(guide.phase,'rest');
    assert.equal(guide.needsPreparation,false);
    endRest();
    assert.equal(guide.phase,'work');
    guide.complete();
    assert.equal(guide.needsPreparation,true);
    endRest();
    assert.equal(guide.phase,'waiting');
    guide.confirmPreparation();
    assert.equal(guide.phase,'work');
    guide.complete();
    assert.equal(guide.row.id,'wall-push');
    assert.equal(guide.setLabel,'2セット目');
    assert.equal(guide.needsPreparation,false);
    endRest();
    assert.equal(guide.phase,'work');
    guide.complete();
    assert.equal(guide.needsPreparation,true);
    guide.confirmPreparation();
    assert.equal(guide.phase,'rest');
    endRest();
    assert.equal(guide.phase,'work');
  } finally {
    clearInterval(guide.interval);
    for(const key of ['matchMedia','requestAnimationFrame','document','window']) delete globalThis[key];
  }
});

test('timed and repetition exercises give the other side a full three-second transition', async () => {
  globalThis.matchMedia=()=>({matches:false});
  globalThis.requestAnimationFrame=()=>{};
  globalThis.document={hidden:false};
  globalThis.window={};
  const {Guide}=await import('../guide.js?v=18');
  const timed = {id:'side-bend',seconds:10,rest:0};
  const counted = {id:'step-up',reps:4,rest:0};
  const settings = {...defaultSettings,voice:false,known:[timed.id,counted.id]};
  const at = (guide,elapsed) => {
    guide.started=null;
    guide.offset=elapsed;
    guide.tick();
  };
  try {
    for (const [row,perSide] of [[timed,5],[counted,8]]) {
      let result;
      const guide = new Guide({name:'テスト',rows:[row]},settings,{save(){},render(){},finish(entry){result=entry;}});
      try {
        guide.warmed=true;
        guide.begin();
        at(guide,perSide-0.1);
        assert.equal(guide.phase,'work');
        at(guide,perSide);
        assert.equal(guide.phase,'switch');
        assert.equal(guide.limit,3);
        at(guide,2.9);
        guide.pause();
        guide.tick();
        assert.equal(guide.phase,'switch');
        guide.resume();
        at(guide,3);
        assert.equal(guide.phase,'work');
        assert.equal(guide.firstSide,false);
        at(guide,perSide);
        if (row.reps) guide.complete();
        assert.equal(result.active,perSide*2);
        assert.deepEqual(result.results,[{row,status:'done',rating:''}]);
      } finally {
        clearInterval(guide.interval);
      }
    }
    assert.equal(estimate([timed,counted]),32);

    const rows=[{id:'march',seconds:200,rest:0},{...timed,seconds:100},{id:'slow-march',seconds:300,rest:0}];
    const saved=[{id:'old',name:'旧メニュー',options:{purpose:'stretch',minutes:10,poses:['stand']},rows}];
    assert.equal(estimate(rows),603);
    assert.deepEqual(validate({version:1,settings:defaultSettings,saved,history:[]}).saved,saved);
  } finally {
    for (const key of ['matchMedia','requestAnimationFrame','document','window']) delete globalThis[key];
  }
});

test('heel digs alternate with only the forward heel touching and its toes elevated', () => {
  const sequence=frames(exercises['warm-heel']);
  assert.deepEqual(heelDigStages.map(pose=>pose.button).filter(Boolean),['両足を床に','片足のかかと','反対のかかと']);
  const [start,leftLift,leftContact,leftReturn,center,rightLift,rightContact,rightReturn,end]=sequence;
  assert.deepEqual(start,center);
  assert.deepEqual(start,end);
  for (const [side,resting,lift,contact,returning] of [
    ['l','r',leftLift,leftContact,leftReturn],['r','l',rightLift,rightContact,rightReturn]
  ]) {
    assert.equal(contact[side+'f'][1],heelDigFloor-3);
    assert.ok(contact[side+'t'][1]<=heelDigFloor-15);
    assert.ok(contact[side+'f'][0]>start[side+'t'][0]);
    assert.deepEqual(contact[resting+'f'],start[resting+'f']);
    assert.deepEqual(contact[resting+'t'],start[resting+'t']);
    assert.ok(lift[side+'f'][1]<heelDigFloor-15);
    assert.deepEqual(lift[side+'f'],returning[side+'f']);
  }
});

test('knee rolls return through the middle and move both knees together with the shoulders still', () => {
  const poses = frames(exercises['knee-roll']);
  const [center,left,middle,right,end] = poses;
  assert.deepEqual(kneeRollStages.flatMap(stage=>stage.button ? [stage.button] : []),
    ['膝を立てる','図の左へ','図の右へ']);
  assert.deepEqual(middle,center);
  assert.deepEqual(end,center);
  for (const frame of poses) {
    for (const joint of ['head','neck','ls','rs','lf','rf']) assert.deepEqual(frame[joint],center[joint]);
    assert.equal(frame.rk[0]-frame.lk[0],16);
  }
  for (const knee of ['lk','rk']) {
    assert.ok(left[knee][0]<center[knee][0]);
    assert.ok(right[knee][0]>center[knee][0]);
    assert.equal(left[knee][0]+right[knee][0],2*center[knee][0]);
  }
});

test('the foot guides distinguish sole, heel and toe contact on the floor and the step', async (t) => {
  globalThis.matchMedia=()=>({matches:false});
  globalThis.requestAnimationFrame=()=>{};
  t.after(() => {
    for (const key of ['matchMedia','requestAnimationFrame']) delete globalThis[key];
  });
  const {footContacts}=await import('../media.js?v=27');
  const contacts=(pose)=>footContacts(pose,diagramFloor).map(({kind})=>kind);
  for (const [id,expected] of [
    ['toe-raise',['heel','heel']], ['calf',['toe','toe']], ['sit-ankles',['heel','heel']],
    ['heel-slide',['sole','heel']], ['bridge',['sole','sole']], ['band-open',['sole','sole']],
    ['calf-stretch',['sole','sole']], ['free-calf',['sole','sole']], ['warrior-one',['sole','sole']],
    ['wall-slide',['sole','sole']], ['straight-raise',['sole']], ['sit-ham',['heel','sole']],
    ['sit-march',['sole']], ['back-ham',['sole']], ['fallout',['sole','heel']]
  ]) {
    const exercise=exercises[id];
    assert.deepEqual(contacts(frames(exercise).at(-1)),expected,id);
    for (const [index] of footGuides[exercise.motion].buttons ?? []) assert.ok(frames(exercise)[index],id);
  }
  const [start,,placed,,both]=frames(exercises['step-up']);
  for (const [pose,surfaces] of [[start,[202,202]],[placed,[179,202]],[both,[179,179]]]) {
    const contact=footContacts(pose,stepLayout.floor,stepLayout);
    assert.deepEqual(contact.map(({y})=>y),surfaces);
    assert.ok(contact.every(({kind})=>kind==='sole'));
  }
  const [neutral,liftRight,right,,center,liftLeft,left,,end]=frames(exercises.toe);
  assert.deepEqual(center,neutral);
  assert.deepEqual(end,neutral);
  assert.deepEqual(contacts(liftRight),['sole']);
  assert.deepEqual(contacts(liftLeft),['sole']);
  assert.deepEqual(contacts(right),['sole','toe']);
  assert.deepEqual(contacts(left),['toe','sole']);
  const [bent,extended]=frames(exercises['heel-slide']);
  assert.equal(bent.rf[1],extended.rf[1]);
  assert.ok(extended.rf[0]>bent.rf[0]);
  assert.deepEqual(bent.lf,extended.lf);
});

test('concrete goals steer region balance, training mix, and dose pacing', () => {
  const allPoses = Object.keys(poses);
  const seeded = (seed = 1) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const settings = {...defaultSettings, level:1, gear:['wall','step','band','chair']};

  const balance = generate({goal:'balance', minutes:20, poses:allPoses, noJump:true}, settings, seeded(7));
  const balanceInfo = summarizePlan(balance, {goal:'balance', minutes:20, poses:allPoses, noJump:true}, settings);
  assert.ok(balanceInfo.types.strength >= 4 && balanceInfo.types.stretch >= 2);
  assert.ok(balanceInfo.regions.upper > 0 && balanceInfo.regions.core > 0 && balanceInfo.regions.lower > 0);

  const upper = generate({goal:'upper', minutes:15, poses:allPoses, noJump:true}, settings, seeded(11));
  const upperInfo = summarizePlan(upper, {goal:'upper', minutes:15, poses:allPoses, noJump:true}, settings);
  assert.ok(upperInfo.regionPercents.upper + upperInfo.regionPercents.core >= 80);

  const lower = generate({goal:'lower', minutes:15, poses:allPoses, noJump:true}, settings, seeded(13));
  const lowerInfo = summarizePlan(lower, {goal:'lower', minutes:15, poses:allPoses, noJump:true}, settings);
  assert.ok(lowerInfo.regionPercents.lower >= 75);

  const burn = generate({goal:'burn', minutes:15, poses:allPoses, noJump:true}, settings, seeded(17));
  const burnInfo = summarizePlan(burn, {goal:'burn', minutes:15, poses:allPoses, noJump:true}, settings);
  assert.ok(burnInfo.types.cardio >= 3 && burnInfo.types.strength >= 2);
  assert.ok(dose(exercises.squat, settings, {goal:'burn'}).rest < dose(exercises.squat, settings, {goal:'balance'}).rest);

  const recovery = generate({goal:'recovery', minutes:15, poses:allPoses, noJump:true}, settings, seeded(19));
  const recoveryInfo = summarizePlan(recovery, {goal:'recovery', minutes:15, poses:allPoses, noJump:true}, settings);
  assert.equal(recoveryInfo.types.strength, 0);
  assert.equal(recoveryInfo.types.cardio, 0);
  assert.ok(recoveryInfo.types.stretch >= 5);
  assert.ok(dose(exercises['side-bend'], settings, {goal:'recovery'}).seconds > dose(exercises['side-bend'], settings, {goal:'balance'}).seconds);
});

test('load level shapes exercise difficulty distribution and rest pacing', () => {
  const allPoses = Object.keys(poses);
  const seeded = (seed = 3) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const avgLevel = rows => {
    const main = rows.filter(row => ['strength','stretch','cardio'].includes(exercises[row.id].type));
    return main.reduce((sum, row) => sum + exercises[row.id].level, 0) / main.length;
  };

  const opts = {goal:'balance', minutes:20, poses:allPoses, noJump:true};
  const l0 = generate(opts, {...defaultSettings, level:0}, seeded(5));
  const l1 = generate(opts, {...defaultSettings, level:1}, seeded(5));
  const l2 = generate(opts, {...defaultSettings, level:2}, seeded(5));

  assert.equal(avgLevel(l0), 0);
  assert.ok(avgLevel(l1) >= 0.6);
  assert.ok(avgLevel(l2) > avgLevel(l1));
  assert.ok(dose(exercises.squat, {...defaultSettings, level:2}).rest < dose(exercises.squat, {...defaultSettings, level:0}).rest);
});

test('selected equipment is actively incorporated and unused gear reasons are explained', () => {
  const allPoses = Object.keys(poses);
  const seeded = (seed = 21) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

  const allGearOpts = {goal:'balance', minutes:20, poses:allPoses, noJump:true};
  const allGearSettings = {...defaultSettings, level:1, gear:['wall','step','band','chair']};
  const allGearPlan = generate(allGearOpts, allGearSettings, seeded(23));
  const allGearInfo = summarizePlan(allGearPlan, allGearOpts, allGearSettings);
  assert.deepEqual(new Set(allGearInfo.usedGear), new Set(['wall','step','band','chair']));
  assert.equal(allGearInfo.unusedGear.length, 0);

  const bodyweightOpts = {goal:'balance', minutes:15, poses:allPoses, noJump:true};
  const bodyweightSettings = {...defaultSettings, level:1, gear:[]};
  const bodyweightPlan = generate(bodyweightOpts, bodyweightSettings, seeded(29));
  assert.ok(bodyweightPlan.every(row => exercises[row.id].gear.length === 0));

  const lowLevelStepOpts = {goal:'lower', minutes:15, poses:allPoses, noJump:true};
  const lowLevelStepSettings = {...defaultSettings, level:0, gear:['step','band']};
  const lowLevelStepPlan = generate(lowLevelStepOpts, lowLevelStepSettings, seeded(31));
  const lowLevelInfo = summarizePlan(lowLevelStepPlan, lowLevelStepOpts, lowLevelStepSettings);
  assert.deepEqual(lowLevelInfo.usedGear, ['band']);
  assert.equal(lowLevelInfo.unusedGear.length, 1);
  assert.equal(lowLevelInfo.unusedGear[0].gear, 'step');
  assert.equal(lowLevelInfo.unusedGear[0].reason, 'level');
  assert.equal(lowLevelInfo.unusedGear[0].minLevel, 1);

  const standOnlyBandOpts = {goal:'lower', minutes:15, poses:['stand'], noJump:true};
  const standOnlyBandSettings = {...defaultSettings, level:1, gear:['band']};
  const standOnlyBandPlan = generate(standOnlyBandOpts, standOnlyBandSettings, seeded(37));
  const standOnlyInfo = summarizePlan(standOnlyBandPlan, standOnlyBandOpts, standOnlyBandSettings);
  assert.equal(standOnlyInfo.unusedGear[0].reason, 'pose');
});

test('left/right split exercises are always scheduled as complete pairs', () => {
  const allPoses = Object.keys(poses);
  let seed = 41;
  const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (const goal of Object.keys(goals)) {
    if (goal === 'custom') continue;
    for (const level of [1, 2]) {
      const options = {goal, minutes:20, poses:allPoses, noJump:false};
      const settings = {...defaultSettings, level, gear:['wall','step','band','chair']};
      const rows = generate(options, settings, rng);
      assert.ok(rows, `${goal}:L${level}`);
      const ids = rows.map(row => row.id);
      for (const id of ids) {
        const partner = sidePartner(id);
        if (partner) {
          assert.ok(ids.includes(partner), `Unpaired ${id} without ${partner} in ${goal}:L${level}`);
        }
      }
    }
  }
});

test('protective joint load filter guards wrists, shoulders, lower back, and landing impact', () => {
  const allPoses = Object.keys(poses);
  const full = {poses:allPoses, noJump:false};
  const base = {...defaultSettings, level:2, gear:['wall','step','band','chair']};

  // Wrist/forearm and shoulder protection excludes planks, side planks, quadruped, and burpees
  for (const blockedZone of ['forearm', 'shoulder']) {
    const restricted = {...base, blocked:[blockedZone]};
    for (const id of [
      'hiit-right-side-plank-hold', 'hiit-low-plank-hip-dips', 'hiit-diagonal-mountain-climbers',
      'hiit-donkey-kicks', 'hiit-4-lunge-jumps-1-burpee', 'rock-stretch', 'hiit-tricep-dips-on-couch'
    ]) {
      assert.ok(protectiveZones(exercises[id]).includes(blockedZone), `${id} should protect ${blockedZone}`);
      assert.ok(!allowed(exercises[id], full, restricted), `${id} must be blocked for ${blockedZone}`);
    }
    // Non-weight-bearing side hip exercise remains allowed
    assert.ok(allowed(exercises['side-clam'], full, restricted));
  }

  // Lower-back protection excludes prone spinal extension, plank, and burpee exercises
  const noCore = {...base, blocked:['core']};
  for (const id of [
    'hiit-cobra-push-ups', 'hiit-cobra-pulses', 'hiit-superman-lift-and-pull-back', 'hiit-swimmers',
    'hiit-standard-push-ups', 'hiit-divebomb-pushups', 'hiit-half-pushup-to-superman-pose',
    'hiit-reverse-plank-hold', 'hiit-burpees'
  ]) {
    assert.ok(!allowed(exercises[id], full, noCore), `${id} must be blocked for core/lower-back`);
  }

  // Compound plank moves respect their secondary required postures
  assert.ok(!allowed(exercises['hiit-half-pushup-to-superman-pose'], {poses:['plank'], noJump:false}, base));
  assert.ok(allowed(exercises['hiit-half-pushup-to-superman-pose'], {poses:['plank','prone'], noJump:false}, base));
  assert.ok(!allowed(exercises['hiit-push-up-childs-pose'], {poses:['plank'], noJump:false}, base));
  assert.ok(allowed(exercises['hiit-push-up-childs-pose'], {poses:['plank','all4'], noJump:false}, base));

  // Ankle/calf protection excludes all jumping exercises; quad protection excludes standing jumps
  const noCalf = {...base, blocked:['calf']};
  const noQuad = {...base, blocked:['quad']};
  for (const item of catalog.filter(e => Object.hasOwn(curatedSource, e.id) && e.jumps)) {
    assert.ok(!allowed(item, full, noCalf), `Jump ${item.id} must be blocked for calf/ankle`);
    if (['stand','standFloor','standKneel','chair'].includes(item.pose)) {
      assert.ok(!allowed(item, full, noQuad), `Standing jump ${item.id} must be blocked for quad/knee`);
    }
  }
});

test('dose protects high-difficulty recovery rest, scales easy moves, and keeps paired transitions brief', () => {
  const highSettings = {...defaultSettings, level:2};
  // High-difficulty strength preserves >=25s recovery rest outside burn circuits
  const hardStrength = dose(exercises['hiit-diamond-push-ups'], highSettings, {goal:'upper'});
  const burnHard = dose(exercises['hiit-diamond-push-ups'], highSettings, {goal:'burn'});
  assert.ok(hardStrength.rest >= 25);
  assert.ok(burnHard.rest < hardStrength.rest);

  // Easier exercises scale up reps for higher-level users compared with hard exercises
  const easyMoveAtL2 = dose(exercises.squat, highSettings, {goal:'lower'});
  assert.ok(easyMoveAtL2.reps > hardStrength.reps);

  // Paired unilateral exercises keep second-side transition rest brief and never leak into single-row swaps
  const options = {goal:'lower', minutes:20, poses:Object.keys(poses), noJump:true};
  const pairSettings = {...defaultSettings, level:2, gear:['wall','step']};
  let seed = 1;
  const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const rows = generate(options, pairSettings, rng);
  let foundPair = false;
  for (let i = 0; i < rows.length - 1; i++) {
    if (sidePartner(rows[i].id) === rows[i + 1].id) {
      foundPair = true;
      assert.ok(rows[i + 1].rest <= 10);
    }
  }
  assert.ok(foundPair);

  const singleIndex = rows.findIndex(r => ['strength','stretch','cardio'].includes(exercises[r.id].type) && !sidePartner(r.id));
  assert.ok(singleIndex >= 0);
  const swaps = alternatives(rows, singleIndex, options, pairSettings);
  assert.ok(swaps.every(row => !sidePartner(row.id)));
});

test('excluding one side of a left/right pair omits both sides from generated menus', () => {
  const options = {goal:'lower', minutes:20, poses:Object.keys(poses), noJump:true};
  const settings = {...defaultSettings, level:1, gear:[], excluded:['hiit-left-split-squats', 'hiit-forward-lunge-right-leg']};
  for (let seed = 1; seed <= 10; seed++) {
    let s = seed;
    const rng = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    const rows = generate(options, settings, rng);
    assert.ok(rows);
    const ids = rows.map(r => r.id);
    assert.ok(!ids.includes('hiit-right-split-squats'));
    assert.ok(!ids.includes('hiit-left-split-squats'));
    assert.ok(!ids.includes('hiit-forward-lunge-left-leg'));
    assert.ok(!ids.includes('hiit-forward-lunge-right-leg'));
    for (const id of ids) {
      const partner = sidePartner(id);
      if (partner) assert.ok(ids.includes(partner));
    }
  }
});

test('menu-side level and gear options cannot override stricter current user settings', () => {
  const strictSettings = {...defaultSettings, level:0, gear:[]};
  const permissiveMenuOptions = {goal:'lower', minutes:15, poses:['stand'], noJump:true, level:2, gear:['step', 'wall']};

  assert.equal(allowed(exercises['step-up'], permissiveMenuOptions, strictSettings), false);
  assert.equal(allowed(exercises['hiit-air-squats'], permissiveMenuOptions, strictSettings), false);
  assert.equal(allowed(exercises['wall-slide'], permissiveMenuOptions, strictSettings), false);
  assert.equal(allowed(exercises.squat, permissiveMenuOptions, strictSettings), true);

  const generated = generate(permissiveMenuOptions, strictSettings, () => 0.3);
  assert.ok(generated);
  assert.ok(generated.every(row => exercises[row.id].level === 0 && exercises[row.id].gear.length === 0));

  // Narrowing constraints below current settings still works for generation.
  const wideSettings = {...defaultSettings, level:2, gear:['wall', 'step']};
  const narrowedOptions = {goal:'lower', minutes:15, poses:['stand'], noJump:true, level:0, gear:[]};
  const narrowed = generate(narrowedOptions, wideSettings, () => 0.3);
  assert.ok(narrowed);
  assert.ok(narrowed.every(row => exercises[row.id].level === 0 && exercises[row.id].gear.length === 0));
});

test('paired exercises swap cleanly as a unit into either a single move or another pair', () => {
  const options = {goal:'balance', minutes:20, poses:Object.keys(poses), noJump:true};
  const settings = {...defaultSettings, level:1, gear:['wall','step']};
  const rows = [
    {id:'march', seconds:150, rest:0},
    {id:'step-up', reps:12, rest:25},
    {id:'hiit-right-split-squats', reps:6, rest:25},
    {id:'hiit-left-split-squats', reps:6, rest:10},
    {id:'slow-march', seconds:225, rest:10}
  ];

  // Swapping a non-paired move (step-up) never suggests one side of a split pair.
  const stepSwaps = alternatives(rows, 1, options, settings);
  assert.ok(stepSwaps.length > 0);
  assert.ok(stepSwaps.every(row => !sidePartner(row.id)));

  // Swapping a paired move (right split squat) into a single move removes both sides.
  const pairSwaps = alternatives(rows, 2, options, settings);
  const singleSwap = pairSwaps.find(row => row.id === 'hiit-air-squats');
  assert.ok(singleSwap);
  const replacedWithSingle = replaceRow(rows, 2, singleSwap, options, settings);
  const singleIds = replacedWithSingle.map(r => r.id);
  assert.ok(singleIds.includes('hiit-air-squats'));
  assert.ok(!singleIds.includes('hiit-right-split-squats'));
  assert.ok(!singleIds.includes('hiit-left-split-squats'));
  assert.ok(estimate(replacedWithSingle) <= options.minutes * 60);

  // Swapping a paired move into another paired move replaces both sides as a complete pair.
  const pairedSwap = pairSwaps.find(row => sidePartner(row.id));
  assert.ok(pairedSwap);
  const replacedWithPair = replaceRow(rows, 2, pairedSwap, options, settings);
  const pairIds = replacedWithPair.map(r => r.id);
  assert.ok(pairIds.includes(pairedSwap.id));
  assert.ok(pairIds.includes(sidePartner(pairedSwap.id)));
  assert.ok(!pairIds.includes('hiit-right-split-squats'));
  assert.ok(!pairIds.includes('hiit-left-split-squats'));
  assert.ok(estimate(replacedWithPair) <= options.minutes * 60);
});

test('replaceRow preserves adjacent repeated pairs and adds partner when replacing an unpaired row', () => {
  const options = {goal:'custom', types:['strength'], minutes:15, poses:['side','sit'], noJump:true};
  const settings = {...defaultSettings, level:1};
  const rows = [
    {id:'warm-side-clam', seconds:30, rest:0},
    {id:'hiit-right-side-plank-hold', seconds:20, rest:25},
    {id:'hiit-left-side-plank-hold', seconds:20, rest:10},
    {id:'hiit-right-side-plank-hold', seconds:20, rest:25},
    {id:'hiit-left-side-plank-hold', seconds:20, rest:10},
    {id:'cool-side-clam', seconds:30, rest:10}
  ];
  // Replacing the left side of the first set (index 2) must remove indices 1 & 2, leaving indices 3 & 4 intact.
  const replaced = replaceRow(rows, 2, {id:'hiit-floor-tricep-dips', reps:8, rest:25}, options, settings);
  assert.deepEqual(replaced.map(r => r.id), [
    'warm-side-clam',
    'hiit-floor-tricep-dips',
    'hiit-right-side-plank-hold',
    'hiit-left-side-plank-hold',
    'cool-side-clam'
  ]);

  // Replacing an unpaired row with a paired row inserts both sides.
  const withPair = replaceRow(
    [{id:'warm-side-clam', seconds:30, rest:0}, {id:'hiit-floor-tricep-dips', reps:8, rest:25}, {id:'cool-side-clam', seconds:30, rest:10}],
    1, {id:'hiit-right-side-plank-hold', seconds:20, rest:25}, options, settings
  );
  assert.deepEqual(withPair.map(r => r.id), [
    'warm-side-clam', 'hiit-right-side-plank-hold', 'hiit-left-side-plank-hold', 'cool-side-clam'
  ]);
});

test('arrangePhasePostures keeps breathing at the end of mixed-posture cooldowns', () => {
  const rows = [
    {id:'march', seconds:45, rest:0},
    {id:'squat', reps:6, rest:25},
    {id:'cool-calf', seconds:30, rest:10},
    {id:'cool-stand-breath', seconds:30, rest:10},
    {id:'cool-sit-ankles', seconds:30, rest:10}
  ];
  const ordered = arrangePhasePostures(rows);
  assert.deepEqual(ordered.map(r => r.id), ['march', 'squat', 'cool-calf', 'cool-sit-ankles', 'cool-stand-breath']);
});

test('summarizePlan and explainPlan ignore orphaned single-side paired exercises', () => {
  const options = {goal:'custom', types:['strength'], minutes:15, poses:['stand'], noJump:true};
  const onlyPairedIds = catalog.filter(item =>
    Object.hasOwn(curatedSource, item.id) && item.type === 'strength' && item.pose === 'stand'
    && item.id !== 'hiit-single-leg-wall-sit-hold-right'
  ).map(item => item.id);
  const settings = {...defaultSettings, level:2, gear:['wall'], excluded:onlyPairedIds};
  const explanation = explainPlan(options, settings, null);
  assert.equal(explanation.eligibleMain, 0);
  assert.equal(explanation.reason, 'main');

  const summary = summarizePlan([], options, settings);
  const wallNotice = summary.unusedGear.find(item => item.gear === 'wall');
  assert.equal(wallNotice?.reason, 'restricted');
});

test('muscleOverlapCost scores direct load, subgroup, and support fatigue accurately', () => {
  assert.equal(muscleOverlapCost(exercises['wall-push'], exercises['calf']), 0);
  assert.ok(muscleOverlapCost(exercises['hiit-air-squats'], exercises['hiit-predator-squats'])
    > muscleOverlapCost(exercises['hiit-air-squats'], exercises['calf']));
  assert.ok(muscleOverlapCost(exercises['hiit-right-side-plank-hold'], exercises['hiit-side-plank-crunches-right'])
    > muscleOverlapCost(exercises['hiit-right-side-plank-hold'], exercises['hiit-superwoman-arm-raises']));
  assert.ok(muscleOverlapCost(exercises['squat'], exercises['squat'])
    > muscleOverlapCost(exercises['squat'], exercises['hiit-air-squats']));
});

test('generated workouts separate consecutive exercises loading the same muscles', () => {
  const allPoses = Object.keys(poses);
  const settings = {...defaultSettings, level:1, gear:['wall','step','band','chair']};
  for (const goal of ['balance', 'upper', 'burn']) {
    let seed = 7;
    const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const rows = generate({goal, minutes:20, poses:allPoses, noJump:true}, settings, rng);
    const main = rows.filter(row => ['strength','stretch','cardio'].includes(exercises[row.id].type));
    let exactLoadPairs = 0;
    let sameMovePairs = 0;
    for (let i = 1; i < main.length; i++) {
      const prev = exercises[main[i - 1].id];
      const curr = exercises[main[i].id];
      if (sidePartner(prev.id) === curr.id) continue;
      if (prev.id === curr.id) sameMovePairs++;
      const shared = curr.load.filter(z => prev.load.includes(z));
      if (shared.length === curr.load.length && shared.length === prev.load.length && shared.length > 0) {
        exactLoadPairs++;
      }
    }
    assert.equal(sameMovePairs, 0, `${goal} should not repeat the same exercise back-to-back`);
    assert.equal(exactLoadPairs, 0, `${goal} should avoid exact same muscle load back-to-back`);
  }

  // Substitutions prioritize candidates that avoid overlapping with adjacent main exercises.
  const options = {goal:'balance', types:['strength'], minutes:15, poses:['stand'], noJump:true};
  const swapRows = [
    {id:'march', seconds:45, rest:0},
    {id:'wall-slide', reps:6, rest:20},
    {id:'squat', reps:6, rest:20},
    {id:'hip-hinge', reps:6, rest:20},
    {id:'slow-march', seconds:45, rest:10}
  ];
  const swaps = alternatives(swapRows, 2, options, {...defaultSettings, level:1, gear:['wall']});
  const wallPushRank = swaps.findIndex(row => row.id === 'wall-push');
  const airSquatRank = swaps.findIndex(row => row.id === 'hiit-air-squats');
  assert.ok(wallPushRank >= 0 && airSquatRank >= 0);
  assert.ok(wallPushRank < airSquatRank, 'upper-body swap should rank ahead of another quad/hip move between leg exercises');
});
