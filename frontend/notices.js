import { readReceipt, readRecords } from './release-evidence.js';

export const NOTICE_STORAGE_KEY = 'release-verify-desk:reader-notices';
// 随公开目录制包的读者数据文件：只含已公开简报正文，不含任何调试信息。
export const PUBLIC_NOTICE_FILE = 'reader-notices.json';

function compositeKey(version, buildId) {
  return `${version}/${buildId}`;
}

function splitKey(key) {
  const slash = key.lastIndexOf('/');
  return slash < 0 ? [key, undefined] : [key.slice(0, slash), key.slice(slash + 1)];
}

function validNotice(notice) {
  return notice && typeof notice === 'object' && typeof notice.version === 'string'
    && /^[a-f0-9]{64}$/.test(notice.buildId ?? '') && typeof notice.markup === 'string'
    && typeof notice.publishedAt === 'string' && Number.isFinite(Date.parse(notice.publishedAt));
}

// 旧数据按版本单键存储；读出时迁移为“版本/构建”复合键，同一版本的两次构建都保留。
function migrateNotices(records) {
  let changed = false;
  const migrated = {};
  for (const [key, notice] of Object.entries(records)) {
    if (key.includes('/') || !validNotice(notice)) {
      migrated[key] = notice;
      continue;
    }
    const composite = compositeKey(notice.version, notice.buildId);
    if (!Object.hasOwn(migrated, composite)) {
      migrated[composite] = notice;
      changed = true;
    }
  }
  if (changed) localStorage.setItem(NOTICE_STORAGE_KEY, JSON.stringify(migrated));
  return migrated;
}

export function readNoticeRecords() {
  return migrateNotices(readRecords(NOTICE_STORAGE_KEY));
}

function writeNoticeRecords(records) {
  localStorage.setItem(NOTICE_STORAGE_KEY, JSON.stringify(records));
}

function findStored(version, buildId) {
  const records = readNoticeRecords();
  if (buildId !== undefined) {
    const exact = records[compositeKey(version, buildId)];
    return validNotice(exact) ? exact : undefined;
  }
  // 只给出版本时，取该版本最近发布的一次构建。
  return Object.values(records)
    .filter(notice => validNotice(notice) && notice.version === version)
    .map(notice => ({
      notice,
      publishedAt: Date.parse(notice.publishedAt),
      issuedAt: Date.parse(readReceipt(notice.version, notice.buildId)?.issuedAt ?? ''),
    }))
    .sort((first, second) =>
      (second.publishedAt - first.publishedAt) || (second.issuedAt - first.issuedAt))[0]?.notice;
}

export function publishNotice(version, safeMarkup, buildId) {
  const receipt = readReceipt(version, buildId);
  if (!receipt) return null;
  const notice = {
    version,
    buildId: receipt.buildId,
    markup: safeMarkup,
    publishedAt: new Date().toISOString(),
  };
  const records = readNoticeRecords();
  records[compositeKey(notice.version, notice.buildId)] = notice;
  writeNoticeRecords(records);
  return notice;
}

export function withdrawNotice(version, buildId) {
  const records = readNoticeRecords();
  let removed = false;
  for (const key of Object.keys(records)) {
    const [storedVersion, storedBuild] = splitKey(key);
    if (storedVersion !== version) continue;
    if (buildId !== undefined && storedBuild !== buildId) continue;
    delete records[key];
    removed = true;
  }
  if (removed) writeNoticeRecords(records);
  return removed;
}

export function findNotice(version, buildId) {
  return findStored(version, buildId);
}

// 工作台“版本/构建”复合选单值的统一编解码，避免同版本多构建串选。
export function noticeOption(notice) {
  return { label: `${notice.version}（构建 ${notice.buildId.slice(0, 8)}…）`,
    value: `${notice.version}/${notice.buildId}` };
}

export function parseNoticeOption(value) {
  const slash = String(value ?? '').lastIndexOf('/');
  return slash < 0 ? { version: value, buildId: undefined }
    : { version: value.slice(0, slash), buildId: value.slice(slash + 1) };
}

export function selectedNotice(value) {
  const { version, buildId } = parseNoticeOption(value);
  return noticeForVersion(version, buildId);
}

// 工作台页面按版本选单取简报：给构建标识时精确定位，否则取该版本最近发布的一次。
export function noticeForVersion(version, buildId) {
  if (buildId !== undefined) return findStored(version, buildId);
  const candidates = readableNotices()
    .filter(notice => notice.version === version)
    .map(notice => ({
      notice,
      publishedAt: Date.parse(notice.publishedAt),
      issuedAt: Date.parse(readReceipt(notice.version, notice.buildId)?.issuedAt ?? ''),
    }));
  candidates.sort((first, second) =>
    (second.publishedAt - first.publishedAt) || (second.issuedAt - first.issuedAt));
  return candidates[0]?.notice;
}

// 当前浏览器可读的全部已发布简报：每条须有同构建的有效公开回执。
export function readableNotices() {
  return Object.values(readNoticeRecords())
    .filter(validNotice)
    .filter(notice => readReceipt(notice.version, notice.buildId)?.buildId === notice.buildId);
}

// 制包随公开目录导出：只含公开简报本身，回执在接收设备另行核验签发。
export function exportPublicNoticeBundle() {
  return {
    type: 'public-reader-notices',
    formatVersion: 1,
    notices: readableNotices().map(({ version, buildId, markup, publishedAt }) =>
      ({ version, buildId, markup, publishedAt })),
  };
}

function checkedBundle(value) {
  if (value?.type !== 'public-reader-notices' || value.formatVersion !== 1
      || !Array.isArray(value.notices)) {
    throw new Error('请选择随公开目录制包的读者简报数据。');
  }
  return value.notices.filter(validNotice);
}

// 从公开目录读回简报。公开文件不含回执，读回后仍需在接收设备完成同构建验收才能领取。
export function importPublicNoticeBundle(value) {
  const notices = checkedBundle(value);
  const records = readNoticeRecords();
  let imported = 0;
  for (const notice of notices) {
    const key = compositeKey(notice.version, notice.buildId);
    if (!Object.hasOwn(records, key)) imported += 1;
    records[key] = { ...notice };
  }
  writeNoticeRecords(records);
  return imported;
}
