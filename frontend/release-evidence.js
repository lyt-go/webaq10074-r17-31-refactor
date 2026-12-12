const RECEIPTS = 'release-verify-desk:public-receipts';
const RELEASE_ROWS = 'release-verify-desk:entries';
const BUILD_KEY = /^[a-f0-9]{64}$/;
const VERSION_KEY = /^\d+\.\d+\.[0-9A-Za-z.-]+$/;

export function readRecords(key) {
  try {
    const value = JSON.parse(localStorage.getItem(key));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

export function availableReleases() {
  const records = readRecords(RELEASE_ROWS).release ?? [];
  return new Set(records.map(row => row['发布版本']).filter(Boolean));
}

// 同一版本可并存多次构建的回执，存储键为 “版本/构建”，查找时先按构建定位，
// 再兼容只按版本取当班回执的旧入口。
export function receiptKey(version, buildId) {
  return `${version}/${buildId}`;
}

function buildEntry(entry) {
  return entry && typeof entry === 'object' && BUILD_KEY.test(entry.buildId ?? '')
    && VERSION_KEY.test(entry.version ?? '') ? entry : undefined;
}

function migrateLegacyReceipts(records) {
  let changed = false;
  const migrated = {};
  for (const [key, entry] of Object.entries(records)) {
    if (key.includes('/') || !buildEntry(entry) || entry.buildId === undefined) {
      migrated[key] = entry;
      continue;
    }
    const composite = receiptKey(entry.version, entry.buildId);
    if (!Object.hasOwn(migrated, composite)) {
      migrated[composite] = entry;
      changed = true;
    }
  }
  if (changed) localStorage.setItem(RECEIPTS, JSON.stringify(migrated));
  return migrated;
}

export function readReceipts() {
  return migrateLegacyReceipts(readRecords(RECEIPTS));
}

// 兼容旧调用：按版本返回该版本最近签发的构建回执。
function legacyReceiptMap() {
  const result = {};
  for (const entry of Object.values(readReceipts())) {
    const receipt = buildEntry(entry);
    if (!receipt) continue;
    const previous = result[receipt.version];
    if (!previous || receipt.issuedAt > previous.issuedAt) result[receipt.version] = receipt;
  }
  return result;
}

export function receiptForBuild(version, buildId) {
  const exact = buildEntry(readReceipts()[receiptKey(version, buildId)]);
  return exact ?? null;
}

export function receiptForVersion(version) {
  return legacyReceiptMap()[version] ?? null;
}

export function listReceipts() {
  return Object.values(readReceipts()).filter(buildEntry);
}

export function readReceipt(version, buildId) {
  return buildId === undefined ? receiptForVersion(version) : receiptForBuild(version, buildId);
}

export function issueReceipt(manifest) {
  const { version, buildId, files } = manifest;
  const records = readReceipts();
  const key = receiptKey(version, buildId);
  // 原样再出同一构建时沿用原回执，签发时间保持不变。
  const existing = buildEntry(records[key]);
  const receipt = existing
    ? existing
    : { version, buildId, publishedFiles: files.length, issuedAt: new Date().toISOString() };
  localStorage.setItem(RECEIPTS, JSON.stringify({ ...records, [key]: receipt }));
  return receipt;
}

export function downloadReceipt(receipt) {
  const link = document.createElement('a');
  const url = URL.createObjectURL(new Blob([JSON.stringify(receipt, null, 2)], { type: 'application/json' }));
  link.href = url;
  link.download = `release-${receipt.version}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
