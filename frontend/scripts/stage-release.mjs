import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { build } from 'vite';

const [version, bundleArgument] = process.argv.slice(2);
if (!version || !/^[0-9]+\.[0-9]+\.[0-9]+(?:[-+][\da-z.-]+)?$/i.test(version)) {
  console.error('用法：npm run stage-release -- 3.2.0 [读者简报数据.json]');
  process.exitCode = 1;
} else {
  await stage(version, bundleArgument);
}

async function readNoticeBundle(bundlePath, targetBuild) {
  if (!bundlePath) return undefined;
  const bundle = JSON.parse(await readFile(resolve(bundlePath), 'utf8'));
  if (bundle?.type !== 'public-reader-notices' || bundle.formatVersion !== 1
      || !Array.isArray(bundle.notices)) {
    throw new Error('请选择编辑台导出的读者简报数据。');
  }
  const notices = bundle.notices.filter(notice => notice
    && typeof notice.version === 'string' && /^[a-f0-9]{64}$/.test(notice.buildId)
    && typeof notice.markup === 'string' && typeof notice.publishedAt === 'string'
    && Number.isFinite(Date.parse(notice.publishedAt)));
  if (!notices.some(notice => notice.buildId === targetBuild)) {
    throw new Error('读者简报数据中没有本次构建的正式简报，请先在编辑台发布并重新导出。');
  }
  return { type: bundle.type, formatVersion: bundle.formatVersion, notices };
}

async function stage(version, bundlePath) {
  const versionRoot = resolve('.release-artifacts', version);
  const root = dirname(versionRoot);
  await mkdir(root, { recursive: true });
  const work = await mkdtemp(join(root, '.stage-'));
  try {
    process.env.INTERNAL_DEBUG = '1';
    await build({ build: { outDir: join(work, 'compiled') } });

    const compiled = join(work, 'compiled');
    const packageRoot = join(work, 'package');
    const publicRoot = join(packageRoot, 'public');
    const supportRoot = join(packageRoot, 'support');
    await mkdir(publicRoot, { recursive: true });
    await mkdir(supportRoot, { recursive: true });

    const publicAssets = [];
    const diagnosticAssets = [];
    const paths = (await readdir(compiled, { recursive: true, withFileTypes: true }))
      .filter(entry => entry.isFile())
      .map(entry => join(entry.parentPath.slice(compiled.length + 1), entry.name))
      .sort();

    const digest = data => createHash('sha256').update(data).digest('hex');
    for (const path of paths) {
      const file = join(compiled, path);
      const data = await readFile(file);
      const isMap = path.endsWith('.map');
      const destination = join(isMap ? supportRoot : publicRoot, path);
      await mkdir(dirname(destination), { recursive: true });
      await cp(file, destination);
      (isMap ? diagnosticAssets : publicAssets).push({ path, bytes: data.length, sha256: digest(data) });
    }

    const buildId = digest(JSON.stringify(publicAssets));

    // 公开读者页只注入构建标识，不附带任何源码或调试信息。
    for (const entry of publicAssets) {
      if (!entry.path.endsWith('.html')) continue;
      const file = join(publicRoot, entry.path);
      const before = await readFile(file, 'utf8');
      if (!before.includes('name="release-build-id"')) {
        const after = before.replace(/<head>/i,
          `<head>\n  <meta name="release-build-id" content="${buildId}">`);
        await writeFile(file, after, 'utf8');
        const data = await readFile(file);
        const item = publicAssets.find(asset => asset.path === entry.path);
        item.bytes = data.length;
        item.sha256 = digest(data);
      }
    }

    // 随公开目录制包的读者简报数据；不含调试映射、行列或源码。
    const noticeBundle = await readNoticeBundle(bundlePath, buildId);
    if (noticeBundle) {
      const file = join(publicRoot, 'reader-notices.json');
      const data = Buffer.from(JSON.stringify(noticeBundle, null, 2));
      await writeFile(file, data);
      publicAssets.push({ path: 'reader-notices.json', bytes: data.length, sha256: digest(data) });
      publicAssets.sort((first, second) => first.path.localeCompare(second.path));
    }

    await writeFile(join(publicRoot, 'release-manifest.json'),
      JSON.stringify({ version, buildId, files: publicAssets }, null, 2));
    await writeFile(join(supportRoot, 'support-manifest.json'),
      JSON.stringify({ version, buildId, files: diagnosticAssets }, null, 2));

    // 同一版本保留多次构建：每个构建独立目录，重出同一构建时原子替换该构建目录。
    await mkdir(join(versionRoot, 'builds'), { recursive: true });
    const buildTarget = join(versionRoot, 'builds', buildId);
    const finalTarget = join(work, 'final');
    await rename(packageRoot, finalTarget);
    await rm(buildTarget, { recursive: true, force: true });
    await rename(finalTarget, buildTarget);
    await writeBuildIndex(versionRoot);
    console.log(`发布版本 ${version}，构建 ${buildId}`);
    console.log(`公开目录 ${basename(versionRoot)}/builds/${buildId}/public，共 ${publicAssets.length} 项`);
    console.log(`调试目录 ${basename(versionRoot)}/builds/${buildId}/support，共 ${diagnosticAssets.length} 项`);
  } finally {
    // 制包中断只清理临时目录，已完成的既有构建保持可读、可领。
    await rm(work, { recursive: true, force: true });
  }
}

async function writeBuildIndex(versionRoot) {
  const buildsRoot = join(versionRoot, 'builds');
  const entries = await Promise.all((await readdir(buildsRoot, { withFileTypes: true }))
    .filter(entry => entry.isDirectory() && /^[a-f0-9]{64}$/.test(entry.name))
    .map(async entry => ({
      name: entry.name,
      mtime: (await stat(join(buildsRoot, entry.name))).mtimeMs,
    })));
  // 最后完成的构建排在首位，作为当班公开目录。
  const builds = entries.sort((first, second) => second.mtime - first.mtime).map(entry => entry.name);
  await writeFile(join(versionRoot, 'builds.json'),
    JSON.stringify({ version: basename(versionRoot), builds }, null, 2));
}
