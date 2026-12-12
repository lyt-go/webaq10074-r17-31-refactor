import { renderBulletin } from './bulletin.js';
import {
  NOTICE_STORAGE_KEY, PUBLIC_NOTICE_FILE, exportPublicNoticeBundle, findNotice,
  publishNotice, withdrawNotice,
} from './notices.js';
import { listReceipts, readReceipt } from './release-evidence.js';
import {
  CORRECTION_PREFIX, completeCorrection, corrections, readCorrection, reviewCorrectionAgainstCurrent, sameNotice,
} from './notice-corrections.js';
import { ATTACHMENTS, saveAttachment } from './reader-attachment.js';

const draft = document.querySelector('#draft');
const article = document.querySelector('#published');
const version = document.querySelector('#receipt-version');
const publish = document.querySelector('#publish-notice');
const withdraw = document.querySelector('#withdraw-notice');
const result = document.querySelector('#notice-result');
const correctionChoice = document.querySelector('#pending-correction');
const correctionDetail = document.querySelector('#correction-detail');
const correctionHistory = document.querySelector('#correction-history');
const correctionRecheck = document.querySelector('#correction-recheck');
const correctionCurrent = document.querySelector('#correction-recheck-current');
const correctionSource = document.querySelector('#correction-recheck-source');
const correctionLatest = document.querySelector('#correction-recheck-latest');
const correctionAccept = document.querySelector('#correction-recheck-accept');
const correctionStatus = document.querySelector('#correction-recheck-result');
const attachmentForm = document.querySelector('#reader-attachment-form');
const attachmentPrimary = document.querySelector('#reader-attachment-primary');
const attachmentFallback = document.querySelector('#reader-attachment-fallback');
const attachmentStatus = document.querySelector('#reader-attachment-status');
const DRAFT_KEY = 'field-bulletin';
const DEFAULT_DRAFT = '<p>北岭步道开放</p>';
let recheckEdition;

draft.value = localStorage.getItem(DRAFT_KEY) ?? DEFAULT_DRAFT;
renderBulletin(article, draft.value);
document.querySelector('#save').addEventListener('click', () => {
  localStorage.setItem(DRAFT_KEY, draft.value);
  renderBulletin(article, draft.value);
});

function optionValue(notice) {
  return `${notice.version}/${notice.buildId}`;
}

function selectedReceipt() {
  const [version, buildId] = version.value.split('/');
  return readReceipt(version, buildId) ?? undefined;
}

function selectedNotice() {
  const receipt = selectedReceipt();
  return receipt ? findNotice(receipt.version, receipt.buildId) : undefined;
}

function loadVersions() {
  const current = version.value;
  const receipts = listReceipts().sort((first, second) => first.issuedAt.localeCompare(second.issuedAt));
  const options = receipts.map(receipt => {
    const notice = findNotice(receipt.version, receipt.buildId);
    const label = notice
      ? `${receipt.version}（构建 ${receipt.buildId.slice(0, 8)}…，已发布）`
      : `${receipt.version}（构建 ${receipt.buildId.slice(0, 8)}…）`;
    return new Option(label, `${receipt.version}/${receipt.buildId}`);
  });
  version.replaceChildren(...options);
  if (options.some(option => option.value === current)) version.value = current;
  publish.disabled = options.length === 0;
  withdraw.disabled = options.length === 0;
  if (!options.length) result.textContent = '请先在发布包验收签发公开回执。';
}

function showCorrection() {
  const correction = readCorrection(correctionChoice.value);
  correctionDetail.textContent = correction
    ? `${correction.source.version} 于 ${correction.source.publishedAt} 发布：${correction.message}`
    : '';
  const current = selectedNotice();
  const recheck = correction && !correction.resolved && current
    && correction.source.version === current.version && !sameNotice(correction.source, current);
  recheckEdition = recheck ? current : undefined;
  correctionRecheck.hidden = !recheck;
  correctionStatus.textContent = '';
  if (!recheck) return;
  const reviewed = sameNotice(correction.reviewedAgainst, current);
  correctionCurrent.textContent = `现刊发布时间 ${current.publishedAt}`;
  renderBulletin(correctionSource, correction.source.markup);
  renderBulletin(correctionLatest, current.markup);
  correctionAccept.disabled = reviewed;
  if (reviewed) correctionStatus.textContent = '已复核现刊，可随更正发布办结原勘误。';
}

function loadCorrections() {
  const selected = correctionChoice.value;
  const records = corrections();
  const options = records.filter(record => !record.resolved)
    .map(record => new Option(`${record.source.version} · ${record.id}`, record.id));
  correctionChoice.replaceChildren(new Option('不随本次发布处理', ''), ...options);
  if (options.some(option => option.value === selected)) correctionChoice.value = selected;
  correctionHistory.replaceChildren(...records.map(record => {
    const item = document.createElement('li');
    const status = record.resolved ? `已办结于 ${record.resolved.publishedAt}` : '待处理';
    item.textContent = `${record.id} · ${record.source.version} · ${status} · ${record.message}`;
    return item;
  }));
  showCorrection();
}

correctionChoice.addEventListener('change', showCorrection);
version.addEventListener('change', showCorrection);

correctionAccept.addEventListener('click', () => {
  try {
    reviewCorrectionAgainstCurrent(correctionChoice.value, recheckEdition);
    showCorrection();
  } catch (error) {
    showCorrection();
    correctionStatus.textContent = error.message;
  }
});

publish.addEventListener('click', () => {
  const saved = localStorage.getItem(DRAFT_KEY);
  if (saved == null || draft.value !== saved) {
    result.textContent = '请先保存当前简报。';
    return;
  }
  if (!article.textContent.trim()) {
    result.textContent = '没有可发布的简报内容。';
    return;
  }
  const selectedCorrection = correctionChoice.value;
  const correction = selectedCorrection ? readCorrection(selectedCorrection) : undefined;
  if (selectedCorrection) {
    const current = selectedNotice();
    if (!correction || correction.resolved ||
        (!sameNotice(current, correction.source) && !sameNotice(current, correction.reviewedAgainst))) {
      result.textContent = '这条勘误与当前正式稿不一致，请核对后重新选择。';
      return;
    }
    if (current.markup === article.innerHTML) {
      result.textContent = '正文未更正，勘误仍待处理。';
      return;
    }
  }

  const receipt = selectedReceipt();
  const notice = publishNotice(receipt.version, article.innerHTML, receipt.buildId);
  if (!notice) {
    result.textContent = '当前版本的公开回执已失效。';
    return;
  }
  if (correction) {
    completeCorrection(correction, notice);
    loadCorrections();
  } else {
    showCorrection();
  }
  result.textContent = `${notice.version} 读者简报已发布。${correction ? ' 勘误已办结。' : ''}`;
});

withdraw.addEventListener('click', () => {
  const receipt = selectedReceipt();
  if (!receipt) {
    result.textContent = '请先选择已签发验收的构建。';
    return;
  }
  result.textContent = withdrawNotice(receipt.version, receipt.buildId)
    ? `${receipt.version} 该构建的读者简报已撤回。` : '该构建尚无读者简报。';
  loadVersions();
  showCorrection();
});

document.querySelector('#export-reader-bundle').addEventListener('click', () => {
  const bundle = exportPublicNoticeBundle();
  if (!bundle.notices.length) {
    result.textContent = '还没有可随公开目录制包的正式简报。';
    return;
  }
  const url = URL.createObjectURL(new Blob([JSON.stringify(bundle, null, 2)],
    { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = PUBLIC_NOTICE_FILE;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

for (const [key, item] of Object.entries(ATTACHMENTS)) {
  attachmentPrimary.add(new Option(item.title, key));
  attachmentFallback.add(new Option(item.title, key));
}
attachmentFallback.value = 'accessible';
attachmentForm.addEventListener('submit', event => {
  event.preventDefault();
  const notice = selectedNotice();
  if (!notice) {
    attachmentStatus.textContent = '请先正式发布所选构建。';
    return;
  }
  try {
    saveAttachment(notice, attachmentPrimary.value, attachmentFallback.value);
    attachmentStatus.textContent = `已为 ${notice.version} 的本次正式简报登记现场说明。`;
  } catch (error) {
    attachmentStatus.textContent = error.message;
  }
});

window.addEventListener('storage', event => {
  if (!event.key) return;
  if (event.key.startsWith(CORRECTION_PREFIX)) {
    loadCorrections();
  } else if (event.key === NOTICE_STORAGE_KEY) {
    showCorrection();
  } else if (event.key !== DRAFT_KEY) {
    loadVersions();
    showCorrection();
  }
});

loadVersions();
loadCorrections();
