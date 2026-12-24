import {exercises, gear, phases, poses, isMainType} from './catalog.js?v=21';
import {effort, repSeconds, setLabels, sidePartner, sideSwitchSeconds} from './planner.js?v=30';
import {announce, silence} from './media.js?v=28';
import {hiitPoses} from './hiit-library.js?v=5';

const allPoses = {...poses, ...hiitPoses};

export class Guide {
  constructor(plan, settings, callbacks) {
    this.plan = plan;
    this.settings = settings;
    this.callbacks = callbacks;
    this.index = 0;
    this.phase = 'preview';
    this.results = [];
    this.lastExercise = null;
    this.prepared = false;
    this.restBonus = 0;
    this.firstSideTime = null;
    this.active = 0;
    this.offset = 0;
    this.started = null;
    this.paused = false;
    this.lastCue = null;
    this.warmed = false;
    this.date = new Date().toISOString();
    this.interval = setInterval(() => this.tick(),100);
    this.givePreview();
  }

  get setLabel() { return setLabels(this.plan.rows)[this.index]; }
  get row() { return this.plan.rows[this.index]; }
  get exercise() { return exercises[this.row.id]; }
  get known() { return this.settings.known.includes(this.row.id); }
  get elapsed() { return this.offset + (this.started === null ? 0 : (performance.now() - this.started)/1000); }
  get isTiming() { return this.phase === 'rest' || this.phase === 'work' || this.phase === 'switch'; }
  get firstSide() { return this.exercise.sides && this.firstSideTime === null; }
  get isMain() { return isMainType(this.exercise.type); }
  get limit() {
    if (this.phase==='rest') return Math.min(180, this.row.rest + this.restBonus);
    if (this.phase==='switch') return sideSwitchSeconds;
    return effort(this.row) / (this.exercise.sides ? 2 : 1);
  }
  get needsPreparation() {
    if (!this.lastExercise || this.prepared) return false;
    return this.lastExercise.pose !== this.exercise.pose
      || this.lastExercise.gear.length !== this.exercise.gear.length
      || this.lastExercise.gear.some(tool=>!this.exercise.gear.includes(tool));
  }
  get preparationDetails() {
    if (!this.needsPreparation) return [];
    const notes = [];
    if (this.lastExercise.pose !== this.exercise.pose) {
      const from = allPoses[this.lastExercise.pose] ?? this.lastExercise.pose;
      const to = allPoses[this.exercise.pose] ?? this.exercise.pose;
      notes.push(`姿勢：${from} → ${to}へ`);
    }
    const addedGear = this.exercise.gear.filter(tool => !this.lastExercise.gear.includes(tool));
    const removedGear = this.lastExercise.gear.filter(tool => !this.exercise.gear.includes(tool));
    if (addedGear.length) {
      notes.push(`道具：${addedGear.map(tool => gear[tool]).join('・')}を準備`);
    } else if (removedGear.length) {
      notes.push(`道具：${removedGear.map(tool => gear[tool]).join('・')}から離れる・外す`);
    }
    return notes;
  }
  get canBegin() {
    return this.known && !this.needsPreparation && (!this.isMain || this.warmed);
  }

  speak(message, sound) { announce(message, this.settings, sound); }
  stopAudio() { silence(); }

  givePreview() {
    const intro = this.phase === 'rest' ? '休憩です。次は、' : '';
    const explanation = this.known ? '' : '。' + this.exercise.steps.join('') + this.exercise.cue;
    const setup = this.needsPreparation
      ? `。${this.preparationDetails.join('。')}。準備できたらボタンを押してください。`
      : '';
    this.speak(intro + this.exercise.name + '。' + (this.setLabel ? this.setLabel + '。' : '') + this.doseText + explanation + setup,520);
  }

  get doseText() {
    const row = this.row;
    if (!this.exercise.sides) return row.seconds ? `${row.seconds}秒` : `${row.reps}回`;
    return row.seconds ? `片側${row.seconds/2}秒ずつ` : `片側${row.reps/2}回ずつ`;
  }

  reset(phase, timed=false) {
    this.phase = phase;
    this.offset = 0;
    this.started = timed ? performance.now() : null;
    this.lastCue = null;
    this.paused = false;
  }

  acknowledge() {
    if (this.paused || !['preview','rest','waiting'].includes(this.phase)) return;
    if (!this.known) {
      this.settings.known.push(this.row.id);
      this.callbacks.save();
    }
    if (this.phase==='waiting' && this.canBegin && !document.hidden) this.begin();
    else this.callbacks.render(true);
  }

  acknowledgeAndBegin() {
    if (this.paused || this.phase !== 'preview') return;
    if (!this.known) {
      this.settings.known.push(this.row.id);
      this.callbacks.save();
    }
    if (this.canBegin && !document.hidden) this.begin();
    else this.callbacks.render(true);
  }

  confirmPreparation() {
    if (this.paused || !['rest','waiting'].includes(this.phase) || !this.needsPreparation) return;
    this.prepared = true;
    if (this.phase==='waiting' && this.canBegin && !document.hidden) this.begin();
    else this.callbacks.render(true);
  }

  extendRest(seconds = 15) {
    if (this.phase !== 'rest' || this.paused) return false;
    const before = this.limit;
    this.restBonus = Math.min(Math.max(0, 180 - this.row.rest), this.restBonus + seconds);
    if (this.limit === before) return false;
    this.lastCue = null;
    this.callbacks.render(true);
    return true;
  }

  begin() {
    if (this.paused || !this.canBegin || document.hidden || !['preview','rest','waiting'].includes(this.phase)) return;
    this.stopAudio();
    this.reset('work',true);
    this.lastExercise = this.exercise;
    const prompt = this.exercise.type === 'warm' ? '軽い動きから始めます。'
      : this.exercise.held ? '軽く伸ばし、その姿勢を保ちます。'
      : this.exercise.type === 'cool' ? 'ペースを落とします。力を抜きましょう。'
      : this.row.reps ? '始めます。' : '始めます。無理のない範囲で。';
    this.speak(prompt,880);
    this.callbacks.render(true);
  }

  pause() {
    if (this.paused || this.phase === 'pain') return;
    this.offset = this.elapsed;
    this.started = null;
    this.paused = true;
    this.stopAudio();
    this.callbacks.render(true);
  }

  resume() {
    if (!this.paused || document.hidden) return;
    this.paused = false;
    if (this.isTiming) this.started = performance.now();
    this.callbacks.render(true);
  }

  skipRest() {
    if (this.phase !== 'rest') return;
    this.reset('waiting');
    if (this.canBegin && !document.hidden) {
      this.begin();
    } else {
      this.stopAudio();
      this.speak('休憩終了です。画面を確認してください。',740);
      this.callbacks.render(true);
    }
  }

  tick() {
    if (document.hidden) {
      this.pause();
      return;
    }
    if (this.paused || !this.isTiming) return;
    const left = Math.ceil(this.limit-this.elapsed);
    if (this.phase === 'rest') {
      if (left <= 0) {
        this.skipRest();
        return;
      }
      if (left <= 3 && this.canBegin) this.cue('rest'+left, String(left),600);
    } else if (this.phase==='switch') {
      if (left<=0) {
        this.reset('work',true);
        this.cue('side-start','始めます。',880);
        this.callbacks.render(true);
        return;
      }
    } else if (this.firstSide && left<=0) {
      this.switchSide(true);
      return;
    } else if (this.row.reps) {
      const total = this.row.reps / (this.exercise.sides ? 2 : 1);
      const reps = Math.min(total,Math.floor(this.elapsed/repSeconds));
      if (reps === total) {
        this.cue('end',`${reps}。終えたら完了を押してください。`,740);
      } else if (reps > 0) {
        this.cue('rep'+reps,String(reps),520);
      }
    } else {
      if (left <= 0) {
        this.complete();
        return;
      }
      if (left <= 3 && this.limit >= 8) {
        this.cue('work-end'+left, String(left), 600);
      } else if (this.elapsed >= this.limit/2 && left > 4) {
        if (!this.exercise.sides && this.row.id==='march') {
          this.cue('pace','息が上がらない範囲で、いつもの歩くペースへ。',590);
        } else if (!this.exercise.sides && (this.row.id==='slow-march' || this.row.id==='cool-slide' || this.row.id==='cool-sit-ankles')) {
          this.cue('pace','動きを小さくして、もう少しゆっくり。',590);
        } else if (this.isMain && this.limit >= 20) {
          this.cue('halfway', this.exercise.held ? 'あと半分です。呼吸を止めずに保ちましょう。' : 'あと半分です。姿勢を保って続けましょう。', 590);
        }
      }
    }
    this.callbacks.render(false);
  }

  cue(key, message, tone) {
    if (this.lastCue === key) return;
    this.lastCue = key;
    this.stopAudio();
    this.speak(message,tone);
  }

  switchSide(reachedEnd=false) {
    this.firstSideTime = Math.min(this.elapsed,this.limit);
    const repFinish = reachedEnd && this.row.reps ? `${this.row.reps / 2}。` : '';
    this.reset('switch',true);
    this.cue('switch',`${repFinish}反対側へ。`,590);
    this.callbacks.render(true);
  }

  complete() {
    if (this.phase !== 'work' || this.paused) return;
    if (this.firstSide) {
      this.switchSide(false);
      return;
    }
    if (this.exercise.type==='warm'
      && !this.plan.rows.slice(this.index+1).some(row=>exercises[row.id].type==='warm')
      && this.results.every(result=>result.status==='done')) this.warmed = true;
    this.advance('done');
  }

  record(status) {
    this.active += this.firstSideTime ?? 0;
    if (this.phase === 'work') this.active += this.row.seconds && status === 'done'
      ? Math.min(this.elapsed,this.limit) : this.elapsed;
    this.results.push({row:this.row,status,rating:''});
  }

  advance(status, alreadyRecorded=false) {
    this.stopAudio();
    if (!alreadyRecorded) this.record(status);
    this.index++;
    if (this.index >= this.plan.rows.length) {
      this.finish(false);
      return;
    }
    this.prepared = false;
    this.restBonus = 0;
    this.firstSideTime = null;
    this.reset('rest',true);
    this.givePreview();
    this.callbacks.render(true);
  }

  pain() {
    if (this.phase === 'pain') return;
    this.stopAudio();
    this.record('pain');
    this.reset('pain');
    this.callbacks.render(true);
  }

  remainingAfterPain({cooldownOnly = false} = {}) {
    const id = this.row.id;
    const partner = sidePartner(id);
    const blocked = new Set(partner ? [id, partner] : [id]);
    return this.plan.rows.slice(this.index + 1).filter(row => {
      if (blocked.has(row.id)) return false;
      if (cooldownOnly) return exercises[row.id].type === 'cool';
      return true;
    });
  }

  continueAfterPain({cooldownOnly = false} = {}) {
    if (this.phase !== 'pain') return null;
    const id = this.row.id;
    const partner = sidePartner(id);
    const blocked = new Set(partner ? [id, partner] : [id]);
    const removedCount = this.plan.rows.slice(this.index + 1).filter(row => blocked.has(row.id)).length;
    this.plan.rows = this.plan.rows.filter((row, index) => {
      if (index <= this.index) return true;
      if (blocked.has(row.id)) return false;
      if (cooldownOnly && exercises[row.id].type !== 'cool') return false;
      return true;
    });
    this.advance('pain', true);
    return {removedCount};
  }

  finish(ended=true) {
    clearInterval(this.interval);
    this.stopAudio();
    if (ended && ['work','switch'].includes(this.phase)) this.record('stopped');
    this.callbacks.finish({
      id:crypto.randomUUID(), date:this.date, name:this.plan.name,
      active:Math.min(86400,Math.round(this.active)), ended,
      results:this.results, rating:''
    });
  }

  get phaseLabel() {
    return phases[this.isMain ? 'main' : this.exercise.type];
  }
}
