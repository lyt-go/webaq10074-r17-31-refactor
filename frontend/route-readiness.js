import { readRecords } from './release-evidence.js';
import { noticeOption, readableNotices, selectedNotice } from './notices.js';
import { downloadJSON } from './json-download.js';
import { renderBulletin } from './bulletin.js';
import { confirmDelivery, createDelivery, downloadDelivery, readDelivery } from './handover-store.js';
import {
  acceptedRouteRequests, acceptRouteRequest, fulfillRouteRequest, localRouteRequest, matchesReaderDestination, matchesRequestedRoute,
  publicAlias, readRouteRequest, scopedReaderPath,
} from './route-commitment.js';

const READER_PATH = '/release-notice.html';
const ROUTE_TYPE = 'public-reader-route';
const alias = document.querySelector('#route-alias');
const release = document.querySelector('#route-release');
const run = document.querySelector('#route-run');
const result = document.querySelector('#route-result');
const exportButton = document.querySelector('#route-export');
const deployment = document.querySelector('#route-deployment');
const deploymentGroup = document.querySelector('#route-deployment-group');
const deploymentPaths = document.querySelector('#route-deployment-paths');
const input = document.querySelector('#route-import');
const importResult = document.querySelector('#route-import-result');
const readerLink = document.querySelector('#route-reader-link');
const preview = document.querySelector('#route-preview');
const handover = document.querySelector('#route-handover');
const requestAccept = document.querySelector('#route-request-accept');
const requestIssued = document.querySelector('#route-request-issued');
const requestSelect = document.querySelector('#route-request-select');
const requestDownload = document.querySelector('#route-request-download');
const requestRun = document.querySelector('#route-request-run');
const requestReceive = document.querySelector('#route-request-receive');
const requestFile = document.querySelector('#route-request-file');
const requestReceiver = document.querySelector('#route-request-receiver');
const requestIntake = document.querySelector('#route-request-intake');
const requestIntakeResult = document.querySelector('#route-request-intake-result');

let checked;
let imported;
let importedDelivery;
let incomingRequest;
let requestedSheet;
let receivingRequest = false;
let cancelPreview;
let checkAttempt = 0;

function aliasRows() {
  const rows = readRecords('release-verify-desk:entries').public_path;
  if (!Array.isArray(rows)) return [];
  return rows.filter(row => row.status === '已确认' && row['原始路径'] === READER_PATH &&
    row['映射规则'] === '别名映射' && publicAlias(row['公开路径']));
}

function hasAlias(path) {
  return aliasRows().some(row => row['公开路径'] === path);
}

function currentNotice({ version, buildId, publishedAt }) {
  return readableNotices().find(current => current.version === version &&
    current.buildId === buildId && current.publishedAt === publishedAt);
}

function isCurrent(record) {
  return Boolean(record && hasAlias(record.path) && currentNotice(record));
}

function urlFor({ path, version }) {
  const url = new URL(path, location.origin);
  url.searchParams.set('version', version);
  return url;
}

function setOptions(element, options) {
  const previous = element.value;
  element.replaceChildren(...options.map(value => new Option(value, value)));
  if (options.includes(previous)) element.value = previous;
}

function resetCheck() {
  checkAttempt += 1;
  checked = undefined;
  exportButton.disabled = true;
  cancelPreview?.();
  preview.replaceChildren();
}

function groupSelection() {
  return Array.from(deploymentPaths.selectedOptions, option => option.value);
}

function refreshGroupAction() {
  const selected = groupSelection();
  const scopes = new Set(selected.map(path => path.split('/')[1]));
  deploymentGroup.disabled = !release.value || scopes.size < 2 || scopes.size !== selected.length;
}

function refreshDeploymentPaths() {
  const previous = new Set(groupSelection());
  const options = Array.from(alias.options, ({ value }) => value).filter(path => {
    const destination = scopedReaderPath(path);
    return destination && destination !== path;
  });
  deploymentPaths.replaceChildren(...options.map(path => new Option(path, path, false, previous.has(path))));
  refreshGroupAction();
}

function refreshSelections() {
  setOptions(alias, [...new Set(aliasRows().map(row => row['公开路径']))]);
  setOptions(release, readableNotices().map(notice => noticeOption(notice).value));
  run.disabled = !alias.value || !release.value;
  requestAccept.disabled = run.disabled;
  deployment.disabled = run.disabled;
  refreshDeploymentPaths();
  if (run.disabled) result.textContent = '需要已确认的本站读者别名和一份正式简报。';
  if (checked && !isCurrent(checked)) {
    resetCheck();
    result.textContent = '公开路径或正式简报已改变，请重新预检。';
  }
  if (imported && !isCurrent(imported)) {
    imported = undefined;
    readerLink.hidden = true;
    readerLink.removeAttribute('href');
    importResult.textContent = '公开路径或正式简报已改变，请重新预检。';
  }
}

function refreshAcceptedRequests(selected = requestSelect.value) {
  const requests = acceptedRouteRequests();
  const options = requests.map(request => new Option(
    `${request.site} · ${request.path} · ${request.version} · ${request.acceptedAt}`, request.id));
  requestSelect.replaceChildren(...(options.length ? options : [new Option('暂无已受理申请', '')]));
  if (requests.some(request => request.id === selected)) requestSelect.value = selected;
  requestDownload.disabled = !requestSelect.value;
  requestRun.disabled = !requestSelect.value;
}

function verifyInBrowser(record) {
  const notice = currentNotice(record);
  if (!notice || !hasAlias(record.path)) {
    return Promise.reject(new Error('公开路径或正式简报已改变，请重新预检。'));
  }
  const url = urlFor(record);
  const frame = document.createElement('iframe');
  frame.title = '实际公开读者页';
  frame.width = '100%';
  frame.height = '300';
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(new Error('没有在等待期间收到完整读者页。')), 6000);
    function finish(error, observation) {
      clearTimeout(timer);
      cancelPreview = undefined;
      if (error) {
        frame.remove();
        reject(error);
      } else resolve(observation);
    }
    cancelPreview = () => finish(new DOMException('已取消预检', 'AbortError'));
    frame.addEventListener('load', () => {
      try {
        const loaded = new URL(frame.contentWindow.location.href);
        const document = frame.contentDocument;
        const navigation = frame.contentWindow.performance.getEntriesByType('navigation')[0];
        const status = navigation?.responseStatus;
        const article = document?.querySelector('#reader-notice');
        const direct = loaded.pathname === url.pathname;
        const redirected = matchesReaderDestination(record.path, loaded.pathname) && navigation?.redirectCount > 0;
        const sameReader = loaded.origin === url.origin && (direct || redirected)
          && loaded.searchParams.get('version') === record.version;
        if (!sameReader || (status !== undefined && status !== 200) ||
          ![record.version, `${record.version}/${record.buildId}`]
            .includes(document?.querySelector('#reader-version')?.value) ||
          article?.innerHTML !== notice.markup || !article.textContent.trim() || !isCurrent(record)) {
          throw new Error('公开地址未打开对应的正式读者正文。');
        }
        const entry = document?.querySelector('script[type="module"][src]');
        const assetUrl = entry && new URL(entry.getAttribute('src'), loaded);
        const transfer = assetUrl && frame.contentWindow.performance.getEntriesByName(assetUrl.href)
          .find(item => item.entryType === 'resource' && item.encodedBodySize > 0 && item.transferSize > 0);
        const entryTransfer = transfer ? { bytes: transfer.encodedBodySize } : undefined;
        if (record.maxEntryBytes !== undefined && !entryTransfer) {
          throw new Error('没有测到实际入口脚本传输，请重新预检。');
        }
        finish(undefined, { markup: article.innerHTML, entryTransfer,
          entryProof: redirected ? { from: record.path, to: loaded.pathname,
            redirectCount: navigation.redirectCount, verifiedAt: new Date().toISOString() } : undefined });
      } catch {
        finish(new Error('公开地址未打开对应的正式读者正文。'));
      }
    }, { once: true });
    frame.src = url.href;
    preview.replaceChildren(frame);
  });
}

function selectedRoute() {
  const notice = selectedNotice(release.value);
  if (!notice || !hasAlias(alias.value)) return;
  const { version, buildId, publishedAt } = notice;
  return { path: alias.value, version, buildId, publishedAt };
}

async function runCheck(record) {
  resetCheck();
  const attempt = checkAttempt;
  const notice = currentNotice(record);
  result.textContent = '正在打开实际公开地址。';
  try {
    const { markup, entryProof, entryTransfer } = await verifyInBrowser(record);
    if (attempt !== checkAttempt || !isCurrent(record)) return;
    if (record.maxEntryBytes !== undefined && entryTransfer.bytes > record.maxEntryBytes) {
      result.textContent = `已读到正式正文，入口脚本实收 ${entryTransfer.bytes} 字节，超出申请的 ${record.maxEntryBytes} 字节。`;
      return;
    }
    checked = { ...record, formatVersion: entryProof ? 3 : 2, entryTransfer,
      entryProof, delivery: createDelivery(notice, markup) };
    exportButton.disabled = false;
    result.textContent = `已核对 ${record.path} 的 ${record.version} 正式正文。` +
      (entryTransfer ? ` 入口脚本实收 ${entryTransfer.bytes} 字节。` : '');
  } catch (error) {
    if (error.name !== 'AbortError') result.textContent = error.message;
  }
}

document.querySelector('#route-check').addEventListener('submit', event => {
  event.preventDefault();
  const route = selectedRoute();
  if (route) void runCheck({ type: ROUTE_TYPE, formatVersion: 2, ...route });
});

deployment.addEventListener('click', () => {
  const selected = selectedRoute();
  if (!selected) return;
  downloadJSON({type:'public-reader-deployment', formatVersion:1, path:selected.path,
    destination:READER_PATH}, 'reader-deployment.json');
});

deploymentPaths.addEventListener('change', refreshGroupAction);
document.querySelector('#route-deployment-group-form').addEventListener('submit', event => {
  event.preventDefault();
  if (deploymentGroup.disabled) return;
  const routes = groupSelection().map(path => ({ path, destination: READER_PATH }));
  downloadJSON({ type: 'public-reader-deployment', formatVersion: 2, routes }, 'reader-deployments.json');
});

function downloadRequest(request) {
  downloadJSON(request, `route-request-${request.id}.json`);
}

document.querySelector('#route-request-form').addEventListener('submit', event => {
  event.preventDefault();
  try {
    const route = selectedRoute();
    if (!route) throw new Error('请选择已确认的公开路径和正式简报。');
    const site = document.querySelector('#route-request-site').value;
    const budget = document.querySelector('#route-request-budget');
    const maxEntryBytes = budget.value === '' ? undefined : budget.valueAsNumber;
    const request = acceptRouteRequest(route, site, maxEntryBytes);
    requestIssued.textContent = `已受理 ${request.site} 的 ${request.path} 预检申请 ${request.id}。`;
    refreshAcceptedRequests(request.id);
    downloadRequest(request);
  } catch (error) {
    requestIssued.textContent = error.message;
  }
});

requestDownload.addEventListener('click', () => {
  const request = localRouteRequest(requestSelect.value);
  if (request) downloadRequest(request);
});

requestRun.addEventListener('click', () => {
  const request = localRouteRequest(requestSelect.value);
  if (!request) return;
  const { path, version, buildId, publishedAt, site, id: requestId, maxEntryBytes } = request;
  void runCheck({ type: ROUTE_TYPE, formatVersion: 2, path, version, buildId, publishedAt, site, requestId, maxEntryBytes });
});

exportButton.addEventListener('click', () => {
  if (!isCurrent(checked)) {
    resetCheck();
    result.textContent = '公开路径或正式简报已改变，请重新预检。';
    return;
  }
  downloadJSON(checked, `public-route-${checked.version}.json`);
});

input.addEventListener('change', async () => {
  const file = input.files[0];
  imported = undefined;
  importedDelivery = undefined;
  requestedSheet = undefined;
  handover.hidden = true;
  requestReceive.hidden = true;
  requestIntakeResult.textContent = '';
  refreshRequestIntake();
  resetCheck();
  readerLink.hidden = true;
  readerLink.removeAttribute('href');
  importResult.textContent = '';
  if (!file) return;
  try {
    const value = JSON.parse(await file.text());
    if (input.files[0] !== file) return;
    if (value?.type !== ROUTE_TYPE || ![1, 2, 3].includes(value.formatVersion) || !publicAlias(value.path)) {
      throw new Error('请选择可读取的公开路由单。');
    }
    const record = { path: value.path, version: value.version, buildId: value.buildId, publishedAt: value.publishedAt };
    if (value.formatVersion === 2 || value.formatVersion === 3) {
      if (value.formatVersion === 3) {
        const proof = value.entryProof;
        if (proof?.from !== record.path || !matchesReaderDestination(record.path, proof.to) ||
            !Number.isSafeInteger(proof.redirectCount) || proof.redirectCount < 1 ||
            !Number.isFinite(Date.parse(proof.verifiedAt))) {
          throw new Error('路由单未记录与本站入口对应的真实重定向。');
        }
      }
      const delivery = readDelivery(JSON.stringify(value.delivery));
      if (['version', 'buildId', 'publishedAt'].some(field => delivery[field] !== record[field])) {
        throw new Error('路由单和站点交件的正式发布身份不同。');
      }
      const rendered = document.createElement('article');
      renderBulletin(rendered, delivery.markup);
      const localNotice = currentNotice(record);
      if (!rendered.textContent.trim() || rendered.innerHTML !== delivery.markup ||
        (localNotice && localNotice.markup !== delivery.markup)) {
        throw new Error('路由单没有与正式发布相符的可读站点交件。');
      }
      importedDelivery = delivery;
      if (value.requestId !== undefined) {
        requestedSheet = { ...record, requestId: value.requestId, site: value.site, delivery,
          maxEntryBytes: value.maxEntryBytes, entryTransfer: value.entryTransfer };
        requestReceive.hidden = false;
        refreshRequestIntake();
      } else {
        handover.hidden = false;
      }
    }
    if (!isCurrent(record)) {
      if (importedDelivery) {
        importResult.textContent = '已读取原次站点交件。本机还没有可复核的公开路径或正式稿，请按本站接班流程办理。';
        return;
      }
      throw new Error('路由单与本站的公开路径或正式简报不相符。');
    }
    const attempt = checkAttempt;
    await verifyInBrowser(record);
    if (input.files[0] !== file || attempt !== checkAttempt || !isCurrent(record)) return;
    imported = record;
    readerLink.href = urlFor(record).href;
    readerLink.hidden = false;
    importResult.textContent = `已复核 ${record.path} 的 ${record.version} 正式正文。`;
  } catch (error) {
    if (input.files[0] === file && error.name !== 'AbortError') importResult.textContent = error.message;
  }
});

document.querySelector('#route-delivery-download').addEventListener('click', () => {
  if (importedDelivery && !requestedSheet) downloadDelivery(importedDelivery);
});

function refreshRequestIntake() {
  requestIntake.disabled = receivingRequest || !requestedSheet || !incomingRequest ||
    requestReceiver.value.trim() !== incomingRequest.site || !matchesRequestedRoute(requestedSheet, incomingRequest);
}

requestFile.addEventListener('change', async () => {
  const file = requestFile.files[0];
  incomingRequest = undefined;
  requestIntakeResult.textContent = '';
  refreshRequestIntake();
  if (!file) return;
  try {
    const request = readRouteRequest(await file.text());
    if (requestFile.files[0] !== file) return;
    incomingRequest = request;
    requestIntakeResult.textContent = matchesRequestedRoute(requestedSheet, request)
      ? `已核对 ${request.site} 的预检申请。`
      : '路由单与已受理的本站申请不符。';
  } catch (error) {
    if (requestFile.files[0] === file) requestIntakeResult.textContent = error.message;
  }
  refreshRequestIntake();
});

requestReceiver.addEventListener('input', refreshRequestIntake);

requestIntake.addEventListener('click', async () => {
  if (requestIntake.disabled) return;
  const sheet = requestedSheet;
  const request = incomingRequest;
  receivingRequest = true;
  refreshRequestIntake();
  try {
    const intake = await fulfillRouteRequest(sheet, request, requestReceiver.value, () => {
      const readerRoute = { path: request.path, requestId: request.id };
      return confirmDelivery(request.site, { ...sheet.delivery, readerRoute }, sheet.delivery.markup);
    });
    if (sheet === requestedSheet && request === incomingRequest) {
      requestIntakeResult.textContent = `${intake.site} 已按申请领取本站交件，领取时间 ${intake.receivedAt}。`;
    }
  } catch (error) {
    if (sheet === requestedSheet && request === incomingRequest) requestIntakeResult.textContent = error.message;
  } finally {
    receivingRequest = false;
    refreshRequestIntake();
  }
});

readerLink.addEventListener('click', event => {
  if (isCurrent(imported)) return;
  event.preventDefault();
  refreshSelections();
});

for (const select of [alias, release]) {
  select.addEventListener('change', () => {
    resetCheck();
    result.textContent = '';
  });
}
window.addEventListener('storage', () => {
  refreshSelections();
  refreshAcceptedRequests();
});
refreshSelections();
refreshAcceptedRequests();
