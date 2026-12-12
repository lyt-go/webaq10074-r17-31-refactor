import { readFile, realpath, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { extname, isAbsolute, join, relative, resolve } from 'node:path';
import { createMediaCabinet } from './media-cabinet.mjs';
import { chooseEncoding, compressionRules } from './reader-compression.mjs';
import { readerDeployments, readerPath, scopeReaderAssets } from './reader-deployments.mjs';

const [directory, configFile, portArgument] = process.argv.slice(2);
if (!directory || !configFile) {
  throw new Error('用法：node scripts/serve-release.mjs <版本目录或公开目录> <读者入口配置> [端口]');
}

const requestedRoot = resolve(directory);
// 支持传入版本根目录（.release-artifacts/3.2.0，含 builds/）或单个公开目录。
const multiBuild = existsSync(join(requestedRoot, 'builds.json'));
const buildRoots = [];
if (multiBuild) {
  const index = JSON.parse(await readFile(join(requestedRoot, 'builds.json'), 'utf8'));
  for (const buildId of index.builds ?? []) {
    const publicRoot = join(requestedRoot, 'builds', buildId, 'public');
    if (existsSync(join(publicRoot, 'release-manifest.json'))) buildRoots.push({ buildId, publicRoot });
  }
  if (!buildRoots.length) throw new Error('版本目录下没有完整的构建公开目录。');
} else {
  const manifest = JSON.parse(await readFile(join(requestedRoot, 'release-manifest.json'), 'utf8'));
  buildRoots.push({ buildId: manifest.buildId, publicRoot: requestedRoot });
}
const manifests = new Map();
for (const item of buildRoots) {
  const manifest = JSON.parse(await readFile(join(item.publicRoot, 'release-manifest.json'), 'utf8'));
  manifests.set(item.buildId, manifest);
}
const config = JSON.parse(await readFile(configFile, 'utf8'));
const compressionFile = process.env.READER_COMPRESSION_RULES;
const compression = compressionFile ? compressionRules(JSON.parse(await readFile(compressionFile, 'utf8'))) : new Map();
const cabinetPath = process.env.STATION_MEDIA_CABINET;
const cabinet = cabinetPath ? createMediaCabinet(resolve(cabinetPath)) : undefined;
const workbench = new Set(['/public_path', '/compression']);
const types = new Map([['.html','text/html; charset=utf-8'], ['.js','text/javascript; charset=utf-8'],
  ['.css','text/css; charset=utf-8'], ['.json','application/json'], ['.txt','text/plain; charset=utf-8']]);
// 合并各构建的文件清单：文件名带内容哈希，切换目录后旧页面在途脚本仍能从任一构建命中。
const files = new Set();
for (const manifest of manifests.values()) {
  for (const entry of manifest.files) files.add('/' + entry.path);
}
const deployments = readerDeployments(config, files, new Set([...workbench, '/station-media']), compression);

// 解析 /builds/<构建标识>/<文件> 形式的构建专属请求。调试映射只在私有调试目录保管，
// 任何公开入口都不得读出。
function scopedBuild(pathname) {
  const match = /^\/builds\/([a-f0-9]{64})\/(.+)$/.exec(pathname);
  if (!match || /\.map$/i.test(match[2])) return undefined;
  const located = buildRoots.find(item => item.buildId === match[1]);
  return located ? { buildId: match[1], publicRoot: located.publicRoot, path: '/' + match[2] } : undefined;
}

async function resolveFile(pathname) {
  const scoped = scopedBuild(pathname);
  if (scoped) {
    const actual = join(scoped.publicRoot, '.' + scoped.path);
    return existsSync(actual) ? { actual: await realpath(actual), publicRoot: scoped.publicRoot } : undefined;
  }
  // 根清单沿用当班（最新）构建的清单。
  if (pathname === '/release-manifest.json') {
    const actual = join(buildRoots[0].publicRoot, '/release-manifest.json');
    return existsSync(actual) ? { actual: await realpath(actual), publicRoot: buildRoots[0].publicRoot } : undefined;
  }
  // 先查当班（最新）构建，再回退到同版本的较早构建，保证切换窗口内在途资源可加载。
  for (const item of buildRoots) {
    if (!manifests.get(item.buildId).files.some(entry => '/' + entry.path === pathname)) continue;
    const candidate = join(item.publicRoot, '.' + pathname);
    if (existsSync(candidate) && (await stat(candidate)).isFile()) {
      return { actual: await realpath(candidate), publicRoot: item.publicRoot };
    }
  }
  return undefined;
}

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://localhost');
    if (cabinet && await cabinet(request, response, url)) return;
    const route = deployments.routes.get(url.pathname);
    if (route || url.pathname === deployments.legacyPath) {
      const destination = (route?.root ?? '') + readerPath;
      response.writeHead(302, {Location: destination + url.search, 'Cache-Control':'no-store'}).end();
      return;
    }
    const deployment = deployments.scopes.get(url.pathname.split('/')[1]);
    const requestedPath = deployment ? url.pathname.slice(deployment.root.length) : url.pathname;
    const path = requestedPath === '/' || workbench.has(requestedPath) ? '/index.html' : requestedPath;
    const isManifest = path === '/release-manifest.json'
      || /^\/builds\/[a-f0-9]{64}\/release-manifest\.json$/.test(path);
    if (/\.map$/i.test(path)) {
      response.writeHead(404).end();
      return;
    }
    const known = files.has(path) || isManifest || scopedBuild(path);
    if (!known) {
      response.writeHead(404).end();
      return;
    }
    const located = await resolveFile(path);
    const actual = located?.actual;
    const inside = actual && relative(await realpath(located.publicRoot), actual);
    if (!actual || !inside || isAbsolute(inside) || inside === '..' || inside.startsWith('../')
        || !(await stat(actual)).isFile()) {
      response.writeHead(404).end();
      return;
    }
    const extension = extname(path);
    const rule = (deployment?.compression ?? compression).get(extension);
    const encoding = chooseEncoding(rule, request.headers['accept-encoding']);
    if (!encoding) {
      response.writeHead(406, { Vary: 'Accept-Encoding', 'Cache-Control': 'no-store' }).end();
      return;
    }
    const original = await readFile(actual);
    const raw = deployment && path.endsWith(readerPath)
      ? Buffer.from(scopeReaderAssets(original.toString('utf8'), deployment)) : original;
    const bytes = encoding === 'identity' ? raw : await rule.encode(raw, rule.level);
    const headers = {
      'Content-Type': types.get(extension) ?? 'application/octet-stream',
      'Content-Length': bytes.length,
      'Cache-Control': 'no-store',
    };
    if (rule) headers.Vary = 'Accept-Encoding';
    if (encoding !== 'identity') headers['Content-Encoding'] = encoding;
    response.writeHead(200, headers).end(request.method === 'HEAD' ? undefined : bytes);
  } catch {
    response.writeHead(404).end();
  }
});

server.listen(Number(portArgument ?? 5819), '127.0.0.1', () => {
  console.log(`当班构建 ${buildRoots[0].buildId}，同版本保留 ${buildRoots.length} 个构建。`);
  for (const path of deployments.legacyPath ? [deployments.legacyPath] : deployments.routes.keys()) {
    console.log(`公开读者入口 http://127.0.0.1:${server.address().port}${path}`);
  }
});
