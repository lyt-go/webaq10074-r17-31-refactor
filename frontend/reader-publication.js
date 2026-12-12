import { PUBLIC_NOTICE_FILE, findNotice, readableNotices } from './notices.js';

const BUILD_ID = /^[a-f0-9]{64}$/;

// 制包时注入公开读者页的构建标识；本地开发环境没有该 meta。
export function currentBuildId() {
  const content = document.querySelector('meta[name="release-build-id"]')?.content?.trim();
  return content && BUILD_ID.test(content) ? content : undefined;
}

function validNotice(notice) {
  return notice && typeof notice === 'object' && typeof notice.version === 'string'
    && BUILD_ID.test(notice.buildId ?? '') && typeof notice.markup === 'string'
    && typeof notice.publishedAt === 'string' && Number.isFinite(Date.parse(notice.publishedAt));
}

async function readBundle(url) {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error(`读者数据不可读：${response.status}`);
  const bundle = await response.json();
  if (bundle?.type !== 'public-reader-notices' || bundle.formatVersion !== 1
      || !Array.isArray(bundle.notices)) {
    throw new Error('读者简报数据格式不正确。');
  }
  return bundle.notices.filter(validNotice);
}

// 公开读者页的简报来源。
// 1) 同构建制包数据（/builds/<构建>/reader-notices.json）：切换目录后，已返回的旧页面
//    仍按自己的构建标识取回当班正文；
// 2) 同目录相对数据：单构建部署沿用；
// 3) 本机 localStorage：开发环境及旧流程沿用。
export async function loadPublicNotices() {
  const buildId = currentBuildId();
  const local = readableNotices();
  if (!buildId) return local;

  const attempts = [`/builds/${buildId}/${PUBLIC_NOTICE_FILE}`, `./${PUBLIC_NOTICE_FILE}`];
  for (const url of attempts) {
    try {
      const notices = await readBundle(url);
      if (notices.some(notice => notice.buildId === buildId)) {
        // 公开目录数据为准；本机已发布的其他构建仍保留在选项中。
        const foreign = local.filter(notice => notice.buildId !== buildId);
        return [...notices, ...foreign];
      }
    } catch {
      // 尝试下一个来源。
    }
  }
  return local;
}

// 读者页按“版本 + 当前构建”定位正文，避免同版本两次构建之间串稿。
// 页面带构建标识时绝不跨构建回退；无标识的本地开发环境才按版本取稿。
export function pickNotice(notices, version, buildId = currentBuildId()) {
  if (buildId) {
    return notices.find(notice => notice.version === version && notice.buildId === buildId);
  }
  return notices.find(notice => notice.version === version);
}

export function noticeOptionValue(notice) {
  return `${notice.version}/${notice.buildId}`;
}

export { findNotice };
