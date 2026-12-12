import { readReceipt, readRecords } from './release-evidence.js';
import { createDelivery, readDelivery } from './handover-store.js';
import { ATTACHMENTS } from './reader-attachment.js';

export const RESOURCE_PLANS = 'release-verify-desk:reader-resource-plans';
export const PLAN_ATTACHMENTS = {
  ...ATTACHMENTS,
  transit: { title: '北岭换乘示例图说明', file: 'transit.txt' },
  services: { title: '北岭服务台示例说明', file: 'services.txt' },
};
const PLAN = 'reader-resource-plan';
const HASH = /^[a-f0-9]{64}$/;
const ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

export function resourcePlanPath(name) {
  if (!Object.hasOwn(PLAN_ATTACHMENTS, name)) throw new Error('请选择已有的读者现场说明。');
  return 'reader-attachments/' + PLAN_ATTACHMENTS[name].file;
}

function identity(delivery, site) {
  return JSON.stringify([site, delivery.version, delivery.buildId, delivery.publishedAt]);
}

export function resourcePlanFor(notice, site) {
  return notice ? readRecords(RESOURCE_PLANS)[identity(notice, site)] : undefined;
}

function selectedFiles(manifest, names) {
  return names.map(name => {
    const path = resourcePlanPath(name);
    const file = manifest.files.find(entry => entry.path === path);
    if (!file) throw new Error('所选公开目录没有这份现场说明。');
    return { name, bytes: file.bytes, sha256: file.sha256 };
  });
}

export function createResourcePlan(notice, manifest, site, names, preload, budget) {
  if (manifest.version !== notice.version || manifest.buildId !== notice.buildId) {
    throw new Error('请选用本次正式简报对应的公开目录。');
  }
  return readResourcePlan(JSON.stringify({
    type: PLAN, formatVersion: 1, id: crypto.randomUUID(), site: site.trim(),
    delivery: createDelivery(notice, notice.markup), files: selectedFiles(manifest, names),
    budget, preload,
  }));
}

export function readResourcePlan(text) {
  const item = JSON.parse(text);
  if (item?.type !== PLAN || item.formatVersion !== 1 || !ID.test(item.id ?? '') ||
      typeof item.site !== 'string' || !item.site.trim() || item.site !== item.site.trim() || item.site.length > 80 ||
      !Number.isSafeInteger(item.budget) || item.budget < 0 || item.budget > 10 * 1024 * 1024 ||
      !Array.isArray(item.files) || item.files.length !== 2) {
    throw new Error('请选择对应的读者资源计划。');
  }
  const files = item.files.map(file => {
    resourcePlanPath(file?.name);
    if (!Number.isSafeInteger(file.bytes) || file.bytes <= 0 || !HASH.test(file.sha256 ?? '')) {
      throw new Error('现场说明缺少文件大小或校验值。');
    }
    return { name: file.name, bytes: file.bytes, sha256: file.sha256 };
  });
  const preloaded = files.find(file => file.name === item.preload);
  if (files[0].name === files[1].name || (item.preload !== '' && (!preloaded || preloaded.bytes > item.budget))) {
    throw new Error('说明必须互不相同，且预载说明不得超过首屏预算。');
  }
  return {
    type: PLAN, formatVersion: 1, id: item.id, site: item.site,
    delivery: readDelivery(JSON.stringify(item.delivery)), files, budget: item.budget, preload: item.preload,
  };
}

export function verifyResourcePlan(plan, manifest, site) {
  const { delivery } = plan;
  if (site.trim() !== plan.site) throw new Error('请选择指定接手站的资源计划。');
  if (manifest.version !== delivery.version || manifest.buildId !== delivery.buildId ||
      readReceipt(delivery.version, delivery.buildId)?.buildId !== delivery.buildId) {
    throw new Error('请先在本站验收签发计划所对应的公开目录。');
  }
  const expected = selectedFiles(manifest, plan.files.map(file => file.name));
  if (JSON.stringify(expected) !== JSON.stringify(plan.files)) throw new Error('计划说明与本次公开目录不一致。');
}

export function activateResourcePlan(plan, manifest, site) {
  verifyResourcePlan(plan, manifest, site);
  const records = readRecords(RESOURCE_PLANS);
  const key = identity(plan.delivery, site.trim());
  if (records[key]?.id === plan.id) return records[key];
  const current = { ...plan, confirmedAt: new Date().toISOString() };
  localStorage.setItem(RESOURCE_PLANS, JSON.stringify({ ...records, [key]: current }));
  return current;
}
