import assert from 'node:assert/strict';
import test from 'node:test';
import {diagramFloor, exercises} from '../catalog.js?v=16';
import {hiitExercises} from '../hiit-library.js?v=2';

test('heel tap jumps show both hands reaching the heels in flight and both feet landing', () => {
  const exercise = hiitExercises.find(item=>item.id==='hiit-heel-tap-jumps');
  assert.ok(exercise.diagram);
  const {stages} = exercise.diagram;
  const pose = label=>stages.find(stage=>stage.button===label).points;
  const start = pose('構え');
  const takeoff = pose('踏み切り');
  const tap = pose('空中でタッチ');
  const landing = pose('両足で着地');
  for (const side of ['l','r']) {
    const heel = side+'f', toe = side+'t', knee = side+'k', hand = side+'h';
    assert.equal(start[heel][1],diagramFloor-3);
    assert.equal(takeoff[toe][1],diagramFloor-3);
    assert.ok(takeoff[heel][1]<takeoff[toe][1]);
    assert.ok(tap[heel][0]<tap[knee][0] && tap[heel][1]<tap[knee][1]);
    assert.deepEqual(tap[hand],tap[heel]);
    assert.ok(tap[toe][1]<diagramFloor-20);
    assert.equal(landing[heel][1],diagramFloor-3);
    assert.equal(landing[toe][1],diagramFloor-3);
    for (let index=1;index<stages.length;index++) {
      const a = stages[index-1].points, b = stages[index].points;
      const midShin = [0,1].map(axis=>(a[knee][axis]+b[knee][axis]-a[heel][axis]-b[heel][axis])/2);
      assert.ok(Math.hypot(...midShin)>30,'the shin keeps its shape while the knee bends');
    }
  }
  assert.ok(tap.hip[1]<takeoff.hip[1] && landing.hip[1]>start.hip[1]);
  assert.deepEqual(stages.at(-1).points,start);
});

test('heel digs animate when a scheduled frame predates opening or replaying the diagram', async (t) => {
  const callbacks = [];
  const marks = [];
  const ctx = new Proxy({
    clearRect() { marks.length = 0; },
    arc(x,y,radius) { marks.push([x,y,radius]); }
  }, {
    get(target,key) { return target[key] ?? (() => {}); }
  });
  const canvas = {width:600,height:460,getContext:()=>ctx};
  globalThis.matchMedia = () => ({matches:false});
  globalThis.requestAnimationFrame = callback => callbacks.push(callback);
  globalThis.document = {querySelectorAll:()=>[canvas]};
  t.after(() => {
    for (const key of ['matchMedia','requestAnimationFrame','document']) delete globalThis[key];
  });
  const {attachDiagram,setDiagramFrame} = await import('../media.js?v=19');
  const frame = time => {
    assert.equal(callbacks.length,1);
    callbacks.shift()(time);
  };

  const beforeOpen = performance.now()-1;
  attachDiagram(canvas,exercises['warm-heel']);
  const standing = [...marks];
  frame(beforeOpen);
  assert.deepEqual(marks,standing);
  frame(beforeOpen+1700);
  assert.notDeepEqual(marks,standing);

  setDiagramFrame(canvas,'pose-2');
  const heelDown = [...marks];
  frame(beforeOpen+2200);
  assert.deepEqual(marks,heelDown);
  const beforeReplay = performance.now()-1;
  setDiagramFrame(canvas,'play');
  frame(beforeReplay);
  assert.deepEqual(marks,standing);
  frame(beforeReplay+1700);
  assert.notDeepEqual(marks,standing);

  await t.test('knee rolls stay centered for three seconds before the other side', () => {
    attachDiagram(canvas,exercises['knee-roll']);
    const center=[...marks];
    frame(10000);
    frame(11500);
    const left=[...marks];
    assert.notDeepEqual(left,center);
    for(const time of [13000,14000,15999]) {
      frame(time);
      assert.deepEqual(marks,center);
    }
    frame(17500);
    assert.notDeepEqual(marks,center);
    assert.notDeepEqual(marks,left);
  });

  await t.test('multi-frame held exercises settle in the hold pose instead of looping', () => {
    attachDiagram(canvas,exercises['hiit-high-plank-hold']);
    const start=[...marks];
    frame(20000);
    frame(20900);
    const moving=[...marks];
    assert.notDeepEqual(moving,start);
    frame(22000);
    const settled=[...marks];
    assert.equal(callbacks.length,0,'animation loop stops once held pose settles');
    assert.deepEqual(marks,settled);

    attachDiagram(canvas,exercises.mountain);
    frame(30000);
    frame(31400);
    const midArm=[...marks];
    frame(33500);
    const top=[...marks];
    assert.notDeepEqual(midArm,top);
    assert.equal(callbacks.length,0,'animation loop stops once mountain pose settles');
  });
});

test('biomechanical review invariants hold across catalog and HIIT animations', async () => {
  const {frames} = await import('../catalog.js?v=20');
  const dist = (a,b) => Math.hypot(a[0]-b[0],a[1]-b[1]);

  // Every HIIT exercise's main movement button must differ from its starting pose.
  for (const item of hiitExercises) {
    if (!item.diagram?.stages) continue;
    const {stages} = item.diagram;
    const main = stages.find(stage=>stage.button==='主な動き');
    if (main) {
      assert.notDeepEqual(main.points,stages[0].points,`${item.id} main pose should differ from start`);
    }
  }

  // Dynamic burpee variant should not be classified as a static hold.
  assert.equal(exercises['hiit-half-burpee-squat-hold'].held,false);

  // Segment proportions stay anatomically plausible in reviewed poses.
  const stepF5 = frames(exercises['step-up'])[5];
  assert.ok(dist(stepF5.ls,stepF5.le)<40 && dist(stepF5.rs,stepF5.re)<40);
  const floorDip = frames(exercises['hiit-floor-tricep-dips'])[0];
  assert.ok(dist(floorDip.ls,floorDip.le)<45 && dist(floorDip.le,floorDip.lh)<45);
  const sidePlank = frames(exercises['hiit-right-side-plank-hold'])[0];
  assert.ok(dist(sidePlank.ls,sidePlank.le)<=42);
  const sideCrunchSeq = frames(exercises['hiit-side-plank-crunches-right']);
  const [sideCrunchStart, sideCrunchPeak] = sideCrunchSeq;
  assert.ok(dist(sideCrunchPeak.rp,sideCrunchPeak.rk)>=35);
  assert.ok(dist(sideCrunchPeak.re,sideCrunchPeak.rk)<=12,'upper elbow and knee meet cleanly in side plank crunch');
  assert.ok(sideCrunchPeak.re[1]<sideCrunchPeak.neck[1]-20 && sideCrunchPeak.rk[1]<sideCrunchPeak.hip[1]-25);
  assert.ok(dist(sideCrunchStart.re,sideCrunchStart.rk)>100,'upper arm and leg start extended');
  const toeTap = frames(exercises['hiit-push-up-toe-tap'])[4];
  assert.ok(dist(toeTap.le,toeTap.lh)<45);
  const skater = frames(exercises['hiit-skater-jumps'])[0];
  assert.ok(dist(skater.re,skater.rh)<45);
  const situp = frames(exercises['hiit-regular-ol-situps'])[2];
  assert.ok(dist(situp.neck,situp.hip)<70);
  const butterfly = frames(exercises['hiit-butterfly-crunches'])[0];
  assert.ok(dist(butterfly.rk,butterfly.rf)>=28);
  const child = frames(exercises['child-pose'])[1];
  assert.ok(dist(child.hip,child.rk)>=24);

  // Arcing arm movements avoid mid-transition limb collapse.
  for (const id of [
    'mountain','warrior-one','elbow-range','hiit-swimmers',
    'hiit-side-plank-reach-under-right','hiit-hollow-body-hold','hiit-hollow-body-knee-hugs',
    'hiit-full-tuck-ups','hiit-standing-jacks-low-impact','hiit-jumping-jacks',
    'hiit-jump-lunges','hiit-burpees-no-jump','hiit-heel-taps','hiit-hand-release-push-ups',
    'hiit-squat-to-calf-raise','hiit-squat-reach-no-jump','hiit-burpees',
    'hiit-full-burpees-chest-to-floor','hiit-4-lunge-jumps-1-burpee'
  ]) {
    const seq = frames(exercises[id]);
    for (let i=1;i<seq.length;i++) {
      const a = seq[i-1], b = seq[i];
      for (const [p1,p2] of [['ls','le'],['le','lh'],['rs','re'],['re','rh']]) {
        const mid1 = [(a[p1][0]+b[p1][0])/2,(a[p1][1]+b[p1][1])/2];
        const mid2 = [(a[p2][0]+b[p2][0])/2,(a[p2][1]+b[p2][1])/2];
        assert.ok(dist(mid1,mid2)>11,`${id} f${i-1}->${i} ${p1}-${p2} collapsed`);
      }
    }
  }

  // Cossack squats pass through center and flex the extended foot's toes upward.
  const cossackSeq = frames(exercises['hiit-cossack-squats']);
  assert.equal(cossackSeq.length,5);
  assert.deepEqual(cossackSeq[2],cossackSeq[0]);
  assert.ok(cossackSeq[1].rt[1]<cossackSeq[1].rf[1]-10);

  // Reverse lunge pulses step the named leg back (near=right, far=left in side view).
  const revRight = frames(exercises['hiit-reverse-lunge-pulse-right'])[2];
  const revLeft = frames(exercises['hiit-reverse-lunge-pulse-left'])[2];
  assert.ok(revRight.lf[0] < revRight.rf[0], 'reverse-lunge-pulse-right steps the right (near) leg back');
  assert.ok(revLeft.rf[0] < revLeft.lf[0], 'reverse-lunge-pulse-left steps the left (far) leg back');
});
