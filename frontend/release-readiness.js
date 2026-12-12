import { noticeOption, readableNotices, selectedNotice } from './notices.js';
import { continueService } from './reader-service-state.js';
import { measureReader } from './reader-readiness-measurement.js';
import { readerWatchPlans, recordWatchReport } from './reader-watch-plan.js';
import { acceptedSmokeFor } from './release-smoke-records.js';

const release = document.querySelector('#readiness-release');
const run = document.querySelector('#readiness-run');
const result = document.querySelector('#readiness-result');
const metrics = document.querySelector('#readiness-metrics');
const preview = document.querySelector('#readiness-preview');
const enable = document.querySelector('#readiness-continue');
const action = document.querySelector('#readiness-action');
const watchPlan = document.querySelector('#readiness-watch-plan');
const watchStatus = document.querySelector('#readiness-watch-status');
const smoke = document.querySelector('#readiness-smoke');
const enableSmoke = document.querySelector('#readiness-continue-smoke');
let observation;
let watchReport;
let measuring = false;

function showReleases() {
  const current = release.value;
  const notices = readableNotices();
  release.replaceChildren(...notices.map(notice => {
    const option = noticeOption(notice);
    return new Option(option.label, option.value);
  }));
  if (notices.some(notice => noticeOption(notice).value === current)) release.value = current;
  run.disabled = measuring || !notices.length;
  if (!notices.length && !measuring) result.textContent = '先在编辑台正式发布一份读者简报。';
}

function showPlans() {
  const selected = watchPlan.value;
  const plans = readerWatchPlans();
  watchPlan.replaceChildren(new Option('普通就绪检查', ''), ...plans.map(plan =>
    new Option(`${plan.label} · ${plan.budgetMs} 毫秒`, plan.id)));
  if (plans.some(plan => plan.id === selected)) watchPlan.value = selected;
}

function showSmoke() {
  const selected = smoke.value;
  const notice = selectedNotice(release.value);
  const records = acceptedSmokeFor(notice);
  smoke.replaceChildren(new Option('选择可接手的冒烟验收', ''), ...records.map(record =>
    new Option(record.project + ' · ' + record.acceptedAt, record.id)));
  if (records.some(record => record.id === selected)) smoke.value = selected;
  enableSmoke.disabled = enable.disabled || !smoke.value;
}

smoke.addEventListener('change', showSmoke);

function showMetrics(observed) {
  const items = [
    ['文档响应', observed.documentStatus ?? '浏览器未提供'],
    ['入口脚本响应', observed.scriptStatus ?? '浏览器未提供或未收到'],
    ['已观察的同源资源', observed.resources],
    ['文档传输完成', `${observed.documentMs} 毫秒`],
    ['入口脚本传输完成', `${observed.scriptMs} 毫秒`],
    ['正文检查时间', `${observed.domMs} 毫秒`],
    ['正式正文核对', observed.domMatches ? '一致' : '不一致或未显示'],
  ];
  metrics.replaceChildren(...items.flatMap(([name, value]) => {
    const label = document.createElement('dt');
    const answer = document.createElement('dd');
    label.textContent = name;
    answer.textContent = value;
    return [label, answer];
  }));
}

function clearObservation() {
  observation = undefined;
  watchReport = undefined;
  enable.disabled = true;
  action.textContent = '';
  watchStatus.textContent = '';
  metrics.replaceChildren();
  preview.replaceChildren();
  result.textContent = '';
  showSmoke();
}

release.addEventListener('change', clearObservation);
watchPlan.addEventListener('change', clearObservation);

run.addEventListener('click', async () => {
  const notice = selectedNotice(release.value);
  if (!notice || measuring) return;
  const selectedPlan = readerWatchPlans().find(plan => plan.id === watchPlan.value);
  if (watchPlan.value && !selectedPlan) {
    clearObservation();
    showPlans();
    watchStatus.textContent = '已确认的监控方案有变化，请重选。';
    return;
  }
  measuring = true;
  observation = undefined;
  watchReport = undefined;
  run.disabled = true;
  release.disabled = true;
  watchPlan.disabled = true;
  enable.disabled = true;
  enableSmoke.disabled = true;
  metrics.replaceChildren();
  action.textContent = '';
  watchStatus.textContent = '';
  result.textContent = '正在打开实际读者页。';
  observation = await measureReader(preview, notice);
  measuring = false;
  release.disabled = false;
  watchPlan.disabled = false;
  showReleases();
  showPlans();
  if (observation) showMetrics(observation);
  result.textContent = observation?.ready ? '读者已就绪。'
    : observation ? '读者未就绪，请核对资源和正文。' : '未收到完整读者页面，可以重新检查。';
  if (selectedPlan) {
    try {
      if (!observation) throw new Error('读者检查超时，未形成监控结果。');
      watchReport = recordWatchReport(selectedPlan, observation);
      watchStatus.textContent = watchReport.approved
        ? `监控复核通过 · ${watchReport.elapsedMs} / ${watchReport.plan.budgetMs} 毫秒`
        : `监控复核未通过 · ${watchReport.elapsedMs} / ${watchReport.plan.budgetMs} 毫秒`;
      enable.disabled = !watchReport.approved;
    } catch (error) {
      watchStatus.textContent = error.message;
    }
  } else {
    enable.disabled = !observation?.ready;
  }
  showSmoke();
});

enable.addEventListener('click', () => {
  try {
    continueService(observation, watchReport?.id);
    action.textContent = '已安排现场继续服务。';
    enable.disabled = true;
  } catch (error) {
    action.textContent = error.message;
    enable.disabled = true;
  }
  showSmoke();
});

enableSmoke.addEventListener('click', () => {
  try {
    if (!smoke.value || enableSmoke.disabled) return;
    continueService(observation, watchReport?.id, smoke.value);
    action.textContent = '已按冒烟验收接手现场服务。';
    enable.disabled = true;
  } catch (error) {
    action.textContent = error.message;
  }
  showSmoke();
});

window.addEventListener('storage', () => {
  showReleases();
  showPlans();
  showSmoke();
});
showReleases();
showPlans();
showSmoke();
