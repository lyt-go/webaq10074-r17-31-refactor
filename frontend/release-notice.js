import { renderBulletin } from './bulletin.js';
import { createDelivery, downloadDelivery } from './handover-store.js';
import { CORRECTION_PREFIX, correctionPublication, readCorrection, submitCorrection } from './notice-corrections.js';
import { ATTACHMENT_STORAGE, attachmentFor, openAttachment } from './reader-attachment.js';
import { createReaderArrival } from './reader-arrival.js';
import { currentBuildId, loadPublicNotices, noticeOptionValue, pickNotice } from './reader-publication.js';

const version = document.querySelector('#reader-version');
const requestedVersion = new URLSearchParams(location.search).get('version') ?? '';
const noticeArticle = document.querySelector('#reader-notice');
const status = document.querySelector('#reader-state');
const download = document.querySelector('#download-handover');
const openCorrection = document.querySelector('#open-correction');
const correctionForm = document.querySelector('#correction-form');
const correctionComment = document.querySelector('#correction-comment');
const correctionTarget = document.querySelector('#correction-target');
const correctionResult = document.querySelector('#correction-result');
const correctionLookup = document.querySelector('#correction-lookup');
const correctionLookupId = document.querySelector('#correction-lookup-id');
const correctionLookupResult = document.querySelector('#correction-lookup-result');
const correctionPublished = document.querySelector('#correction-published');
const correctionDownload = document.querySelector('#download-corrected-notice');
const attachmentSection = document.querySelector('#reader-attachment');
const attachmentOpen = document.querySelector('#reader-attachment-open');
const attachmentResult = document.querySelector('#reader-attachment-result');
const attachmentDocument = document.querySelector('#reader-attachment-document');
const attachmentTitle = document.querySelector('#reader-attachment-title');
const attachmentText = document.querySelector('#reader-attachment-text');
const arrival = createReaderArrival();

let displayedNotice;
let correctionSource;
let displayedAttachmentKey = '';
let selectedAttachment;
let attachmentRequest;
let lookedUpId;
let availableNotices = [];
let refreshToken = 0;

function selectedVersion() {
  // 选项值为 “版本/构建”；兼容只带版本的旧查询参数。
  const slash = version.value.lastIndexOf('/');
  return slash < 0 ? version.value : version.value.slice(0, slash);
}

function showCorrectionResult() {
  correctionPublished.hidden = true;
  correctionPublished.replaceChildren();
  correctionDownload.hidden = true;
  correctionLookupResult.textContent = '';
  if (!lookedUpId) return;
  const correction = readCorrection(lookedUpId);
  if (!correction) {
    correctionLookupResult.textContent = '本机没有这个勘误编号。';
    return;
  }
  if (!correction.resolved) {
    correctionLookupResult.textContent = `勘误 ${correction.id} 待处理。`;
    return;
  }
  const published = correctionPublication(correction);
  correctionLookupResult.textContent = `勘误 ${correction.id} 已办结于 ${correction.resolved.publishedAt}。`;
  if (!published) {
    correctionLookupResult.textContent += '本次办结稿已不在当前公开简报中。';
    return;
  }
  renderBulletin(correctionPublished, published.markup);
  correctionPublished.hidden = false;
  correctionDownload.hidden = false;
}

correctionLookup.addEventListener('submit', event => {
  event.preventDefault();
  lookedUpId = correctionLookupId.value.trim().toLowerCase();
  showCorrectionResult();
});

correctionLookupId.addEventListener('input', () => {
  lookedUpId = undefined;
  showCorrectionResult();
});

correctionDownload.addEventListener('click', () => {
  const published = lookedUpId && correctionPublication(readCorrection(lookedUpId));
  if (published) downloadDelivery(createDelivery(published, correctionPublished.innerHTML));
  else showCorrectionResult();
});

function refreshAttachment(notice) {
  const record = attachmentFor(notice);
  const key = record ? JSON.stringify([notice.version, notice.publishedAt, notice.buildId, record]) : '';
  if (key === displayedAttachmentKey) return;
  attachmentRequest?.abort();
  attachmentRequest = undefined;
  selectedAttachment = undefined;
  displayedAttachmentKey = key;
  attachmentSection.hidden = !record;
  attachmentOpen.disabled = false;
  attachmentDocument.hidden = true;
  attachmentResult.textContent = '';
  attachmentTitle.textContent = '';
  attachmentText.textContent = '';
}

function showNotice() {
  const buildId = currentBuildId();
  const notice = pickNotice(availableNotices, selectedVersion(), buildId)
    ?? availableNotices.find(entry => noticeOptionValue(entry) === version.value);
  displayedNotice = notice;
  arrival.refresh(notice);
  refreshAttachment(notice);
  download.disabled = !notice;
  openCorrection.disabled = !notice;
  if (!notice) {
    status.textContent = '当前没有可读简报。';
    noticeArticle.replaceChildren();
    return;
  }
  status.textContent = `${notice.version} 已发布。`;
  renderBulletin(noticeArticle, notice.markup);
}

async function refresh() {
  const token = ++refreshToken;
  const previous = version.value;
  status.textContent = '正在加载正式简报。';
  let notices;
  try {
    notices = await loadPublicNotices();
  } catch {
    notices = [];
  }
  if (token !== refreshToken) return;
  availableNotices = notices;
  version.replaceChildren(...notices.map(notice =>
    new Option(notice.version, noticeOptionValue(notice))));
  const wanted = requestedVersion
    ? notices.find(notice => notice.version === requestedVersion
        && (!currentBuildId() || notice.buildId === currentBuildId()))
      ?? notices.find(notice => notice.version === requestedVersion)
    : notices.find(notice => noticeOptionValue(notice) === previous);
  if (wanted) version.value = noticeOptionValue(wanted);
  showNotice();
}

openCorrection.addEventListener('click', () => {
  if (!displayedNotice) return;
  correctionSource = displayedNotice;
  correctionTarget.textContent = `针对 ${correctionSource.version} 于 ${correctionSource.publishedAt} 发布的简报。`;
  correctionResult.textContent = '';
  correctionForm.hidden = false;
  correctionComment.focus();
});

document.querySelector('#cancel-correction').addEventListener('click', () => {
  correctionForm.hidden = true;
  correctionForm.reset();
  correctionSource = undefined;
  correctionResult.textContent = '';
});

correctionForm.addEventListener('submit', event => {
  event.preventDefault();
  if (!correctionSource) return;
  try {
    const correction = submitCorrection(correctionSource, correctionComment.value);
    correctionResult.textContent = `已提交勘误，编号 ${correction.id}。`;
    correctionLookupId.value = correction.id;
    lookedUpId = correction.id;
    showCorrectionResult();
    correctionForm.hidden = true;
    correctionForm.reset();
    correctionSource = undefined;
  } catch (error) {
    correctionResult.textContent = error.message;
  }
});

attachmentOpen.addEventListener('click', async () => {
  const record = attachmentFor(displayedNotice);
  if (!record || attachmentRequest) return;
  const request = new AbortController();
  attachmentRequest = request;
  selectedAttachment = undefined;
  attachmentOpen.disabled = true;
  attachmentDocument.hidden = true;
  attachmentResult.textContent = '正在打开现场说明。';
  try {
    let item;
    let fromFallback = false;
    try {
      item = await openAttachment(record.primary, request.signal);
    } catch (error) {
      if (request.signal.aborted) return;
      item = await openAttachment(record.fallback, request.signal);
      fromFallback = true;
    }
    if (attachmentRequest !== request) return;
    selectedAttachment = item;
    attachmentTitle.textContent = item.title;
    attachmentText.textContent = item.text;
    attachmentDocument.hidden = false;
    attachmentResult.textContent = fromFallback ? '已打开备用说明。' : '已打开主要说明。';
  } catch (error) {
    if (attachmentRequest === request) attachmentResult.textContent = error.message;
  } finally {
    if (attachmentRequest === request) {
      attachmentRequest = undefined;
      attachmentOpen.disabled = false;
    }
  }
});

document.querySelector('#reader-attachment-download').addEventListener('click', () => {
  if (!selectedAttachment) return;
  const { title, text } = selectedAttachment;
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${title}.txt`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

window.addEventListener('storage', event => {
  if (event.key === ATTACHMENT_STORAGE) {
    refreshAttachment(displayedNotice);
    return;
  }
  if (event.key?.startsWith(CORRECTION_PREFIX)) {
    if (event.key === CORRECTION_PREFIX + lookedUpId) showCorrectionResult();
    return;
  }
  void refresh();
  showCorrectionResult();
});
version.addEventListener('change', showNotice);
download.addEventListener('click', () => {
  const current = pickNotice(availableNotices, selectedVersion(), currentBuildId())
    ?? availableNotices.find(entry => noticeOptionValue(entry) === version.value);
  if (current) downloadDelivery(createDelivery(current, noticeArticle.innerHTML));
});
void refresh();
