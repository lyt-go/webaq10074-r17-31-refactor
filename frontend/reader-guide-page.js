import { downloadJSON } from './json-download.js';
import { noticeForVersion, readableNotices } from './notices.js';
import { openAttachment } from './reader-attachment.js';
import { guideMatchesNotice, GUIDE_TOPICS, guidesForSite, guideTitle, importGuideCatalog,
  readGuideCatalog, registerGuide } from './reader-guides.js';
import { readRecords } from './release-evidence.js';

const query = new URLSearchParams(location.search);
const site = query.get('site')?.trim() || '';
const edit = query.get('view') === 'editor';
const el = name => document.querySelector(`#reader-guide-${name}`);
const FAVORITES = 'release-verify-desk:guide-favorites';
const showOption = ([key, label]) => new Option(label, key);
let opened;
let request;

el('registration').hidden = !edit;
el('site').value = site;
el('topic').replaceChildren(...Object.entries(GUIDE_TOPICS).map(showOption));
el('filter').replaceChildren(new Option('全部主题', ''), ...Object.entries(GUIDE_TOPICS).map(showOption));

function selectedGuide() {
  return guidesForSite(site).find(guide => guide.id === el('choice').value);
}

function refreshSelection() {
  request?.abort();
  opened = undefined;
  el('content').hidden = true;
  el('slip').disabled = true;
  const guide = selectedGuide();
  el('open').disabled = !guide;
  el('favorite').disabled = !guide;
  el('favorite').textContent = readRecords(FAVORITES)[guide?.id] ? '取消收藏' : '收藏导引';
}

function refreshChoices() {
  const selected = el('choice').value;
  const favorites = readRecords(FAVORITES);
  const topic = el('filter').value;
  const guides = guidesForSite(site).filter(guide => (!topic || guide.topic === topic)
    && (!el('favorites-only').checked || favorites[guide.id]));
  el('choice').replaceChildren(...guides.map(guide => new Option(`${guide.site} · ${guideTitle(guide)}`, guide.id)));
  if (guides.some(guide => guide.id === selected)) el('choice').value = selected;
  refreshSelection();
}

function selectedNotice() {
  const value = el('version').value;
  const slash = value.lastIndexOf('/');
  return slash < 0 ? noticeForVersion(value)
    : noticeForVersion(value.slice(0, slash), value.slice(slash + 1));
}

function exportableGuides() {
  const notice = selectedNotice();
  return guidesForSite(el('site').value.trim()).filter(guide => guide.site === el('site').value.trim()
    && guideMatchesNotice(guide, notice));
}

function refreshExport() {
  el('export').disabled = exportableGuides().length === 0;
}

if (edit) {
  el('version').replaceChildren(...readableNotices().map(notice =>
    new Option(`${notice.version}（构建 ${notice.buildId.slice(0, 8)}…）`,
      `${notice.version}/${notice.buildId}`)));
  el('version').addEventListener('change', refreshExport);
  el('site').addEventListener('input', refreshExport);
  el('register').addEventListener('submit', event => {
    event.preventDefault();
    const notice = selectedNotice();
    if (!notice) {
      el('register-status').textContent = '请先从编辑台发布正式简报。';
      return;
    }
    try {
      const guide = registerGuide(notice, el('site').value.trim(), el('topic').value);
      el('register-status').textContent = `${guide.site} · ${guideTitle(guide)}已登记。`;
      refreshExport();
      refreshChoices();
    } catch (error) {
      el('register-status').textContent = error.message;
    }
  });
  el('export').addEventListener('click', () => {
    const guides = exportableGuides();
    if (guides.length) downloadJSON({ type: 'public-reader-guides', formatVersion: 1, guides }, 'reader-guides.json');
  });
  refreshExport();
}

el('catalog').addEventListener('change', async () => {
  const file = el('catalog').files[0];
  if (!file) return;
  try {
    const guides = readGuideCatalog(await file.text());
    if (el('catalog').files[0] !== file) return;
    importGuideCatalog(guides);
    refreshChoices();
    el('status').textContent = `已读取 ${guides.length} 份正式导引。`;
  } catch (error) {
    if (el('catalog').files[0] === file) el('status').textContent = error.message;
  }
});

el('filter').addEventListener('change', refreshChoices);
el('favorites-only').addEventListener('change', refreshChoices);
el('choice').addEventListener('change', refreshSelection);
el('favorite').addEventListener('click', () => {
  const guide = selectedGuide();
  if (!guide) return;
  const favorites = readRecords(FAVORITES);
  if (favorites[guide.id]) delete favorites[guide.id];
  else favorites[guide.id] = true;
  localStorage.setItem(FAVORITES, JSON.stringify(favorites));
  refreshChoices();
});

el('open').addEventListener('click', async () => {
  const guide = selectedGuide();
  if (!guide) return;
  refreshSelection();
  const pending = new AbortController();
  request = pending;
  el('status').textContent = '正在打开现场导引。';
  try {
    const resource = await openAttachment(guide.topic, pending.signal);
    if (pending.signal.aborted) return;
    opened = { type: 'reader-guide-slip', formatVersion: 1, id: crypto.randomUUID(), guideId: guide.id };
    el('content').textContent = resource.text;
    el('content').hidden = false;
    el('slip').disabled = false;
    el('status').textContent = `已打开${resource.title}。`;
  } catch (error) {
    if (!pending.signal.aborted) el('status').textContent = error.message;
  }
});

el('slip').addEventListener('click', () => {
  if (opened) downloadJSON(opened, `guide-${opened.id}.json`);
});

refreshChoices();
