import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {alternatives, defaultSettings, validate} from '../planner.js?v=29';

test('two-sided preparation and cooldown substitutions survive backup restore', () => {
  const options = {purpose:'strength',minutes:10,poses:['all4','side']};
  const settings = {...defaultSettings,level:1};
  const rows = [{id:'rock-warm',seconds:35,rest:0},
    {id:'bird',reps:4,rest:30},{id:'rock-cool',seconds:35,rest:10}];
  for (const [index,id] of [[0,'warm-side-clam'],[2,'cool-side-clam']]) {
    const swaps = alternatives(rows,index,options,settings);
    assert.ok(swaps.some(row=>row.id===id));
    for (const row of swaps) {
      const saved = [{id:'swapped',name:'差し替え',options,rows:rows.with(index,row)}];
      assert.deepEqual(validate({version:1,settings,saved,history:[]}).saved,saved);
    }
  }
});

test('set labels follow the remaining plan after future excluded sets are removed', async t => {
  globalThis.matchMedia = () => ({matches:false});
  globalThis.requestAnimationFrame = () => {};
  globalThis.window = {};
  t.after(() => {
    for (const key of ['matchMedia','requestAnimationFrame','window']) delete globalThis[key];
  });
  const {Guide} = await import('../guide.js?v=18');
  const guide = new Guide({name:'テスト',rows:[
    {id:'march',seconds:45,rest:0},{id:'calf',reps:4,rest:30},
    {id:'calf',reps:4,rest:30},{id:'squat',reps:4,rest:30}
  ]},{...defaultSettings,voice:false},{save(){},render(){},finish(){}});
  t.after(() => clearInterval(guide.interval));
  guide.index = 1;
  // This is how the UI removes later sets when excluding the current exercise.
  guide.plan.rows = guide.plan.rows.filter((row,index)=>index<=guide.index || row.id!=='calf');
  guide.advance('excluded');
  assert.equal(guide.row.id,'squat');
  assert.equal(guide.setLabel,'');
});

async function workout(t, rows) {
  globalThis.matchMedia = () => ({matches:false});
  globalThis.requestAnimationFrame = () => {};
  globalThis.document = {hidden:false};
  globalThis.window = {};
  t.after(() => {
    for (const key of ['matchMedia','requestAnimationFrame','document','window']) delete globalThis[key];
  });
  const {Guide} = await import('../guide.js?v=18');
  const finished = [];
  const guide = new Guide({name:'テスト',rows},
    {...defaultSettings,voice:false,known:rows.map(row=>row.id)},
    {save(){},render(){},finish:entry=>finished.push(entry)});
  t.after(() => clearInterval(guide.interval));
  return {guide,finished};
}

test('pausing and hiding the page exclude paused time from workout history', async t => {
  let now = 0;
  t.mock.method(performance,'now',()=>now);
  const row = {id:'march',seconds:10,rest:0};
  const {guide,finished} = await workout(t,[row]);
  guide.begin();
  now = 2000;
  guide.pause();
  now = 12000;
  guide.tick();
  assert.equal(guide.elapsed,2);
  guide.resume();
  now = 13000;
  document.hidden = true;
  guide.tick();
  assert.equal(guide.paused,true);
  guide.resume();
  assert.equal(guide.paused,true);
  now = 23000;
  document.hidden = false;
  guide.resume();
  now = 24000;
  guide.finish();
  assert.equal(finished.length,1);
  assert.equal(finished[0].active,4);
  assert.deepEqual(finished[0].results,[{row,status:'stopped',rating:''}]);
});

test('pain during a side transition records effort once when ending the session', async t => {
  let now = 0;
  t.mock.method(performance,'now',()=>now);
  const row = {id:'side-bend',seconds:10,rest:0};
  const {guide,finished} = await workout(t,[row]);
  guide.warmed = true;
  guide.begin();
  now = 5000;
  guide.tick();
  assert.equal(guide.phase,'switch');
  now = 6000;
  guide.pain();
  guide.pain();
  guide.finish();
  assert.equal(finished[0].active,5);
  assert.deepEqual(finished[0].results,[{row,status:'pain',rating:''}]);
});

test('skipping a warm-up requires confirmation before the main exercise starts', async t => {
  const {guide} = await workout(t,[{id:'march',seconds:45,rest:0},
    {id:'calf',reps:4,rest:30}]);
  guide.advance('skipped');
  guide.started = null;
  guide.offset = 30;
  guide.tick();
  assert.equal(guide.phase,'waiting');
  guide.begin();
  assert.equal(guide.phase,'waiting');
  guide.warmed = true;
  guide.begin();
  assert.equal(guide.phase,'work');
});

test('skipping rest starts the pending exercise without recording another skip', async t => {
  const rows = [{id:'march',seconds:45,rest:0},{id:'squat',reps:4,rest:30}];
  const {guide} = await workout(t,rows);
  guide.begin();
  guide.advance('skipped');
  assert.equal(guide.phase,'rest');
  guide.warmed = true;
  guide.skipRest();
  assert.equal(guide.phase,'work');
  assert.equal(guide.index,1);
  assert.deepEqual(guide.results,[{row:rows[0],status:'skipped',rating:''}]);
});

test('all production ES modules import each local module with one consistent specifier', () => {
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
  const files = fs.readdirSync(root).filter(file => file.endsWith('.js'));
  const seen = new Map();
  for (const file of files) {
    const src = fs.readFileSync(path.join(root, file), 'utf8');
    for (const match of src.matchAll(/^import\s+[\s\S]*?from\s+['"](\.\/[^'"]+)['"]/gm)) {
      const specifier = match[1];
      const base = specifier.split('?')[0];
      if (!seen.has(base)) seen.set(base, new Set());
      seen.get(base).add(specifier);
    }
  }
  for (const [base, specifiers] of seen) {
    assert.equal(specifiers.size, 1, `${base} imported with inconsistent specifiers: ${[...specifiers].join(', ')}`);
  }
});

test('Guide shares Web Audio state with unlockSound and clamps active duration to 86400s', async t => {
  let startedOscillators = 0;
  let stoppedOscillators = 0;
  class FakeAudioContext {
    currentTime = 0;
    destination = {};
    resume() { return Promise.resolve(); }
    createOscillator() {
      return {
        type: '',
        frequency: {value: 0},
        connect(dest) { return dest; },
        start() { startedOscillators++; },
        stop() { stoppedOscillators++; }
      };
    }
    createGain() {
      return {
        gain: {setValueAtTime() {}, exponentialRampToValueAtTime() {}},
        connect(dest) { return dest; }
      };
    }
  }
  globalThis.matchMedia = () => ({matches:false});
  globalThis.requestAnimationFrame = () => {};
  globalThis.document = {hidden:false};
  globalThis.window = {AudioContext: FakeAudioContext};
  t.after(() => {
    for (const key of ['matchMedia','requestAnimationFrame','document','window']) delete globalThis[key];
  });
  const {unlockSound, silence} = await import('../media.js?v=28');
  const {Guide} = await import('../guide.js?v=33');
  unlockSound();
  const finished = [];
  const row = {id:'squat',reps:4,rest:0};
  const guide = new Guide({name:'テスト',rows:[row]},
    {...defaultSettings,voice:true,volume:75,known:[row.id]},
    {save(){},render(){},finish:entry=>finished.push(entry)});
  t.after(() => clearInterval(guide.interval));
  assert.ok(startedOscillators >= 1, 'Guide preview triggers Web Audio cue on shared media.js instance');
  silence();
  assert.ok(stoppedOscillators >= 1, 'silence() stops oscillators started by Guide');
  guide.warmed = true;
  guide.begin();
  guide.started = null;
  guide.offset = 90000;
  guide.finish();
  assert.equal(finished[0].active, 86400);
});

test('Guide extends rest safely, reports concrete preparation details, and supports one-tap preview start', async t => {
  globalThis.matchMedia = () => ({matches:false});
  globalThis.requestAnimationFrame = () => {};
  globalThis.document = {hidden:false};
  globalThis.window = {};
  t.after(() => {
    for (const key of ['matchMedia','requestAnimationFrame','document','window']) delete globalThis[key];
  });
  const {Guide} = await import('../guide.js?v=33');
  let saved = 0;
  const settings = {...defaultSettings, voice:false, known:[]};
  const rows = [
    {id:'march', seconds:30, rest:0},
    {id:'band-open', reps:4, rest:20}
  ];
  const guide = new Guide({name:'テスト', rows}, settings, {save(){saved++;}, render(){}, finish(){}});
  t.after(() => clearInterval(guide.interval));

  assert.equal(guide.phase, 'preview');
  assert.equal(guide.known, false);
  guide.acknowledgeAndBegin();
  assert.equal(saved, 1);
  assert.equal(guide.known, true);
  assert.equal(guide.phase, 'work');

  guide.complete();
  assert.equal(guide.phase, 'rest');
  assert.equal(guide.needsPreparation, true);
  assert.ok(guide.preparationDetails.some(line => line.includes('仰向け')));
  assert.ok(guide.preparationDetails.some(line => line.includes('輪状バンド')));

  assert.equal(guide.limit, 20);
  assert.equal(guide.extendRest(15), true);
  assert.equal(guide.limit, 35);
  assert.equal(rows[1].rest, 20);
  assert.equal(guide.extendRest(200), true);
  assert.equal(guide.limit, 180);
  assert.equal(guide.extendRest(15), false);
});

test('Guide announces timed halfway and 3-2-1 finish cues and final rep before side switch', async t => {
  globalThis.matchMedia = () => ({matches:false});
  globalThis.requestAnimationFrame = () => {};
  globalThis.document = {hidden:false};
  globalThis.window = {};
  t.after(() => {
    for (const key of ['matchMedia','requestAnimationFrame','document','window']) delete globalThis[key];
  });
  const {Guide} = await import('../guide.js?v=33');
  const spoken = [];
  const rows = [
    {id:'hiit-high-plank-hold', seconds:20, rest:0},
    {id:'step-up', reps:4, rest:10}
  ];
  const guide = new Guide({name:'テスト', rows},
    {...defaultSettings, voice:false, known:rows.map(r => r.id)},
    {save(){}, render(){}, finish(){}});
  t.after(() => clearInterval(guide.interval));
  guide.speak = msg => spoken.push(msg);
  guide.warmed = true;
  guide.begin();

  const at = elapsed => { guide.started = null; guide.offset = elapsed; guide.tick(); };
  at(10);
  assert.ok(spoken.some(msg => msg.includes('あと半分')));
  at(17);
  at(18);
  at(19);
  assert.deepEqual(spoken.slice(-3), ['3', '2', '1']);
  at(20);
  assert.equal(guide.phase, 'rest');

  guide.prepared = true;
  guide.skipRest();
  spoken.length = 0;
  at(8);
  assert.equal(guide.phase, 'switch');
  assert.equal(spoken.at(-1), '2。反対側へ。');
});

test('continueAfterPain drops remaining sets and side pairs, and cooldownOnly jumps to cooldown', async t => {
  globalThis.matchMedia = () => ({matches:false});
  globalThis.requestAnimationFrame = () => {};
  globalThis.document = {hidden:false};
  globalThis.window = {};
  t.after(() => {
    for (const key of ['matchMedia','requestAnimationFrame','document','window']) delete globalThis[key];
  });
  const {Guide} = await import('../guide.js?v=33');
  const rows = [
    {id:'hiit-right-side-plank-hold', seconds:20, rest:0},
    {id:'hiit-left-side-plank-hold', seconds:20, rest:10},
    {id:'squat', reps:4, rest:20},
    {id:'hiit-right-side-plank-hold', seconds:20, rest:20},
    {id:'slow-march', seconds:45, rest:10}
  ];
  const guide = new Guide({name:'テスト', rows:structuredClone(rows)},
    {...defaultSettings, voice:false, known:rows.map(r => r.id)},
    {save(){}, render(){}, finish(){}});
  t.after(() => clearInterval(guide.interval));
  guide.warmed = true;
  guide.begin();
  guide.pain();
  assert.deepEqual(guide.remainingAfterPain().map(r => r.id), ['squat', 'slow-march']);
  assert.deepEqual(guide.remainingAfterPain({cooldownOnly:true}).map(r => r.id), ['slow-march']);

  const outcome = guide.continueAfterPain();
  assert.equal(outcome.removedCount, 2);
  assert.equal(guide.row.id, 'squat');
  assert.deepEqual(guide.plan.rows.slice(guide.index).map(r => r.id), ['squat', 'slow-march']);

  const guideCool = new Guide({name:'テスト2', rows:structuredClone(rows)},
    {...defaultSettings, voice:false, known:rows.map(r => r.id)},
    {save(){}, render(){}, finish(){}});
  t.after(() => clearInterval(guideCool.interval));
  guideCool.warmed = true;
  guideCool.begin();
  guideCool.pain();
  guideCool.continueAfterPain({cooldownOnly:true});
  assert.equal(guideCool.row.id, 'slow-march');
});
