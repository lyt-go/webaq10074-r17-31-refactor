import { readReleaseDirectory } from './release-package.js';
import { noticeOption, readableNotices, selectedNotice } from './notices.js';
import { downloadJSON } from './json-download.js';
import { PLAN_ATTACHMENTS, activateResourcePlan, createResourcePlan, readResourcePlan, resourcePlanFor, resourcePlanPath } from './reader-resource-plan-store.js';

const element = name => document.querySelector('#resource-' + name);
const directory = element('public');
const release = element('release');
const primary = element('primary');
const fallback = element('fallback');
const preload = element('preload');
const site = element('site');
const file = element('plan-file');
const create = element('plan-download');
const confirmation = element('confirmation-download');
const delivery = element('delivery-download');
let verified;
let directoryAttempt = 0;
let confirmed;

function refreshReleases() {
  const current = release.value;
  release.replaceChildren(...readableNotices().map(notice => {
    const option = noticeOption(notice);
    return new Option(option.label, option.value);
  }));
  if (Array.from(release.options).some(option => option.value === current)) release.value = current;
  create.disabled = !verified || !release.value;
}

function resetConfirmation() {
  confirmed = undefined;
  confirmation.disabled = true;
  delivery.disabled = true;
  element('plan-status').textContent = '';
}

function refreshChoices() {
  for (const select of [primary, fallback, preload]) {
    const previous = select.value;
    const options = Object.entries(PLAN_ATTACHMENTS).map(([key, item]) => {
      const match = verified?.files.find(file => file.path === resourcePlanPath(key));
      const option = new Option(match ? `${item.title} · ${match.bytes} 字节` : item.title, key);
      option.disabled = Boolean(verified && !match);
      return option;
    });
    if (select === preload) options.unshift(new Option('按需打开', ''));
    select.replaceChildren(...options);
    if (options.some(option => option.value === previous && !option.disabled)) select.value = previous;
  }
}

refreshChoices();
fallback.value = 'accessible';

directory.addEventListener('change', async () => {
  const attempt = ++directoryAttempt;
  verified = undefined;
  resetConfirmation();
  refreshChoices();
  refreshReleases();
  const status = element('directory-status');
  status.textContent = '';
  if (!directory.files.length) return;
  try {
    const selected = await readReleaseDirectory(directory.files, 'public');
    if (attempt !== directoryAttempt) return;
    verified = selected.manifest;
    refreshChoices();
    status.textContent = `已核对 ${verified.version} 的 ${verified.files.length} 个公开文件。`;
    refreshReleases();
  } catch (error) {
    if (attempt === directoryAttempt) status.textContent = error.message;
  }
});

element('plan-create').addEventListener('submit', event => {
  event.preventDefault();
  const notice = selectedNotice(release.value);
  if (!notice || !verified) return;
  const status = element('create-status');
  try {
    const plan = createResourcePlan(notice, verified, element('target').value,
      [primary.value, fallback.value], preload.value, element('budget').valueAsNumber);
    downloadJSON(plan, `resource-plan-${plan.id}.json`);
    status.textContent = `已为 ${plan.site} 下载本次读者资源计划。`;
  } catch (error) {
    status.textContent = error.message;
  }
});

file.addEventListener('change', resetConfirmation);
site.addEventListener('input', resetConfirmation);
element('plan-confirm').addEventListener('submit', async event => {
  event.preventDefault();
  resetConfirmation();
  const selected = file.files[0];
  const target = site.value;
  const manifest = verified;
  const status = element('plan-status');
  if (!selected || !manifest) {
    status.textContent = '请选入资源计划和验收过的公开目录。';
    return;
  }
  try {
    const plan = readResourcePlan(await selected.text());
    if (file.files[0] !== selected || site.value !== target || verified !== manifest) return;
    confirmed = activateResourcePlan(plan, manifest, target);
    confirmation.disabled = false;
    delivery.disabled = false;
    status.textContent = `${confirmed.site} 已核对并启用本站资源计划。`;
  } catch (error) {
    if (file.files[0] === selected && site.value === target && verified === manifest) status.textContent = error.message;
  }
});

function selectedConfirmation() {
  if (confirmed && resourcePlanFor(confirmed.delivery, confirmed.site)?.id === confirmed.id) return confirmed;
}

confirmation.addEventListener('click', () => {
  const plan = selectedConfirmation();
  if (!plan) return;
  const { id, site: receiver, delivery: { version, buildId, publishedAt }, confirmedAt } = plan;
  downloadJSON({ type: 'reader-resource-plan-confirmation', formatVersion: 1, planId: id,
    site: receiver, version, buildId, publishedAt, confirmedAt }, `resource-plan-confirmation-${id}.json`);
});
delivery.addEventListener('click', () => {
  const plan = selectedConfirmation();
  if (!plan) return;
  downloadJSON({ type: 'reader-resource-delivery', formatVersion: 1, site: plan.site,
    planId: plan.id, delivery: plan.delivery }, `resource-delivery-${plan.id}.json`);
});
window.addEventListener('storage', refreshReleases);
refreshReleases();
