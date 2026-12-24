import {poses, gear, zones, phases, levels, levelGuides, regions, goals, exercises, catalog, isMainType, seatedDiagrams, diagramStages, footGuides} from './catalog.js?v=21';
import {defaultSettings, ratingLabels, statusLabels, generate, estimate, alternatives, replaceRow, allowed, arrangePhasePostures, validate, repSeconds, explainPlan, summarizePlan, menuMinutes, setLabels, sidePartner, sideSwitchSeconds, selectedGoal, selectedTrainingTypes} from './planner.js?v=29';
import {attachDiagram, setDiagramFrame, announce, voiceAvailable, silence, unlockSound, requestWakeLock, releaseWakeLock} from './media.js?v=28';
import {Guide} from './guide.js?v=33';
import {curatedSource, evidence, intensity, references} from './evidence.js?v=18';
import {defaultLibraryFilters, exerciseTypes, filterExercises, latestExerciseResults, libraryExercise, libraryGear, libraryPoses, planPrepSummary, recentTrainingContext, trainingTypes, unavailableReason, weeklyActivity, workoutBreakdown} from './workout-view.js?v=18';
import {hiitGroups, hiitSubgroups} from './hiit-library.js?v=5';

const app = document.querySelector('#app');
const dialog = document.querySelector('#dialog');
const notice = document.querySelector('#notice');
const storageKey = 'workit:v1';
const fresh = () => ({version:1, settings:structuredClone(defaultSettings), saved:[], history:[]});
let data = fresh();
let loadError = false;
try {
  const stored = localStorage.getItem(storageKey);
  if (stored) data = validate(JSON.parse(stored));
} catch { loadError = true; }
const selectablePoses = Object.fromEntries(Object.entries(poses).filter(([pose]) =>
  catalog.some(item => item.pose === pose && Object.hasOwn(curatedSource,item.id))));
const goalChoices = Object.fromEntries(Object.entries(goals).map(([key,spec]) => [key, spec.label]));
let options = {goal:'balance', types:['strength','stretch'], minutes:15, poses:Object.keys(selectablePoses), noJump:true};
let plan = null;
let planSettingsKey = '';
let session = null;
let summary = null;
let messageTimer;
let failedOptions = null;
let planSuggestions = [];
let gearFixes = [];
let libraryFilters = {...defaultLibraryFilters};
let guideFullscreen = false;

const escape = value => String(value).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const button = (text, action, style='', value='', attrs='') =>
  `<button type="button" class="btn ${style}" data-action="${action}" data-value="${escape(value)}" ${attrs}>${text}</button>`;
const checkbox = (key, label, checked, name, kind='checkbox') =>
  `<label class="choice"><input type="${kind}" name="${name}" value="${escape(key)}" ${checked ? 'checked' : ''}><span>${escape(label)}</span></label>`;
const choices = (table, active, name, kind) => Object.entries(table).map(([key,label]) => checkbox(key,label,active.includes(key),name,kind)).join('');
const clock = sec => `${Math.floor(Math.max(0,sec)/60)}:${String(Math.max(0,sec)%60).padStart(2,'0')}`;
const humanTime = sec => sec>0 && sec<60 ? `${sec}秒` : `${Math.floor(sec/60)}分${sec%60 ? `${sec%60}秒` : ''}`;
const formatDate = date => new Intl.DateTimeFormat('ja-JP',{dateStyle:'medium',timeStyle:'short'}).format(new Date(date));
const trainingTypeLabel = settings => selectedTrainingTypes(settings).map(type=>trainingTypes[type]).join('＋');
const planGoalLabel = opts => {
  const goal = selectedGoal(opts);
  return goal && goal !== 'custom' ? goals[goal].label : trainingTypeLabel(opts);
};

function snackbar(message, {keepOnNavigation = false} = {}) {
  notice.toggleAttribute('data-keep-on-navigation',keepOnNavigation);
  notice.hidden = false;
  notice.textContent = message;
  clearTimeout(messageTimer);
  messageTimer = setTimeout(() => { notice.hidden = true; },5000);
}

function save() {
  try {
    localStorage.setItem(storageKey,JSON.stringify(data));
    return true;
  } catch {
    snackbar('ブラウザに保存できません。設定画面からバックアップを保存できます。',{keepOnNavigation:true});
    return false;
  }
}

let pressedBackdrop = false;

function openDialog(markup, {dismissOnBackdrop = false} = {}) {
  pressedBackdrop = false;
  dialog.toggleAttribute('data-dismiss-on-backdrop',dismissOnBackdrop);
  dialog.innerHTML = markup;
  dialog.querySelector('h2').id = 'dialog-title';
  if (!dialog.open) dialog.showModal();
}

function isBackdrop(event) {
  if (event.target !== dialog) return false;
  const {left,right,top,bottom} = dialog.getBoundingClientRect();
  return event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom;
}

dialog.addEventListener('pointerdown',event => {
  pressedBackdrop = dialog.hasAttribute('data-dismiss-on-backdrop') && isBackdrop(event);
});
dialog.addEventListener('click',event => {
  if (pressedBackdrop && event.detail > 0 && isBackdrop(event)) dialog.close();
  pressedBackdrop = false;
});

function confirmDialog(title, message, action, value='', label='確定') {
  openDialog(`<h2>${title}</h2><p>${message}</p><div class="actions end">${button('キャンセル','close')}${button(label,action,'danger',value)}</div>`);
}

function diagram(item, otherSide=false) {
  const guide = seatedDiagrams[item.motion];
  const footGuide = item.diagram ?? footGuides[item.motion];
  const staged = item.diagram?.stages ?? diagramStages[item.motion];
  const indexed = staged?.flatMap((stage,index)=>stage.button ? [[index,stage.button]] : []) ?? footGuide?.buttons;
  const positions = indexed ? indexed.map(([index,label])=>[`pose-${index}`,label])
    : [['start','開始姿勢'],['end','動かした後']];
  positions.push(['play','アニメ']);
  const initial = item.still || matchMedia('(prefers-reduced-motion: reduce)').matches ? positions[0][0] : 'play';
  return `<figure class="diagram">
    <canvas width="600" height="460" data-diagram="${item.id}"${otherSide ? ' data-side="other"' : ''} role="img" aria-label="${escape(item.name)}の動作図">${escape(item.name)}</canvas>
    ${item.still ? '' : `<div class="diagram-controls" role="group" aria-label="動作図の表示">
      ${positions.map(([mode,label]) => button(label,'diagram','small',mode,`aria-pressed="${mode===initial}"`)).join('')}</div>`}
    <div class="foot-key"><span><i class="heel-mark"></i>かかと</span><span><i class="toe-mark"></i>つま先</span>${footGuide || item.motion==='heelDig' ? '<span><i class="contact-mark"></i>床・台に触れる部分</span>' : ''}</div>
    ${footGuide?.caption ? `<figcaption>${escape(footGuide.caption)}</figcaption>` : ''}
    ${item.motion==='heelDig' ? '<figcaption>前に出した足は、かかとだけ床につけ、つま先を上へ向けます。</figcaption>' : ''}
    ${item.motion==='kneeRoll' ? '<figcaption>両肩を床につけたまま、そろえた膝を片側へ倒し、中央に戻してから反対側へ。</figcaption>' : ''}
    ${guide?.labels.length ? `<figcaption>${guide.labels.map((label,index) => `<span>${guide.labels.length>1 ? (index===0 ? '<strong>開始</strong> ' : '<strong>動き</strong> ') : ''}${escape(label)}</span>`).join('')}</figcaption>` : ''}
    </figure>`;
}

function initDiagrams(container = document) {
  container.querySelectorAll('canvas[data-diagram]').forEach(node => {
    const {diagram:id} = node.dataset;
    attachDiagram(node,exercises[id]);
  });
}

function sourceLink(key, text) {
  const [label,url] = references[key];
  return `<a href="${escape(url)}" target="_blank" rel="noopener noreferrer">${escape(text ?? label)}</a>`;
}

function description(item, {compact = false, hideCue = false} = {}) {
  const entry = evidence[item.id];
  const sources = entry.refs.filter(key=>key!==curatedSource[item.id]).map(key => '<li>'+sourceLink(key)+'</li>').join('');
  const metadata = `<p class="subtle"><strong>主に使う・伸ばす部位</strong>　${escape(entry.target)}</p>
    <p class="subtle"><strong>強度の目安</strong>　${escape(intensity[item.type])}</p>`;
  return `<ol>${item.steps.map(step => `<li>${escape(step)}</li>`).join('')}</ol>
    ${hideCue ? '' : `<p class="alert">${escape(item.cue)}</p>`}
    ${compact ? '' : metadata}
    ${entry.demo ? `<p class="demo-reference">${sourceLink(entry.demo,'参考イラストを開く（外部サイト）')}</p>` : ''}
    <details class="move-sources"><summary>${compact ? '部位・強度・参考資料' : '種目名・参考資料'}</summary>
      ${compact ? metadata : ''}
      ${entry.name ? `<p class="subtle">${escape(entry.name)}</p>` : ''}
      ${curatedSource[item.id] ? `<p class="subtle">種目の出典　${sourceLink(curatedSource[item.id])}</p>` : ''}
      <p class="subtle">表示する回数や秒数は、workit での開始目安です。</p>
      ${sources ? `<ul>${sources}</ul>` : ''}</details>`;
}

function duration(row) {
  const side = exercises[row.id].sides;
  const value = row.seconds ?? row.reps;
  const perSide = value / (side ? 2 : 1);
  return (side ? '左右各' : '') + (row.seconds
    ? perSide>=60 ? humanTime(perSide) : `${perSide}秒`
    : `${perSide}回`);
}

function details(item) {
  return [libraryPoses[item.pose], ...item.gear.map(key => gear[key])].join(' · ');
}

function poseSummary() {
  if (options.poses.length === Object.keys(selectablePoses).length) return 'すべての姿勢';
  if (!options.poses.length) return '姿勢を選択してください';
  return options.poses.length === 1 ? selectablePoses[options.poses[0]] : `${options.poses.length}種類の姿勢`;
}

function constraintsSummary() {
  const parts = [poseSummary(), options.noJump ? 'ジャンプなし' : 'ジャンプ可'];
  if (data.settings.blocked.length) {
    parts.push(`保護：${data.settings.blocked.length <= 2 ? data.settings.blocked.map(key => zones[key]).join('・') : `${data.settings.blocked.length}部位`}`);
  }
  return parts.join(' · ');
}

function renderPlan({showRoutine = false} = {}) {
  planSuggestions = [];
  gearFixes = [];
  const activeGoal = selectedGoal(options) ?? 'custom';
  const showCustomTypes = activeGoal === 'custom';
  const recoveryContext = recentTrainingContext(data.history);
  const recoveryBanner = recoveryContext.message
    ? `<aside class="recovery-tip${recoveryContext.hadPain ? ' is-caution' : ''}" aria-label="回復の目安">
        <p>${escape(recoveryContext.message)}</p>
        ${recoveryContext.suggestedGoals.length ? `<div class="actions">${recoveryContext.suggestedGoals.map(goalKey =>
          button(`「${goals[goalKey].label}」を選ぶ`, 'pick-goal', 'small', goalKey)).join('')}</div>` : ''}
      </aside>`
    : '';
  const form = `<form id="plan-form" class="stack">
    ${recoveryBanner}
    <fieldset><legend>目的</legend><div class="chips goal-choices">${choices(goalChoices,[activeGoal],'goal','radio')}</div>
      <p class="subtle field-hint" id="goal-summary">${escape(goals[activeGoal].summary)}</p></fieldset>
    <fieldset id="custom-types-field"${showCustomTypes ? '' : ' hidden'}><legend>運動の種類</legend><div class="chips">${choices(trainingTypes,selectedTrainingTypes(options),'type')}</div></fieldset>
    <fieldset><legend>負荷</legend><div class="chips level-choices">${levels.map((item,i) => checkbox(i,item,data.settings.level===i,'plan-level','radio')).join('')}</div>
      <p class="subtle field-hint" id="level-summary">${escape(levelGuides[data.settings.level])}</p></fieldset>
    <fieldset><legend>使える道具</legend><div class="chips">${choices(gear,data.settings.gear,'plan-gear')}</div>
      <p class="subtle field-hint">選んだ道具を使う種目を優先して組み込みます（未選択なら自重のみ）</p></fieldset>
    <fieldset><legend>使える時間</legend><div class="chips time-choices">${menuMinutes.map(n => checkbox(n,`${n}分`,options.minutes===n,'minutes','radio')).join('')}</div></fieldset>
    <details class="plan-constraints">
      <summary>姿勢・保護部位・その他 <span class="subtle" id="pose-summary">${escape(constraintsSummary())}</span></summary>
      <div class="stack">
        <fieldset><legend>今日できる姿勢</legend><div class="chips">${choices(selectablePoses,options.poses,'pose')}</div></fieldset>
        <div class="chips">${checkbox('yes','ジャンプなし',options.noJump,'noJump')}</div>
        <fieldset><legend>負荷を避ける部位（関節・腰などの保護）</legend><div class="chips">${choices(zones,data.settings.blocked,'plan-blocked')}</div>
          <p class="subtle field-hint">手首・肩で支える姿勢や着地衝撃、腰の反りも含めて安全に除外します。</p></fieldset>
        <div class="subtle plan-settings">
          <a href="#settings">音声・除外種目・バックアップを変更</a>
        </div>
      </div>
    </details>
    <button class="btn primary wide" type="submit">${plan ? 'この条件で作り直す' : 'メニューを作る'}</button>
  </form>`;
  app.innerHTML = `<div class="plan-page">
    <header class="page-head"><h1>トレーニング</h1></header>
    <div class="plan-layout${plan ? ' has-plan' : ''}">
      ${plan ? `<details class="panel plan-editor"><summary>メニュー作成の条件
        <span class="subtle" id="plan-selection">${escape(selectionSummary())}</span></summary>${form}</details>`
        : `<section class="panel plan-editor" aria-label="メニュー作成">${form}</section>`}
      <section id="plan-result" aria-label="作成したメニュー"${plan || failedOptions ? ' class="panel"' : ' hidden'}>${planResult(showRoutine)}</section>
    </div></div>`;
}

function selectionSummary() {
  const gearSummary = data.settings.gear.length
    ? data.settings.gear.map(key => gear[key]).join('・')
    : '自重のみ';
  return [planGoalLabel(options), levels[data.settings.level], `${options.minutes}分`, gearSummary].filter(Boolean).join(' · ');
}

function planResult(showRoutine = false) {
  if (plan) return planMarkup(showRoutine);
  return failedOptions ? `<h2>メニューを作れませんでした</h2>${limitationNotice(failedOptions,null)}` : '';
}

function focusPlanResult() {
  const heading = document.querySelector('#plan-result h2');
  heading?.setAttribute('tabindex','-1');
  heading?.focus();
}

function generationSettings() {
  const {gear,blocked,excluded,level,adjustments} = data.settings;
  return JSON.stringify([level,[...gear].sort(),[...blocked].sort(),[...excluded].sort(),Object.entries(adjustments).sort()]);
}

function planNeedsRefresh() {
  if (!plan) return false;
  const old = plan.options;
  const oldGoal = selectedGoal(old) ?? 'custom';
  const curGoal = selectedGoal(options) ?? 'custom';
  const oldTypes = selectedTrainingTypes(old);
  const types = selectedTrainingTypes(options);
  return oldGoal!==curGoal
    || oldTypes.length!==types.length || oldTypes.some(type=>!types.includes(type)) || old.minutes!==options.minutes
    || Boolean(old.noJump)!==Boolean(options.noJump)
    || old.poses.length!==options.poses.length || old.poses.some(pose=>!options.poses.includes(pose))
    || generationSettings()!==planSettingsKey;
}

const mainRows = rows => rows.filter(row=>isMainType(exercises[row.id].type));

function mainCount(rows) {
  const main = mainRows(rows);
  const count = new Set(main.map(row=>row.id)).size;
  return `${count}種目${main.length>count ? `・計${main.length}セット` : ''}`;
}

function planMarkup(showRoutine) {
  gearFixes = [];
  const time = estimate(plan.rows);
  const labels = setLabels(plan.rows);
  const breakdown = workoutBreakdown(plan.rows);
  const planInfo = summarizePlan(plan.rows, plan.options, data.settings);
  const prep = planPrepSummary(plan.rows);
  const previousResults = latestExerciseResults(data.history);
  const needsRefresh = planNeedsRefresh();
  const unavailable = validPlan() ? '' : 'disabled';
  const refreshDisabled = needsRefresh ? 'disabled' : '';
  const levelMix = planInfo.levels
    .map((count, level) => count ? `${levels[level]} ${count}` : '')
    .filter(Boolean).join(' · ');
  const usedGearText = planInfo.usedGear.length
    ? planInfo.usedGear.map(key => gear[key]).join('・')
    : '自重中心';
  const regionItems = Object.entries(regions).map(([key, label]) => ({
    key, label, percent: planInfo.regionPercents[key], count: planInfo.regions[key]
  }));
  const unusedNotice = !planNeedsRefresh() && planInfo.unusedGear.length
    ? `<div class="plan-gear-note" role="region" aria-label="道具の活用状況">
        <p class="subtle">${planInfo.unusedGear.map(item => escape(item.message)).join(' ')}</p>
        ${(() => {
          const actions = [];
          for (const item of planInfo.unusedGear) {
            if (item.reason === 'level' && item.minLevel !== undefined) {
              const idx = gearFixes.push({kind:'level', level:item.minLevel}) - 1;
              actions.push(button(`負荷を「${levels[item.minLevel]}」にして作り直す`, 'apply-gear-fix', 'small', idx));
            } else if (item.reason === 'pose' && item.neededPoses?.length) {
              const idx = gearFixes.push({kind:'pose', poses:item.neededPoses}) - 1;
              actions.push(button(`「${item.neededPoses.map(p => poses[p]).join('・')}」を追加して作り直す`, 'apply-gear-fix', 'small', idx));
            }
          }
          return actions.length ? `<div class="actions">${actions.join('')}</div>` : '';
        })()}
      </div>`
    : '';
  return `<div class="plan-overview">
      <h2>${escape(plan.name)}</h2>
      <div class="plan-tags" aria-label="メニューの特徴">
        <span class="badge">負荷：${levels[planInfo.level]}</span>
        <span class="badge">${planInfo.usedGear.length ? `道具：${escape(usedGearText)}` : '自重のみ'}</span>
        ${data.settings.blocked.length ? `<span class="badge protect-badge">保護：${escape(data.settings.blocked.map(key => zones[key]).join('・'))}</span>` : ''}
        ${Object.entries(planInfo.types).filter(([,count])=>count>0).map(([type,count])=>`<span class="badge subtle-badge">${trainingTypes[type]} ${count}</span>`).join('')}
      </div>
      <p class="plan-time"><span>約</span> ${humanTime(time)}</p>
      <p class="subtle">休憩・左右の切り替えを含む目安</p>
    </div>
    ${planNotice()}
    <div class="actions plan-start">${button('ガイドを始める','start-dialog','primary','',unavailable)}${button('別案を作る','regenerate','','',refreshDisabled)}${button('保存','save-dialog','','',`aria-label="メニューを保存" ${unavailable}`)}</div>
    <section class="workout-overview" aria-label="メニューの時間配分と構成">
      <div class="phase-strip" aria-hidden="true">${breakdown.map(block=>`<span class="phase-${block.phase}" style="flex:${block.percent}"></span>`).join('')}</div>
      <dl class="phase-totals">${breakdown.map(block=>`<div><dt>${block.phase==='main' ? '本編' : phases[block.phase]}</dt><dd>${humanTime(block.seconds)}</dd></div>`).join('')}</dl>
      <div class="plan-insights">
        <div class="region-balance">
          <p class="insight-label">本編の部位バランス</p>
          <div class="region-bars">${regionItems.map(item => `<div class="region-bar-row">
            <span>${item.label}</span>
            <span class="region-track" aria-hidden="true"><span class="region-fill region-${item.key}" style="width:${item.percent}%"></span></span>
            <span class="region-pct">${item.percent}%</span>
          </div>`).join('')}</div>
        </div>
        <dl class="insight-meta">
          <div><dt>活用する道具</dt><dd>${escape(usedGearText)}</dd></div>
          <div><dt>姿勢の流れ</dt><dd>${escape(prep.postureFlow)}</dd></div>
          <div><dt>本編の強度内訳</dt><dd>${escape(levelMix || '—')}</dd></div>
        </dl>
      </div>
      ${unusedNotice}
    </section>
    <details class="routine-details"${showRoutine ? ' open' : ''}>
      <summary>種目と順番 <span class="subtle">本編 ${mainCount(plan.rows)}${planInfo.usedGear.length ? ` · ${escape(usedGearText)}使用` : ''}</span></summary>
      ${Object.entries(phases).map(([phase,label]) => `<section class="routine-section"><h3>${label}</h3>
      ${plan.rows.map((row,index) => {
        const item = exercises[row.id];
        const kind = ['warm','cool'].includes(item.type) ? item.type : 'main';
        if (kind !== phase) return '';
        const set = labels[index] ? ` · ${labels[index]}` : '';
        const previous = previousResults.get(row.id)?.result;
        const previousLabel = previous
          ? `前回 ${statusLabels[previous.status]}${previous.rating ? ` · ${ratingLabels[previous.rating]}` : ''}（予定 ${duration(previous.row)}）`
          : '';
        const gearTags = item.gear.map(key => `<span class="gear-tag">${escape(gear[key])}</span>`).join('');
        const adj = data.settings.adjustments[row.id] || 0;
        const adjTag = kind === 'main' && adj ? `<span class="adjust-tag">調整 ${adj > 0 ? `+${adj}` : adj}</span>` : '';
        const levelTag = kind === 'main' ? ` · ${levels[item.level]}` : '';
        const targetTag = kind === 'main' && evidence[row.id]?.target ? ` · ${evidence[row.id].target}` : '';
        return `<div class="routine-row"><div><button type="button" class="move-name" data-action="preview" data-value="${row.id}" aria-haspopup="dialog">${escape(item.name)}${set}</button>${gearTags}${adjTag}
          <div class="move-meta">${libraryPoses[item.pose]}${levelTag}${escape(targetTag)}${item.sides ? ` · 左右の切り替え ${sideSwitchSeconds}秒` : ''}${index ? ` · 前に休憩 ${row.rest}秒` : ''}</div>
          ${previousLabel ? `<div class="move-meta">${previousLabel}</div>` : ''}</div>
          <span class="badge">${duration(row)}</span>${button('差し替え','replace','small',index, `aria-label="${escape(item.name)}${set}を差し替え" ${refreshDisabled}`)}</div>`;
      }).join('')}</section>`).join('')}
    </details>`;
}

function planNotice() {
  if (planNeedsRefresh()) return '<div class="alert plan-limit" role="status"><p>条件が変わりました。このメニューの開始・保存には作り直しが必要です。</p><div><button class="btn small" type="submit" form="plan-form">この条件で作り直す</button></div></div>';
  if (plan.rows.some(row => !Object.hasOwn(curatedSource,row.id))) {
    return '<div class="alert plan-limit" role="status"><p>この保存メニューには現在の種目集にない動作が含まれています。「この条件で作り直す」を押すと、出典のある種目で作り直せます。</p><div><button class="btn small" type="submit" form="plan-form">この条件で作り直す</button></div></div>';
  }
  if (!validPlan()) return '<div class="alert plan-limit" role="status"><p>現在の設定で使えない種目があります。差し替えるか、メニューを作り直してください。</p><div><button class="btn small" type="submit" form="plan-form">この条件で作り直す</button></div></div>';
  return limitationNotice(plan.options,plan.rows);
}

function limitationNotice(request, rows) {
  const limitation = explainPlan(request,data.settings,rows);
  if (!limitation) return '';
  planSuggestions = limitation.suggestions;
  const reasons = {
    types:'筋力・柔軟性・有酸素から、運動の種類を1つ以上選んでください。',
    poses:'できる姿勢が選ばれていません。今日できる姿勢を選んでください。',
    main:'選んだ姿勢・運動の種類・設定に合う本編の種目がありません。',
    warm:'選んだ姿勢と設定で使えるウォームアップがありません。',
    cool:'選んだ姿勢と設定で使えるクールダウンがありません。',
    type:'選んだ姿勢と設定で使える種目が見つからない種類があります。',
    sequence:`条件に合う本編の候補は ${limitation.eligibleMain} 種目です。${request.minutes>=30 ? '自動作成では、各種目を最大3セットまで組み込みます。' : '各区間では立位の種目を先に、床の種目を後にまとめています。'}`,
    fit:'休憩・準備運動・整理運動を含めると、今の条件で本編まで組めません。'
  };
  const summary = rows && limitation.gap>75 ? `指定の${request.minutes}分より約${humanTime(limitation.gap)}短くなりました。` : '';
  const missing = rows && limitation.missing.length ? `<p>${limitation.missing.map(type=>trainingTypes[type]).join('・')}の種目を組み込めませんでした。</p>` : '';
  const actions = planSuggestions.map((item,index)=>{
    const label = item.kind==='pose' ? `「${poses[item.value]}」を追加`
      : item.kind==='time' ? `${item.value}分に変更` : `「${trainingTypes[item.value]}」だけに変更`;
    return button(`${label}（約${humanTime(item.time)}）`,'apply-plan-suggestion','small',index);
  });
  const next = actions.length
    ? `<p>${rows ? '今のメニューで始めることもできます。' : ''}今日できる条件があれば、下のボタンで作り直せます。</p><div class="actions">${actions.join('')}</div>`
    : rows ? '<p>この時間でそのまま始められます。</p>'
      : ['types','poses'].includes(limitation.reason) ? '' : '<p>使える道具があれば <a href="#settings">設定</a> に追加するか、別の運動の種類・姿勢を選んでください。</p>';
  return `<div class="alert plan-limit" role="region" aria-label="メニューの条件">${summary ? `<p><strong>${summary}</strong></p>` : ''}
    ${missing}<p>${reasons[limitation.reason]}</p>${next}</div>`;
}

function validPlan() {
  const runtimeConstraints = {poses:plan?.options.poses ?? [], noJump:plan?.options.noJump};
  return plan && !planNeedsRefresh() && plan.rows.every(row=>allowed(exercises[row.id],runtimeConstraints,data.settings));
}

function renderLibrary() {
  const option = (key,text,value) => `<option value="${key}" ${value===key ? 'selected' : ''}>${escape(text)}</option>`;
  const optionsFor = (table,value) => Object.entries(table).map(([key,text])=>option(key,text,value)).join('');
  const select = (name,label,options) => `<label class="stack">${label}<select name="${name}"><option value="">すべて</option>${options}</select></label>`;
  const classifications = Object.entries(hiitGroups).map(([key,label])=>`<optgroup label="${label}">
    ${option(key,label+'（すべて）',libraryFilters.classification)}
    ${Object.entries(hiitSubgroups).filter(([,sub])=>sub.group===key)
      .map(([id,sub])=>option(id,sub.name,libraryFilters.classification)).join('')}</optgroup>`).join('');
  const advanced = [libraryFilters.pose,libraryFilters.type,libraryFilters.classification].some(Boolean);
  app.innerHTML = `<section class="page library-page"><div class="page-head"><h1>種目ライブラリ</h1></div>
    <form id="library-filters" class="panel library-filters" role="search" aria-label="種目を検索">
      <label class="stack">種目名・部位・道具<input type="search" name="query" value="${escape(libraryFilters.query)}" placeholder="例：スクワット、太もも、道具なし" autocomplete="off"></label>
      <div class="library-quick">
        ${checkbox('yes','設定に合う種目',libraryFilters.availableOnly,'available')}
        ${checkbox('yes','ジャンプなし',libraryFilters.noJump,'noJump')}
      </div>
      <details class="library-advanced" ${advanced ? 'open' : ''}>
        <summary>詳しい絞り込み <span id="library-active-count"></span></summary>
        <div class="library-selects">
          ${select('pose','姿勢',optionsFor(libraryPoses,libraryFilters.pose))}
          ${select('type','運動の種類',optionsFor(trainingTypes,libraryFilters.type))}
          ${select('classification','動きの分類',classifications)}
        </div>
        <p class="library-filter-help subtle">「設定に合う種目」は道具・強度・除外条件を反映します。 <a href="#settings">運動の条件を変更</a></p>
      </details>
    </form>
    <div class="library-result-head">
      <p id="library-count" class="subtle" role="status"></p>
      <div id="library-reset" hidden>${button('条件をクリア','reset-library','small')}</div>
    </div>
    <table id="library-table" class="data-table library-table" aria-label="種目一覧">
      <thead><tr><th scope="col">種目</th><th scope="col">姿勢</th><th scope="col" class="library-conditions">道具・強度</th></tr></thead>
      <tbody id="library-results"></tbody>
    </table>
    <div id="library-empty" class="empty" hidden><p>条件に合う種目がありません。</p><p>検索語や絞り込みを変えてみてください。</p></div></section>`;
  updateLibraryResults();
}

function libraryEquipment(item) {
  return item.gear.map(key=>libraryGear[key]).join('・') || '道具なし';
}

function updateLibraryResults() {
  const matches = filterExercises(libraryFilters,data.settings);
  const {query,pose,type,classification,availableOnly,noJump} = libraryFilters;
  const advancedCount = [pose,type,classification].filter(Boolean).length;
  document.querySelector('#library-active-count').textContent = advancedCount ? `（${advancedCount}件を適用中）` : '';
  document.querySelector('#library-reset').hidden = !(query || noJump || availableOnly || advancedCount);
  document.querySelector('#library-count').textContent = `${matches.length}種目`;
  document.querySelector('#library-table').hidden = !matches.length;
  document.querySelector('#library-empty').hidden = Boolean(matches.length);
  document.querySelector('#library-results').innerHTML = matches.map(item=> {
    const equipment = `${libraryEquipment(item)} · ${levels[item.level]}${item.jumps ? ' · ジャンプあり' : ''}`;
    const reason = item.available ? '' : unavailableReason(item, data.settings, {type, noJump});
    const availability = reason ? `<span class="library-meta library-unavailable">${escape(reason)}</span>` : '';
    return `<tr><th scope="row">
      <button type="button" class="move-name" data-action="preview-library" data-value="${item.id}" aria-haspopup="dialog" aria-label="${escape(item.name)}の動きを確認">${escape(item.name)}</button>
      <span class="library-meta">${hiitGroups[item.group]} · ${escape(item.target)}</span>
      <span class="library-compact-conditions"><span class="library-meta">${equipment}</span>${availability}</span>
      </th><td><span class="badge">${libraryPoses[item.pose]}</span></td>
      <td class="library-conditions">${equipment}${availability}</td></tr>`;
  }).join('');
}

function readLibraryFilters(form) {
  const values = new FormData(form);
  libraryFilters = {
    query:values.get('query'),pose:values.get('pose'),type:values.get('type'),classification:values.get('classification'),
    availableOnly:values.has('available'),noJump:values.has('noJump')
  };
  updateLibraryResults();
}

function renderSaved() {
  app.innerHTML = `<section class="page"><div class="page-head"><h1>保存メニュー</h1></div>
  <div class="stack">${data.saved.length ? data.saved.map(entry => `<article class="panel list-card saved-menu">
  <div><h2><button type="button" class="move-name" data-action="open-plan" data-value="${escape(entry.id)}">${escape(entry.name)}</button></h2>
  <p class="subtle">約${humanTime(estimate(entry.rows))} · ${planGoalLabel(entry.options)} · ${mainCount(entry.rows)}</p></div>
  ${button('削除','delete-plan-dialog','small',entry.id,`aria-label="${escape(entry.name)}を削除"`)}</article>`).join('') : '<div class="empty"><p>作成したメニューを保存すると、ここからもう一度開けます。</p><a class="btn" href="#plan">メニュー作成へ</a></div>'}</div></section>`;
}

function renderHistory() {
  const entries = [...data.history].sort((a,b)=>Date.parse(b.date)-Date.parse(a.date));
  const week = weeklyActivity(entries);
  app.innerHTML = `<section class="page"><div class="page-head"><h1 id="history-title" tabindex="-1">トレーニング履歴</h1></div>
  <div class="stack"><section class="panel activity-overview" aria-labelledby="weekly-activity-title">
    <h2 id="weekly-activity-title">今週の運動</h2>
    <dl class="activity-metrics">
      <div><dt>運動した日</dt><dd>${week.days}日</dd></div>
      <div><dt>運動時間</dt><dd>${humanTime(week.seconds)}</dd></div>
    </dl>
    <p class="subtle">月曜〜日曜 · 途中終了した分も含む</p>
  </section>
  ${entries.length ? `<table class="data-table history-table" aria-labelledby="history-title">
    <thead><tr><th scope="col">メニュー・日時</th><th scope="col">運動時間</th><th scope="col">結果</th></tr></thead>
    <tbody>${entries.map(entry => {
      const hadPain = entry.results.some(res => res.status === 'pain');
      return `<tr><th scope="row">
      <button type="button" class="move-name" data-action="history-detail" data-value="${escape(entry.id)}" aria-haspopup="dialog" aria-describedby="history-date-${escape(entry.id)}">${escape(entry.name)}</button>
      <time class="subtle history-meta" id="history-date-${escape(entry.id)}" datetime="${escape(entry.date)}">${formatDate(entry.date)}</time></th>
      <td>${humanTime(entry.active)}</td>
      <td>${entry.ended ? '途中終了' : '終了'}${hadPain ? ' <span class="badge pain-badge">痛み停止あり</span>' : ''}${entry.rating ? `<span class="subtle history-meta">${ratingLabels[entry.rating]}</span>` : ''}</td></tr>`;
    }).join('')}
    </tbody></table>` : '<div class="empty"><p>トレーニングの記録はまだありません。</p><a class="btn" href="#plan">メニュー作成へ</a></div>'}</div></section>`;
}

function historyDetail(id) {
  const entry = data.history.find(item=>item.id===id);
  if (!entry) return;
  openDialog(`<header class="preview-head">
    <div><h2 tabindex="-1" autofocus>${escape(entry.name)}</h2><p class="subtle">${formatDate(entry.date)}</p></div>
    ${button('閉じる','close','small')}
    </header>
    <p>運動 ${humanTime(entry.active)} · ${entry.ended ? '途中終了' : '終了'}${entry.rating ? ' · '+ratingLabels[entry.rating] : ''}</p>
    <h3>種目別の記録（${entry.results.length}件）</h3>
    ${entry.results.length ? `<ul class="history-results">${entry.results.map(res => `<li>${escape(exercises[res.row.id].name)} · ${statusLabels[res.status]}${res.rating ? ' · '+ratingLabels[res.rating] : ''} <span class="subtle">（予定 ${duration(res.row)}）</span></li>`).join('')}</ul>` : '<p class="subtle">種目別の記録はありません。</p>'}
    <div class="actions end">${button('この履歴を削除','delete-history-dialog','danger',entry.id)}</div>`);
}

function voiceStatus() {
  return voiceAvailable() ? '端末の日本語音声を使います。' : '端末内の日本語音声を利用できない場合は、合図音と画面表示で案内します。';
}

function renderSettings() {
  const s = data.settings;
  app.innerHTML = `<section class="page"><div class="page-head"><h1>設定</h1></div><div class="stack">
  <section class="panel stack"><h2>運動の条件</h2>
    <fieldset><legend>使える道具</legend><div class="chips">${choices(gear,s.gear,'gear')}</div></fieldset>
    <fieldset><legend>ふだんの強度</legend><div class="chips">${levels.map((item,i) => checkbox(i,item,s.level===i,'level','radio')).join('')}</div>
    <p class="subtle">筋トレの開始目安は入門4回・軽め6回・標準8回。左右で行う種目は片側ごとの回数です。バンドの抵抗や動かす範囲によって、同じ回数でもきつさが変わります。</p></fieldset>
    <fieldset><legend>負荷を避けたい部位</legend><div class="chips">${choices(zones,s.blocked,'blocked')}</div></fieldset>
    <div><h3 class="field-label">今後も除外する種目</h3>${s.excluded.length ? `<div class="actions">${s.excluded.map(id => button(escape(exercises[id].name)+'の除外を解除','allow','small',id)).join('')}</div>` : '<p class="subtle">除外した種目はありません。</p>'}</div>
    ${Object.keys(s.adjustments).length ? '<div>'+button('種目ごとの負荷調整をリセット','reset-adjust')+'</div>' : ''}
  </section>
  <section class="panel stack"><h2>音声と合図</h2>
    <label><input type="checkbox" name="voice" ${s.voice ? 'checked' : ''}> 音声ガイドと合図音を使う</label>
    <label>音量 <input type="range" name="volume" min="0" max="100" value="${s.volume}"> <output id="volume-label">${s.volume}%</output></label>
    <p class="subtle" id="voice-info">${voiceStatus()}</p><div>${button('音声を試す','test-voice')}</div>
  </section>
  <section class="panel stack"><h2>バックアップ</h2>
    <p class="subtle">履歴・設定・保存メニューをJSONでまとめて保存します。復元すると、このブラウザのworkitデータが置き換わります。</p>
    <div class="actions">${button('JSONで保存','export')}${button('JSONから復元','import')}<input id="import-file" type="file" accept=".json,application/json" hidden></div>
  </section></div></section>`;
}

const safetyContent = `<p>体調と足元を確認し、軽い強度から始めましょう。伸ばす動きは痛みが出る手前で止め、反動をつけず、息を止めずに行います。</p>
<ul><li>運動できる広さを確保し、踏み台は低く安定したものを使います。バンドは使う前に傷や劣化がないか確かめてください。</li>
<li>胸の痛み、めまい、強い息切れ、強い痛みなどの異常を感じたら、すぐに運動を中止してください。</li>
<li>けがや持病があり、運動を始めてよいか判断がつかない場合は、事前に医療専門職に相談してください。</li></ul>`;

function renderSafety() {
  app.innerHTML = `<section class="page"><div class="page-head"><h1>運動前の確認・出典</h1></div><article class="panel readable">
    ${safetyContent}<h2>ウォームアップとクールダウン</h2>
    <p>準備運動は軽い足踏みなどから始め、本編で使う関節を小さく動かします。整理運動は徐々にペースを落とし、姿勢や道具の条件が合えば軽いストレッチを入れます。短時間・低強度の室内メニューや、床の姿勢に限定したメニューでは時間を調整します。</p>
    <h2>リハビリ資料・ヨガの種目</h2>
    <p>リハビリ資料は動作を確認するために使っています。治療中は担当の医師や理学療法士の指示を優先してください。ヨガは呼吸を止めず、関節を強く押し込まずに行い、姿勢を保ちづらいときはスキップできます。</p>
    <h2>強度の決め方</h2>
    <p>準備運動は会話できる軽いペースから始めます。筋トレは無理なく続けられる回数から始め、フォームと運動後のきつさを見て徐々に調整します。ストレッチは軽い張りを目安にします。表示する回数・秒数は workit の開始設定です。</p>
    <h2>参考資料</h2><ul>
    <li>${sourceLink('jpStrength')}</li><li>${sourceLink('cdc')}</li><li>${sourceLink('yogaSafety')}</li>
    <li>${sourceLink('nhsWarm')}</li><li>${sourceLink('nhsStretch')}</li><li>${sourceLink('nhsCool')}</li>
    <li><a href="https://kennet.mhlw.go.jp/information/information/exercise/s-00-008.html" target="_blank" rel="noopener noreferrer">厚生労働省「身体活動・運動を安全に行うためのポイント」</a></li>
    <li><a href="https://www.heart.org/en/healthy-living/exercise-and-physical-activity/fitness-basics/warm-up-cool-down" target="_blank" rel="noopener noreferrer">American Heart Association「Warm Up, Cool Down」</a></li>
    <li><a href="https://www.cuh.nhs.uk/patient-information/hip-strengthening-exercises/" target="_blank" rel="noopener noreferrer">Cambridge University Hospitals「Hip strengthening exercises」</a></li>
    <li><a href="https://www.nhs.uk/live-well/exercise/strength-exercises/" target="_blank" rel="noopener noreferrer">NHS「Strength exercises」</a></li>
    </ul></article></section>`;
}

function syncWakeLock() {
  if (session && !session.paused && session.phase !== 'pain' && !document.hidden) requestWakeLock();
  else releaseWakeLock();
}

function renderGuide(focus=false) {
  if (!session) return;
  syncWakeLock();
  const guide = session;
  const item = guide.exercise;
  const next = guide.plan.rows[guide.index+1];
  const nextItem = next && exercises[next.id];
  const nextSet = next && setLabels(guide.plan.rows)[guide.index+1];
  const preview = ['preview','rest','waiting'].includes(guide.phase);
  const resting = guide.phase==='rest';
  const switching = guide.phase==='switch';
  const pain = guide.phase==='pain';
  const exerciseName = escape(item.name) + (guide.setLabel ? ` · ${guide.setLabel}` : '');
  const stage = {
    preview:'最初の種目', rest:'休憩中', waiting:'休憩終了',
    switch:'反対側に切り替え', work:'運動中', pain:'痛みで停止中'
  }[guide.phase];
  const banner = guide.paused ? `一時停止中 · ${stage}` : stage;
  const sideBadge = item.sides && (guide.phase==='work' || switching)
    ? `<span class="side-pill">${switching ? '次は 2側目（反対側）' : guide.firstSide ? '1側目（片側）' : '2側目（反対側）'}</span>`
    : '';
  const step = `${guide.index}:${guide.phase}`;
  const moved = app.querySelector('.guide-grid')?.dataset.step!==step;

  let primary = '';
  let secondary = '';
  if (pain) primary = button('トレーニングを終了','guide-end','danger');
  else if (guide.paused) primary = button('再開','resume','primary');
  else if (guide.phase==='preview' && !guide.known) primary = button('動きを確認して開始','ack-begin','primary');
  else if (preview && !guide.known) primary = button('動きがわかった','ack','primary');
  else if (preview && guide.isMain && !guide.warmed) primary = button('準備運動を済ませた','confirm-warm','primary');
  else if (preview && guide.needsPreparation) primary = button('準備できた','guide-ready','primary');
  else if (guide.phase==='preview') primary = button('運動を開始','begin','primary');
  else if (resting) primary = button('今すぐ開始','skip-rest','primary');
  else if (guide.phase==='work' && guide.row.reps) primary = button(guide.firstSide ? '片側を終えた' : '完了','done','primary');

  if (!pain && !guide.paused && resting) {
    secondary = button('休憩 +15秒','extend-rest','',15,guide.limit>=180 ? 'disabled' : '');
  }

  const remainingAfterPain = pain ? guide.remainingAfterPain() : [];
  const cooldownAfterPain = pain && item.type !== 'cool' ? guide.remainingAfterPain({cooldownOnly:true}) : [];
  const fixedControls = pain
    ? primary
      + (cooldownAfterPain.length ? button('無理せずクールダウンへ','pain-cooldown') : '')
      + (remainingAfterPain.length ? button('症状が落ち着いたので次の種目へ','pain-skip') : '')
    : `<div class="guide-action-row">${primary}${secondary}
        ${guide.paused ? '' : button('一時停止','pause',primary ? '' : 'primary')}</div>
      <div class="guide-action-row">
        ${button('スキップ','skip-dialog','','','aria-haspopup="dialog"')}
        ${button('痛みで停止','guide-pain','danger')}</div>`;

  const statusClasses = [
    'guide-status',
    resting ? 'is-rest' : '',
    switching ? 'is-switch' : '',
    guide.paused ? 'is-paused' : '',
    pain ? 'is-pain' : ''
  ].filter(Boolean).join(' ');
  const prepText = preview && guide.needsPreparation
    ? `<p class="guide-prep"><strong>次の準備：</strong>${escape(guide.preparationDetails.join(' / '))}。できたら「準備できた」を押してください。</p>`
    : '';
  const targetText = !pain && evidence[item.id]?.target
    ? `<p class="guide-target"><strong>意識する部位</strong>${escape(evidence[item.id].target)}</p>`
    : '';
  const cueText = !pain
    ? `<p class="guide-cue"><strong>フォームの要点</strong>${escape(item.cue)}</p>`
    : '';

  app.innerHTML = `<header class="guide-head"><h1>${guide.phaseLabel} <span>${guide.index+1} / ${guide.plan.rows.length}</span></h1><div class="inline">
    ${document.fullscreenEnabled ? button(document.fullscreenElement ? '全画面を閉じる' : '全画面','fullscreen','small','',`aria-pressed="${Boolean(document.fullscreenElement)}"`) : ''}
    ${button('終了','guide-end-dialog','small')}</div></header>
    <progress class="progress" value="${guide.index}" max="${guide.plan.rows.length}" aria-label="トレーニングの進行"></progress>
    <div class="guide-grid" data-step="${step}">
      <section class="${statusClasses}" aria-labelledby="guide-stage">
        <div class="guide-stage-row"><p class="mini" id="guide-stage" tabindex="-1">${banner}</p>${sideBadge}</div>
        <h2>${resting || guide.phase==='waiting' ? '<span class="next-prefix">次は </span>' : ''}${exerciseName}</h2>
        <p class="subtle">${details(item)} · ${duration(guide.row)}</p>
        ${guide.isTiming ? `<div class="scores"><span class="clock" id="count" role="timer"></span><span id="count-caption">${resting ? '休憩の残り時間' : ''}</span></div>
        <div class="step-meter" aria-hidden="true"><span id="step-bar"></span></div>` : ''}
        ${pain ? '<p class="alert">運動を止めてください。強い痛み、胸の痛み、めまいなどがある場合は、セッションを終了してください。続行する場合、この種目の残りセットや反対側は自動的にスキップします。</p>' : ''}
        ${preview && guide.isMain && !guide.warmed ? '<p class="alert">本編へ進む前に準備運動を済ませてください。</p>' : ''}
        ${prepText}
        ${targetText}
        ${cueText}
        ${!pain && !preview && next ? `<div class="guide-next"><span class="mini">次の種目</span>
          <p>${escape(nextItem.name)}${nextSet ? ` · ${nextSet}` : ''}</p>
          <span class="subtle">休憩 ${next.rest}秒${item.pose!==nextItem.pose ? ` · ${libraryPoses[nextItem.pose]}へ` : ''}</span>
        </div>` : ''}
      </section>
      ${pain ? '' : diagram(item,item.sides && !guide.firstSide)}
      ${pain ? '' : `<section class="guide-copy" aria-label="動き方">
        <h3>動き方</h3>
        ${description(item,{compact:true,hideCue:true})}
      </section>`}
    </div>
    <div class="guide-actions" role="group" aria-label="運動中の操作"><div>${fixedControls}</div></div>`;
  initDiagrams(app);
  updateClock();
  if (moved) window.scrollTo(0,0);
  if (focus) document.querySelector('#guide-stage').focus({preventScroll:true});
}

function skipDialog() {
  if (!session) return;
  session.pause();
  const resting = session.phase === 'rest';
  openDialog(`<h2>${resting ? '休憩をスキップ' : '種目をスキップ'}</h2>
    <p>${escape(session.exercise.name)}${resting ? 'までの休憩中です。' : 'を実施せずに進みます。'}
      閉じると一時停止したまま戻ります。</p>
    <div class="actions skip-choices">
      ${resting ? button('休憩だけ飛ばす','skip-rest','primary') : ''}
      ${button(resting ? '次の種目を飛ばす' : 'この種目を飛ばす','skip-exercise',resting ? '' : 'primary')}
      ${button('この種目を今後も除外','exclude-exercise','danger')}
    </div>
    <div class="actions end">${button('戻る','close','','','autofocus')}</div>`);
}

function updateClock() {
  const count = document.querySelector('#count');
  if (!count || !session) return;
  const caption = document.querySelector('#count-caption');
  const bar = document.querySelector('#step-bar');
  const inWork = session.phase === 'work';
  const split = session.exercise.sides;
  const side = split ? session.firstSide ? '片側 · ' : '反対側 · ' : '';
  if (inWork && session.row.reps) {
    const total = session.row.reps / (split ? 2 : 1);
    const reps = Math.min(total, Math.floor(session.elapsed/repSeconds));
    count.textContent = `${reps} / ${total}`;
    caption.textContent = reps === total && !session.firstSide ? '終えたら「完了」' : side + '回数の目安（ゆっくり1回約4秒）';
    if (bar) bar.style.width = `${Math.min(100, (session.elapsed / Math.max(1, session.limit)) * 100)}%`;
  } else if (session.isTiming) {
    count.textContent = clock(Math.max(0,Math.ceil(session.limit-session.elapsed)));
    if (session.phase!=='rest') caption.textContent = inWork ? side + '運動の残り時間' : '切り替えの残り時間';
    if (bar) bar.style.width = `${Math.max(0, Math.min(100, ((session.limit - session.elapsed) / Math.max(1, session.limit)) * 100))}%`;
  } else {
    count.textContent = '';
    caption.textContent = '';
  }
}

function recommendations(entry) {
  const adjustments = [];
  const s = data.settings;
  const painIds = new Set();
  for (const result of entry.results) {
    if (result.status !== 'pain') continue;
    painIds.add(result.row.id);
    const partner = sidePartner(result.row.id);
    if (partner) painIds.add(partner);
  }
  const pain = painIds.size > 0;
  for (const id of painIds) {
    if (!s.excluded.includes(id)) {
      adjustments.push({kind:'exclude', key:id, checked:true, label:`${exercises[id].name}を今後のメニューから除外する（痛みで停止）`});
    }
  }
  const painZones = new Set();
  for (const id of painIds) {
    for (const zone of exercises[id].load) {
      if (!s.blocked.includes(zone)) painZones.add(zone);
    }
  }
  for (const zone of painZones) {
    adjustments.push({kind:'block', key:zone, checked:false, label:`「${zones[zone]}」を負荷を避ける部位に追加する（任意）`});
  }
  if (entry.rating === 'hard' && s.level > 0) {
    adjustments.push({key:'level',value:s.level-1,checked:true,label:`全体の強度を「${levels[s.level-1]}」へ`});
  }
  if (entry.rating === 'easy' && s.level < levels.length-1 && !entry.ended && !pain
    && entry.results.every(result => result.status === 'done' && result.rating !== 'hard')) {
    adjustments.push({key:'level',value:s.level+1,checked:true,label:`全体の強度を「${levels[s.level+1]}」へ`});
  }
  const ratings = new Map();
  for (const result of entry.results) {
    const item = exercises[result.row.id];
    if (result.status !== 'done' || !isMainType(item.type)) continue;
    if (result.rating === 'hard') ratings.set(item.id,'hard');
    else if (result.rating === 'easy' && !ratings.has(item.id)) ratings.set(item.id,'easy');
  }
  for (const id of painIds) ratings.delete(id);
  for (const [key,rating] of ratings) {
    if (rating === 'easy' && (pain || entry.ended || entry.rating === 'hard')) continue;
    const old = s.adjustments[key] || 0;
    const value = Math.max(-2,Math.min(2,old + (rating === 'easy' ? 1 : -1)));
    if (value !== old) adjustments.push({key,value,checked:true,label:exercises[key].name + (value < old ? 'の回数・時間を減らし、休憩を延ばす' : 'の回数・時間を少し増やす')});
  }
  const hasLoadChange = adjustments.some(item => item.kind !== 'exclude' && item.kind !== 'block');
  if (!hasLoadChange && entry.rating === 'hard' && s.level === 0) {
    for (const key of new Set(entry.results.filter(result => result.status === 'done'
      && isMainType(exercises[result.row.id].type)).map(result => result.row.id))) {
      const old = s.adjustments[key] || 0;
      if (old > -2) adjustments.push({key,value:old-1,checked:true,label:exercises[key].name+'の負荷を下げる'});
    }
  }
  if (!hasLoadChange && entry.rating === 'easy' && s.level === levels.length-1 && !entry.ended && !pain
    && entry.results.every(result => result.status === 'done' && result.rating !== 'hard')) {
    for (const key of new Set(entry.results.filter(result => result.status === 'done'
      && isMainType(exercises[result.row.id].type)).map(result => result.row.id))) {
      const old = s.adjustments[key] || 0;
      if (old < 2) adjustments.push({key,value:old+1,checked:true,label:exercises[key].name+'の回数・時間を少し増やす'});
    }
  }
  return adjustments;
}

const ratingHints = {easy:'まだ余裕がある', okay:'ちょうどいい負荷', hard:'かなりきつい'};

function ratingChips(value, key, label, {compact = false} = {}) {
  const items = Object.entries(ratingLabels).map(([id,text]) =>
    `<label class="choice"><input type="radio" name="${key}" value="${id}" ${id===value ? 'checked' : ''}><span>${text}${compact ? '' : `<small>${ratingHints[id]}</small>`}</span></label>`
  ).join('');
  if (compact) {
    return `<fieldset class="exercise-rating-row"><legend class="exercise-rating-name">${escape(label)}</legend><div class="rating-compact">${items}</div></fieldset>`;
  }
  return `<fieldset><legend>${escape(label)}</legend><div class="rating-choices">${items}</div></fieldset>`;
}

function renderSummary() {
  const entry = summary.entry;
  const completed = entry.results.filter(result=>result.status==='done').length;
  const skipped = entry.results.filter(result=>result.status==='skipped' || result.status==='excluded').length;
  const hadPain = entry.results.some(result=>result.status==='pain');
  const coachNote = hadPain ? ''
    : entry.rating === 'okay' ? 'ちょうどよい負荷で取り組めました。無理のないこのペースを継続しましょう。'
    : entry.rating === 'easy' ? '余裕をもって完了できました。下の提案を採用すると次回の強度を少し引き上げられます。'
    : entry.rating === 'hard' ? 'しっかり追い込めました。水分補給と休息を取り、次回は下の調整で無理のない負荷に整えましょう。'
    : '';
  app.innerHTML = `<section class="page"><div class="page-head"><h1>${entry.ended ? 'トレーニングを中断しました' : 'トレーニング終了'}</h1></div>
  <div class="stack"><section class="panel activity-overview">
    <h2>${escape(entry.name)}</h2>
    <dl class="activity-metrics">
      <div><dt>運動時間</dt><dd>${humanTime(entry.active)}</dd></div>
      <div><dt>完了したステップ</dt><dd>${completed} / ${entry.results.length}件</dd></div>
    </dl>
    <p class="subtle">${summary.persisted ? '履歴に記録しました' : 'ブラウザに履歴を保存できませんでした'}${skipped ? ` · スキップ ${skipped}件` : ''}</p>
  </section>
  ${hadPain ? '<p class="alert">痛みで停止した種目があります。強い痛み・腫れ・しびれが続く場合は運動を控え、医療機関や理学療法士にご相談ください。</p>' : ''}
  <section class="panel stack feedback"><h2>きつさの記録 <span class="subtle">1タップで記録・任意</span></h2>
    ${ratingChips(entry.rating,'rating','全体のきつさ')}
    ${coachNote ? `<p class="coach-note">${coachNote}</p>` : ''}
    ${completed ? `<details ${summary.expanded ? 'open' : ''}><summary>種目ごとのきつさ</summary>
      <div class="exercise-rating-list">${entry.results.map((result,index) => result.status === 'done'
        ? ratingChips(result.rating,'result-'+index,exercises[result.row.id].name,{compact:true})
        : '').join('')}</div></details>` : ''}
  </section>
  ${summary.proposals.length ? `<section class="panel stack"><h2>次回の負荷調整</h2>
    <p class="subtle">選んだ調整は、次に作るメニューに反映されます。</p>
    <fieldset class="chips"><legend>採用する調整</legend>${summary.proposals.map((proposal,index) => checkbox(index,proposal.label,proposal.checked ?? true,'proposal')).join('')}</fieldset>
    <div>${button('選んだ調整を採用する','apply-proposals','primary')}</div></section>` : ''}
  <div class="actions"><a class="btn primary" href="#plan">メニューに戻る</a><a class="btn" href="#history">履歴を見る</a></div></div></section>`;
}

function requestGuideExit(destination) {
  session.pause();
  if (dialog.open) dialog.close();
  confirmDialog('トレーニングを終了して移動しますか？',
    'ここまでの実施内容が履歴に残ります。キャンセルすると現在の画面に留まります。',
    'leave-guide',destination,'終了して移動');
}

function route(event) {
  const page = location.hash.slice(1);
  if (page!=='guide' && session) {
    history.replaceState(null,'','#guide');
    requestGuideExit(page || 'plan');
    return;
  }
  if (dialog.open) dialog.close();
  if (event?.type === 'hashchange' && !notice.hasAttribute('data-keep-on-navigation')) notice.hidden = true;
  document.body.classList.toggle('guide-active',page==='guide' && Boolean(session));
  document.querySelectorAll('.top nav a').forEach(link => {
    if (link.hash === (['library','saved','history','settings'].includes(page) ? location.hash : page && page !== 'plan' ? '' : '#plan')) {
      link.setAttribute('aria-current','page');
    } else link.removeAttribute('aria-current');
  });
  switch (page) {
    case 'library': renderLibrary(); break;
    case 'saved': renderSaved(); break;
    case 'history': renderHistory(); break;
    case 'settings': renderSettings(); break;
    case 'safety': renderSafety(); break;
    case 'guide': if (session) renderGuide(true); else go('plan'); break;
    case 'summary': if (summary) renderSummary(); else go('history'); break;
    default: renderPlan(); break;
  }
  if (event?.type === 'hashchange' && page !== 'guide') {
    window.scrollTo(0,0);
    const heading = app.querySelector('h1');
    heading?.setAttribute('tabindex','-1');
    heading?.focus({preventScroll:true});
  }
}

function go(page) {
  if (location.hash === '#'+page) route();
  else location.hash = page;
}

function startSession() {
  if (session || !validPlan()) return;
  dialog.close();
  unlockSound();
  const snapshot = structuredClone(plan);
  session = new Guide(snapshot,data.settings,{
    save,
    render:full => { if (full) renderGuide(true); else updateClock(); },
    finish:entry => {
      if (guideFullscreen && document.fullscreenElement) document.exitFullscreen().catch(()=>{});
      guideFullscreen = false;
      releaseWakeLock();
      session = null;
      if (!entry.results.length) {
        summary = null;
        if (location.hash === '#guide') go('plan');
        return;
      }
      data.history.push(entry);
      summary = {entry,proposals:recommendations(entry),expanded:false,persisted:save()};
      if (location.hash === '#guide') go('summary');
    }
  });
  go('guide');
}

function replaceDialog(index) {
  const current = plan.rows[index];
  const currentItem = exercises[current.id];
  const partnerId = sidePartner(current.id);
  const isPaired = Boolean(partnerId && plan.rows.some((row, i) => i !== index && row.id === partnerId));
  const swapOptions = {...plan.options};
  delete swapOptions.level;
  delete swapOptions.gear;
  const swaps = alternatives(plan.rows,index,swapOptions,data.settings);
  openDialog(`<h2>種目を差し替える</h2>
    <p class="replace-current">現在：<strong>${escape(currentItem.name)}</strong>（${escape(evidence[current.id].target)} · ${levels[currentItem.level]} · ${libraryPoses[currentItem.pose]}）</p>
    ${isPaired ? '<p class="subtle">左右の種目をセットで差し替えます。</p>' : ''}<div class="stack">
    ${swaps.length ? swaps.map(row => {
      const item = exercises[row.id];
      const pairNote = sidePartner(row.id) ? '（左右セット）' : '';
      return `<div class="list-card"><div><strong>${escape(item.name)}${pairNote}</strong>
      <p class="subtle">${exerciseTypes[item.type]} · ${levels[item.level]} · ${escape(evidence[row.id].target)} · ${details(item)} · ${duration(row)}</p>
      <p class="replace-summary">${escape(item.steps[0])}</p></div>
      <div>${button('この種目に変更','swap','small',`${index}:${row.id}`,`aria-label="${escape(item.name)}${pairNote}に変更"`)}</div></div>`;
    }).join('') : '<p>現在の姿勢・道具・負荷の条件に合う差し替え候補がありません。</p>'}</div>
    <div class="actions end">${button('閉じる','close')}</div>`);
}

function download() {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'workit-backup.json';
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url),1000);
}

let pendingImport;
app.addEventListener('change',async event => {
  const input = event.target;
  if (input.closest('#library-filters')) {
    if (input.name !== 'query') readLibraryFilters(input.form);
    return;
  }
  if (input.closest('#plan-form')) {
    const form = new FormData(input.form);
    const goal = form.get('goal') || 'custom';
    const types = goal !== 'custom' && goals[goal]?.types ? [...goals[goal].types] : form.getAll('type');
    options = {goal, types, minutes:Number(form.get('minutes')), poses:form.getAll('pose'), noJump:form.has('noJump')};
    if (input.name === 'plan-level') {
      data.settings.level = Number(form.get('plan-level'));
      save();
    } else if (input.name === 'plan-gear') {
      data.settings.gear = form.getAll('plan-gear');
      save();
    } else if (input.name === 'plan-blocked') {
      data.settings.blocked = form.getAll('plan-blocked');
      save();
    }
    const customField = document.querySelector('#custom-types-field');
    if (customField) {
      customField.hidden = goal !== 'custom';
      if (input.name === 'goal' && goal === 'custom' && !form.getAll('type').length) {
        options.types = ['strength','stretch'];
        customField.querySelectorAll('input[name="type"]').forEach(box => {
          box.checked = options.types.includes(box.value);
        });
      }
    }
    const goalSummary = document.querySelector('#goal-summary');
    if (goalSummary && goals[goal]) goalSummary.textContent = goals[goal].summary;
    const levelSummary = document.querySelector('#level-summary');
    if (levelSummary) levelSummary.textContent = levelGuides[data.settings.level];
    failedOptions = null;
    planSuggestions = [];
    document.querySelector('#pose-summary').textContent = constraintsSummary();
    const selection = document.querySelector('#plan-selection');
    if (selection) selection.textContent = selectionSummary();
    const result = document.querySelector('#plan-result');
    const showRoutine = result.querySelector('.routine-details')?.open;
    result.hidden = !plan;
    result.classList.toggle('panel',Boolean(plan));
    result.innerHTML = planResult(showRoutine);
    return;
  }
  if (input.id === 'import-file' && input.files[0]) {
    const file = input.files[0];
    input.value = '';
    try {
      pendingImport = validate(JSON.parse(await file.text()));
      confirmDialog('バックアップを復元する',`保存メニュー${pendingImport.saved.length}件、履歴${pendingImport.history.length}件と設定を復元します。このブラウザの現在のデータが置き換わります。`,'restore','','復元する');
    } catch { snackbar('復元できませんでした。workit で保存したJSONファイルを選んでください。'); }
  } else if (['gear','blocked'].includes(input.name)) {
    const list = data.settings[input.name];
    data.settings[input.name] = input.checked ? [...new Set([...list,input.value])] : list.filter(key => key!==input.value);
    save();
  } else if (['level','voice','volume'].includes(input.name)) {
    data.settings[input.name] = input.name === 'voice' ? input.checked : Number(input.value);
    if (input.name === 'voice' && !input.checked) silence();
    save();
  } else if (summary && (input.name === 'rating' || input.name.startsWith('result-'))) {
    if (input.name === 'rating') summary.entry.rating = input.value;
    else {
      summary.entry.results[Number(input.name.slice(7))].rating = input.value;
    }
    summary.expanded = app.querySelector('details')?.open;
    summary.proposals = recommendations(summary.entry);
    summary.persisted = save();
    renderSummary();
    app.querySelector(`input[name="${input.name}"][value="${input.value}"]`)?.focus();
  }
});
app.addEventListener('input',event => {
  if (event.target.name==='query' && event.target.closest('#library-filters')) readLibraryFilters(event.target.form);
  if (event.target.name === 'volume') document.querySelector('#volume-label').textContent = event.target.value+'%';
});

function setGeneratedPlan(next,rows,{showRoutine = false} = {}) {
  options = structuredClone(next);
  failedOptions = rows ? null : structuredClone(options);
  plan = rows ? {name:planGoalLabel(options)+'メニュー',options:structuredClone(options),rows} : null;
  planSettingsKey = generationSettings();
  renderPlan({showRoutine});
  focusPlanResult();
}

function generateFromOptions(opts) {
  const {recentIds} = recentTrainingContext(data.history);
  return generate(recentIds.length ? {...opts, recentIds} : opts, data.settings);
}

document.addEventListener('submit',event => {
  if (event.target.id==='library-filters') {
    event.preventDefault();
    readLibraryFilters(event.target);
    return;
  }
  if (event.target.id !== 'plan-form' && event.target.id !== 'save-form') return;
  event.preventDefault();
  if (event.target.id === 'save-form') {
    const name = new FormData(event.target).get('name').trim();
    if (!name) return;
    data.saved.push({...structuredClone(plan),name,id:crypto.randomUUID()});
    plan.name = name;
    if (save()) snackbar('メニューを保存しました。');
    dialog.close();
    renderPlan({showRoutine:app.querySelector('.routine-details')?.open});
    focusPlanResult();
    return;
  }
  const rows = generateFromOptions(options);
  setGeneratedPlan(options,rows);
});

document.addEventListener('click',event => {
  const link = event.target.closest('a[href^="#"]');
  if (session && link && link.hash!=='#guide' && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
    event.preventDefault();
    requestGuideExit(link.hash.slice(1));
    return;
  }
  const target = event.target.closest('[data-action]');
  if (!target) return;
  const {action,value} = target.dataset;
  const s = data.settings;
  switch (action) {
    case 'reset-library':
      libraryFilters = {...defaultLibraryFilters};
      renderLibrary();
      document.querySelector('#library-filters input').focus();
      break;
    case 'fullscreen': toggleFullscreen(); break;
    case 'close': dialog.close(); break;
    case 'pick-goal': {
      if (!Object.hasOwn(goals, value)) break;
      const types = goals[value].types ? [...goals[value].types] : selectedTrainingTypes(options);
      const next = {...options, goal: value, types};
      const rows = generateFromOptions(next);
      setGeneratedPlan(next, rows);
      break;
    }
    case 'regenerate': {
      const showRoutine = Boolean(app.querySelector('.routine-details')?.open);
      const rows = generateFromOptions(options);
      setGeneratedPlan(options, rows, {showRoutine});
      break;
    }
    case 'apply-gear-fix': {
      const fix = gearFixes[Number(value)];
      if (!fix) break;
      const showRoutine = Boolean(app.querySelector('.routine-details')?.open);
      const next = structuredClone(options);
      if (fix.kind === 'level') {
        data.settings.level = fix.level;
        save();
      } else if (fix.kind === 'pose') {
        next.poses = [...new Set([...next.poses, ...fix.poses.filter(p => Object.hasOwn(selectablePoses, p))])];
      }
      const rows = generateFromOptions(next);
      setGeneratedPlan(next, rows, {showRoutine});
      break;
    }
    case 'apply-plan-suggestion': {
      const suggestion = planSuggestions[Number(value)];
      if (suggestion) {
        setGeneratedPlan(suggestion.options,suggestion.rows);
      }
      break;
    }
    case 'preview':
    case 'preview-library': {
      const item = action==='preview-library' ? libraryExercise(value) : exercises[value];
      const type = action==='preview-library' ? trainingTypes[item.type] : exerciseTypes[item.type];
      const unavailable = action==='preview-library'
        ? unavailableReason(item, data.settings, {type: libraryFilters.type, noJump: libraryFilters.noJump})
        : '';
      openDialog(`<header class="preview-head">
        <div><h2 tabindex="-1" autofocus>${escape(item.name)}</h2><p class="subtle">${[type,details(item),levels[item.level]].filter(Boolean).join(' · ')}</p></div>
        ${button('閉じる','close','small')}
        </header>${unavailable ? `<p class="alert">現在の設定ではメニューに含まれません（${escape(unavailable)}）。<a href="#settings">設定を確認</a></p>` : ''}${diagram(item)}${description(item)}`,{dismissOnBackdrop:action==='preview-library'});
      initDiagrams(dialog);
      break;
    }
    case 'diagram': {
      const figure = target.closest('.diagram');
      setDiagramFrame(figure.querySelector('canvas'),value);
      figure.querySelectorAll('[data-action=diagram]').forEach(control =>
        control.setAttribute('aria-pressed',String(control === target)));
      break;
    }
    case 'replace': replaceDialog(Number(value)); break;
    case 'swap': {
      const [index,id] = value.split(':');
      const swapOptions = {...plan.options};
      delete swapOptions.level;
      delete swapOptions.gear;
      const row = alternatives(plan.rows,Number(index),swapOptions,s).find(row => row.id===id);
      if (row) plan.rows = replaceRow(plan.rows,Number(index),row,swapOptions,s);
      dialog.close();
      renderPlan({showRoutine:true});
      (app.querySelector(`[data-action="preview"][data-value="${id}"]`) ?? app.querySelector('.routine-details summary'))?.focus();
      break;
    }
    case 'save-dialog':
      if (!validPlan()) { snackbar('姿勢・道具・部位の条件に合うメニューに作り直してください。'); break; }
      openDialog(`<h2>メニューを保存する</h2><form id="save-form" class="stack"><label>メニュー名<input type="text" name="name" maxlength="60" required pattern=".*\\S.*" title="1文字以上入力してください" value="${escape(plan.name)}"></label>
        <div class="actions end">${button('キャンセル','close')}<button class="btn primary" type="submit">保存</button></div></form>`);
      break;
    case 'open-plan': {
      const entry = data.saved.find(item => item.id===value);
      if (!entry) break;
      plan = structuredClone(entry);
      plan.rows = arrangePhasePostures(plan.rows);
      planSettingsKey = generationSettings();
      const restoredGoal = selectedGoal(plan.options) ?? 'custom';
      options = {
        goal: restoredGoal,
        types: selectedTrainingTypes(plan.options),
        minutes: plan.options.minutes,
        poses: plan.options.poses.filter(pose => Object.hasOwn(selectablePoses,pose)),
        ...(plan.options.noJump === undefined ? {} : {noJump: plan.options.noJump})
      };
      failedOptions = null;
      go('plan');
      break;
    }
    case 'delete-plan-dialog': confirmDialog('保存メニューを削除する','このメニューを一覧から削除します。','delete-plan',value,'削除する'); break;
    case 'history-detail': historyDetail(value); break;
    case 'delete-history-dialog':
      dialog.close();
      confirmDialog('履歴を削除する','このトレーニングの記録を削除します。','delete-history',value,'削除する');
      break;
    case 'delete-plan':
    case 'delete-history': {
      const key = action === 'delete-plan' ? 'saved' : 'history';
      data[key] = data[key].filter(item => item.id!==value);
      save();
      dialog.close();
      route();
      if (action==='delete-history') document.querySelector('#history-title')?.focus();
      break;
    }
    case 'start-dialog': {
      if (!validPlan()) { snackbar('姿勢・道具・部位の条件に合うメニューに作り直してください。'); break; }
      const prep = planPrepSummary(plan.rows);
      const gearText = prep.gear.length ? prep.gear.map(key => gear[key]).join('・') : '道具なし（自重のみ）';
      const spaceText = prep.needsFloor ? '床に横になれるスペース（ヨガマット等があると安心）' : '立って動けるスペース（マット不要）';
      const voiceText = s.voice && s.volume > 0 ? 'オン（画面と音声・合図音で案内）' : 'オフ（画面表示のみで進行）';
      openDialog(`<h2>運動を始める前に</h2><p>体調・足元を確認しましょう。胸の痛み、めまい、強い痛みを感じたらすぐに中止してください。</p>
        <dl class="prep-checklist" aria-label="今回の準備">
          <div><dt>所要時間</dt><dd>約${humanTime(estimate(plan.rows))}</dd></div>
          <div><dt>使う道具</dt><dd>${escape(gearText)}</dd></div>
          <div><dt>スペース</dt><dd>${escape(spaceText)}</dd></div>
          <div><dt>音声案内</dt><dd>${escape(voiceText)}</dd></div>
        </dl>
        ${s.known.length ? '' : `<details open><summary>運動中の注意</summary>${safetyContent}</details>`}
        <div class="actions end">${button('戻る','close')}${button('確認してガイドを開く','start','primary')}</div>`);
      break;
    }
    case 'start': startSession(); break;
    case 'ack': session?.acknowledge(); break;
    case 'ack-begin': session?.acknowledgeAndBegin(); break;
    case 'begin': session?.begin(); break;
    case 'guide-ready': session?.confirmPreparation(); break;
    case 'extend-rest':
      if (session?.extendRest(Number(value) || 15)) snackbar('休憩を15秒延ばしました。');
      break;
    case 'pause': session?.pause(); break;
    case 'resume': session?.resume(); break;
    case 'done': session?.complete(); break;
    case 'confirm-warm':
      if (session) {
        session.warmed = true;
        if (session.phase === 'waiting' && session.canBegin) session.begin();
        else renderGuide(true);
      }
      break;
    case 'skip-dialog': skipDialog(); break;
    case 'skip-rest':
      dialog.close();
      session?.skipRest();
      break;
    case 'skip-exercise':
      dialog.close();
      session?.advance('skipped');
      break;
    case 'exclude-exercise': {
      dialog.close();
      if (!session) break;
      const id = session.row.id;
      const partner = sidePartner(id);
      const removeIds = new Set(partner ? [id, partner] : [id]);
      for (const removeId of removeIds) {
        if (!s.excluded.includes(removeId)) s.excluded.push(removeId);
      }
      session.plan.rows = session.plan.rows.filter((row,index)=>index<=session.index || !removeIds.has(row.id));
      save();
      session.advance('excluded');
      break;
    }
    case 'guide-pain': session?.pain(); break;
    case 'allow':
      s.excluded = s.excluded.filter(id => id!==value);
      save();
      renderSettings();
      break;
    case 'reset-adjust':
      s.adjustments = {};
      save();
      renderSettings();
      break;
    case 'pain-skip': {
      const outcome = session?.continueAfterPain();
      if (outcome?.removedCount) snackbar('同じ種目の残りセット・反対側を安全のためスキップしました。');
      break;
    }
    case 'pain-cooldown':
      session?.continueAfterPain({cooldownOnly:true});
      snackbar('本編を切り上げ、クールダウンへ進みます。');
      break;
    case 'guide-end-dialog':
      session?.pause();
      confirmDialog('トレーニングを終了する','ここまでの実施内容が履歴に残ります。「キャンセル」のあとで再開できます。','guide-end','','終了する');
      break;
    case 'leave-guide':
      if (dialog.open) dialog.close();
      if (session) {
        location.hash = value || 'plan';
        session.finish(true);
      }
      break;
    case 'guide-end':
      if (dialog.open) dialog.close();
      session?.finish(true);
      break;
    case 'apply-proposals':
      document.querySelectorAll('input[name=proposal]:checked').forEach(input => {
        const proposal = summary.proposals[Number(input.value)];
        if (proposal.kind === 'exclude') {
          if (!s.excluded.includes(proposal.key)) s.excluded.push(proposal.key);
        } else if (proposal.kind === 'block') {
          if (!s.blocked.includes(proposal.key)) s.blocked.push(proposal.key);
        } else if (proposal.key === 'level') s.level = proposal.value;
        else s.adjustments[proposal.key] = proposal.value;
      });
      summary.proposals = [];
      summary.persisted = save();
      if (summary.persisted) snackbar('次回の条件と負荷に反映しました。');
      renderSummary();
      app.querySelector('.feedback input')?.focus();
      break;
    case 'test-voice':
      unlockSound();
      silence();
      announce('ワークイットの音声ガイドです。',s,660);
      break;
    case 'export': download(); break;
    case 'import': document.querySelector('#import-file').click(); break;
    case 'restore':
      try {
        localStorage.setItem(storageKey,JSON.stringify(pendingImport));
        data = pendingImport;
        plan = null;
        summary = null;
        failedOptions = null;
        snackbar('バックアップを復元しました。');
      } catch { snackbar('ブラウザに保存できなかったため、復元を中止しました。'); }
      pendingImport = null;
      dialog.close();
      route();
      break;
  }
});

window.addEventListener('hashchange',route);
async function toggleFullscreen() {
  if (!session) return;
  const currentSession = session;
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else {
      await document.documentElement.requestFullscreen();
      if (session!==currentSession && document.fullscreenElement) await document.exitFullscreen();
      else guideFullscreen = Boolean(document.fullscreenElement);
    }
  } catch { snackbar('全画面表示を利用できません。ブラウザのウィンドウを広げてご利用ください。'); }
}
document.addEventListener('fullscreenchange',()=> {
  if (!document.fullscreenElement) guideFullscreen = false;
  document.querySelectorAll('[data-action="fullscreen"]').forEach(control=> {
    control.textContent = document.fullscreenElement ? '全画面を閉じる' : '全画面';
    control.setAttribute('aria-pressed',String(Boolean(document.fullscreenElement)));
  });
});
document.addEventListener('visibilitychange',() => {
  if (document.hidden) session?.pause();
  syncWakeLock();
});
document.addEventListener('keydown',event => {
  if (!session || dialog.open || event.repeat || event.altKey || event.ctrlKey || event.metaKey
    || event.target.closest('button,a,input,select,textarea,summary')) return;
  if (event.code === 'Space' && session.phase !== 'pain') {
    event.preventDefault();
    if (session.paused) session.resume();
    else session.pause();
  }
  if (event.code==='KeyF' && document.fullscreenEnabled) {
    event.preventDefault();
    toggleFullscreen();
  }
});
window.speechSynthesis?.addEventListener('voiceschanged',() => {
  const info = document.querySelector('#voice-info');
  if (info) info.textContent = voiceStatus();
});
route();
if (loadError) snackbar('以前のデータを読み込めませんでした。バックアップがあれば設定から復元できます。');
