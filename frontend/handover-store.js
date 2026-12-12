import { readReceipt, readRecords } from './release-evidence.js';

const HANDOVERS = 'release-verify-desk:site-handover';
const VALID_BUILD = /^[a-f\d]{64}$/;
const VALID_VERSION = /^\d+\.\d+\.\d+(?:[-+][\da-z.-]+)?$/i;
const VALID_ID = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/;

export function createDelivery(notice, visibleMarkup) {
  return { version: notice.version, buildId: notice.buildId, publishedAt: notice.publishedAt, markup: visibleMarkup };
}

export function downloadDelivery(delivery) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(delivery, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `notice-${delivery.version}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function parsedDelivery(candidate) {
  if (!candidate || typeof candidate !== 'object' || typeof candidate.version !== 'string'
      || !VALID_VERSION.test(candidate.version) || typeof candidate.buildId !== 'string'
      || !VALID_BUILD.test(candidate.buildId) || typeof candidate.markup !== 'string'
      || typeof candidate.publishedAt !== 'string' || !Number.isFinite(Date.parse(candidate.publishedAt))) {
    throw new Error('交件没有可读取的版本、构建、发布时刻或正文。');
  }
  return createDelivery(candidate, candidate.markup);
}

export function readDelivery(text) {
  const candidate = JSON.parse(text);
  if (candidate?.type === 'smoke-service-transfer-preparation') {
    throw new Error('该材料仍待现场放行，请领取现场发出的正式移交件。');
  }
  if (candidate?.type === 'reader-resource-delivery') {
    const { site, planId, delivery } = candidate;
    if (candidate.formatVersion !== 1 || !VALID_ID.test(planId ?? '') ||
        typeof site !== 'string' || !site.trim() || site !== site.trim() || site.length > 80) {
      throw new Error('请选择本站确认的读者资源正式交件。');
    }
    return { ...parsedDelivery(delivery), resourcePlan: { site, id: planId } };
  }
  if (candidate?.type !== 'smoke-service-transfer') return parsedDelivery(candidate);
  const { id, site, smokeId, project, releasedAt, delivery } = candidate;
  if (!VALID_ID.test(id ?? '') || !VALID_ID.test(smokeId ?? '') || typeof site !== 'string' || !site.trim()
      || typeof project !== 'string' || !project.trim() || typeof releasedAt !== 'string'
      || !Number.isFinite(Date.parse(releasedAt))) {
    throw new Error('请选择现场发出的正式移交件。');
  }
  return { ...parsedDelivery(delivery), transfer: { id, site, smokeId, project, releasedAt } };
}

export function confirmDelivery(site, delivery, visibleMarkup) {
  if (!site.trim()) throw new Error('请输入接手站点。');
  if (delivery.resourcePlan && delivery.resourcePlan.site !== site.trim()) {
    throw new Error('这份正式交件指定了其他接手站点。');
  }
  if (delivery.transfer && delivery.transfer.site !== site.trim()) {
    throw new Error('该移交件指定了其他接手站点。');
  }
  const receipt = readReceipt(delivery.version, delivery.buildId);
  if (receipt?.buildId !== delivery.buildId) throw new Error('请先在接收设备核验并签发同一构建的公开回执。');
  const record = { site: site.trim(), ...createDelivery(delivery, visibleMarkup), receivedAt: new Date().toISOString() };
  if (delivery.transfer) record.transfer = delivery.transfer;
  if (delivery.resourcePlan) record.resourcePlan = delivery.resourcePlan;
  if (delivery.readerRoute) record.readerRoute = delivery.readerRoute;
  const records = readRecords(HANDOVERS);
  localStorage.setItem(HANDOVERS, JSON.stringify({ ...records, [record.site]: record }));
  return record;
}

export function findDelivery(site) {
  const records = readRecords(HANDOVERS);
  return Object.hasOwn(records, site) ? records[site] : undefined;
}
