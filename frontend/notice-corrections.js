import { readableNotices } from './notices.js';

export const CORRECTION_PREFIX = 'release-verify-desk:notice-correction:';

function correctionKey(id) {
  return CORRECTION_PREFIX + id;
}

export function readCorrection(id) {
  const raw = localStorage.getItem(correctionKey(id));
  return raw ? JSON.parse(raw) : undefined;
}

export function corrections() {
  return Object.keys(localStorage)
    .filter(key => key.startsWith(CORRECTION_PREFIX))
    .map(key => readCorrection(key.slice(CORRECTION_PREFIX.length)))
    .filter(Boolean)
    .sort((first, second) => second.submittedAt.localeCompare(first.submittedAt));
}

export function sameNotice(first, second) {
  return Boolean(first && second && first.version === second.version
    && first.buildId === second.buildId && first.publishedAt === second.publishedAt
    && first.markup === second.markup);
}

export function submitCorrection(source, comment) {
  const message = comment.trim();
  if (!message || message.length > 200) {
    throw new Error('勘误说明须在 1 到 200 个字以内。');
  }
  const current = readableNotices().find(notice => notice.version === source.version
    && notice.buildId === source.buildId);
  if (!sameNotice(current, source)) {
    throw new Error('正式简报已更新。请核对当前正文后重新提出勘误。');
  }
  const correction = {
    id: crypto.randomUUID(),
    submittedAt: new Date().toISOString(),
    source,
    message,
  };
  localStorage.setItem(correctionKey(correction.id), JSON.stringify(correction));
  return correction;
}

export function completeCorrection(correction, notice) {
  correction.resolved = {
    version: notice.version,
    buildId: notice.buildId,
    publishedAt: notice.publishedAt,
  };
  localStorage.setItem(correctionKey(correction.id), JSON.stringify(correction));
}

export function reviewCorrectionAgainstCurrent(id, notice) {
  const correction = readCorrection(id);
  const current = readableNotices().find(entry => entry.version === notice?.version
    && entry.buildId === notice?.buildId);
  if (!correction || correction.resolved || !sameNotice(notice, current)
      || correction.source.version !== notice.version || sameNotice(correction.source, notice)) {
    throw new Error('原勘误或现刊有变化，请重新核对。');
  }
  const reviewed = { ...correction, reviewedAgainst: current };
  localStorage.setItem(correctionKey(id), JSON.stringify(reviewed));
  return reviewed;
}

export function correctionPublication(correction) {
  const resolved = correction?.resolved;
  if (!resolved) return undefined;
  return readableNotices().find(notice => notice.version === resolved.version
    && notice.buildId === resolved.buildId && notice.publishedAt === resolved.publishedAt);
}
