import { readDelivery } from './handover-store.js';
import { downloadJSON } from './json-download.js';
import { noticeOption, parseNoticeOption, readableNotices, selectedNotice } from './notices.js';
import {
  acceptReceipt, acceptedReceipts, confirmedProjects, createOrder, createReceipt, findOrder,
  observeMarkup, readOrder, readReceipt, samePublication, saveOrder,
} from './release-smoke-records.js';

const element = id => document.getElementById(`smoke-${id}`);

function setChoices(select, emptyLabel, options) {
  const previous = select.value;
  select.replaceChildren(new Option(emptyLabel, ''), ...options);
  if (options.some(option => option.value === previous)) select.value = previous;
}

function publicNotice(version, buildId) {
  return selectedNotice(buildId === undefined ? version : `${version}/${buildId}`);
}

function atSameProject(project) {
  return confirmedProjects().some(candidate => candidate.id === project.id &&
    candidate.label === project.label && candidate.target === project.target && candidate.steps === project.steps);
}

function submit(form, status, action) {
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const button = form.querySelector('button');
    if (button.disabled) return;
    button.disabled = true;
    status.textContent = '';
    try {
      await action();
    } catch (error) {
      status.textContent = error instanceof SyntaxError ? '选取的文件不是可读取的 JSON。' : error.message;
    } finally {
      button.disabled = false;
    }
  });
}

function coordinator() {
  const projects = element('project');
  const versions = element('version');
  const reader = element('reader');

  function refresh() {
    setChoices(projects, '选择已确认测试', confirmedProjects().map(project =>
      new Option(`${project.label} · ${project.target}`, String(project.id))));
    setChoices(versions, '选择正式简报', readableNotices().map(notice => {
      const option = noticeOption(notice);
      return new Option(option.label, option.value);
    }));
    reader.hidden = !versions.value;
    if (versions.value) reader.href = `./release-notice.html?${new URLSearchParams(
      { version: parseNoticeOption(versions.value).version })}`;
    element('accepted').replaceChildren(...acceptedReceipts().map(record => {
      const line = document.createElement('li');
      line.textContent = `${record.project} · ${record.version} · ${record.publishedAt} · 实际读到：${record.observedText}`;
      return line;
    }));
  }

  submit(element('issue'), element('issue-result'), async () => {
    const project = confirmedProjects().find(item => String(item.id) === projects.value);
    const notice = selectedNotice(versions.value);
    if (!project || !notice) throw new Error('请重新选择已确认测试与正式简报。');
    const order = await createOrder(project, notice, element('expected').value.trim());
    if (!atSameProject(project) || !samePublication(notice, publicNotice(notice.version, notice.buildId))) {
      throw new Error('测试或发布已变更，请重新发出检查。');
    }
    saveOrder(order);
    downloadJSON(order, `smoke-order-${order.id}.json`);
    element('issue-result').textContent = `已发出 ${project.label} 对 ${notice.version} 的检查单。`;
  });

  submit(element('accept'), element('accept-result'), async () => {
    const receipt = readReceipt(await element('receipt-file').files[0].text());
    const order = findOrder(receipt.id);
    if (!order || order.project.id !== receipt.projectId || !samePublication(order, receipt)) {
      throw new Error('回执与本机发出的检查单不符。');
    }
    if (!atSameProject(order.project)) throw new Error('原测试已变更，请重新发出检查。');
    const notice = publicNotice(order.version, order.buildId);
    if (!samePublication(notice, order)) throw new Error('正式简报已变更，请重新发出检查。');
    const expected = await observeMarkup(document.createElement('article'), notice.markup);
    if (receipt.observation.digest !== order.digest || expected.digest !== order.digest ||
        expected.text !== receipt.observation.text || !expected.text.includes(order.expectedText)) {
      throw new Error('回执中的读值与检查单不符。');
    }
    if (!atSameProject(order.project) || !samePublication(notice, publicNotice(notice.version, notice.buildId))) {
      throw new Error('测试或发布已变更，请重新发出检查。');
    }
    const record = acceptReceipt(receipt, order);
    refresh();
    element('accept-result').textContent = `已验收 ${record.project} · ${record.version} 的检查回执。`;
  });

  window.addEventListener('storage', refresh);
  versions.addEventListener('change', refresh);
  refresh();
}

function checker() {
  element('title').textContent = '发布冒烟检查席';
  element('issue-section').hidden = true;
  element('accept-section').hidden = true;
  element('check-section').hidden = false;

  const checkForm = element('check');
  const result = element('check-result');
  const instructions = element('instructions');
  const reader = element('readback');
  const download = element('download-receipt');
  let receipt;
  let inputRevision = 0;

  function reset() {
    inputRevision++;
    receipt = undefined;
    download.disabled = true;
    reader.replaceChildren();
    instructions.textContent = '';
    result.textContent = '';
  }

  checkForm.addEventListener('change', reset);
  submit(checkForm, result, async () => {
    reset();
    const revision = inputRevision;
    const [orderContent, deliveryContent] = await Promise.all([
      element('order-file').files[0].text(), element('delivery-file').files[0].text(),
    ]);
    if (revision !== inputRevision) return;
    const order = readOrder(orderContent);
    instructions.textContent = `${order.project.label} · ${order.project.target} · ${order.project.steps}`;
    const delivery = readDelivery(deliveryContent);
    if (!samePublication(order, delivery)) throw new Error('这份交件与检查单指定的发布不符。');
    const preview = document.createElement('article');
    const observed = await observeMarkup(preview, delivery.markup);
    if (revision !== inputRevision) return;
    reader.replaceChildren(...preview.childNodes);
    if (observed.digest !== order.digest || !observed.text.includes(order.expectedText)) {
      throw new Error(`读者交件未通过“${order.project.target}”检查。`);
    }
    receipt = createReceipt(order, observed);
    download.disabled = false;
    result.textContent = `${order.project.label} 通过：读到了“${order.expectedText}”。`;
  });

  download.addEventListener('click', () => {
    if (receipt) downloadJSON(receipt, `smoke-receipt-${receipt.id}.json`);
  });
}

if (new URLSearchParams(location.search).get('seat') === 'check') checker();
else coordinator();
