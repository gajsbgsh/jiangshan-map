#!/usr/bin/env node
/**
 * 刷新世界底图数据（Natural Earth 1:110m Admin 0 Countries）。
 *
 * 为什么需要它：data/world/countries.json 是从上游 geojson 构建的产物，
 * 而上游是浮动引用（jsDelivr 的 @master）。没有比对基线时，
 * 「该不该更新、更新后变了什么」都无从判断——某天边界悄悄变了，
 * 地图上少一个国家也没人知道。
 *
 * 做法：把「我们停在哪一版」记进 data/world/source-meta.json（sha256 + 要素数
 * + 抓取时间），刷新时重新下载算哈希比对。
 *
 * 用法：
 *   node scripts/refresh_world.js --check      # 只比对，报告是否落后（不改任何文件）
 *   node scripts/refresh_world.js --dry-run    # 下载到临时文件，列出差异，不覆盖
 *   node scripts/refresh_world.js              # 下载 + 重建 countries.json + 更新 meta
 *
 * 不做的事：
 *   - 不自动改 events / polities / figures（那是人工撰稿，不是上游产物）；
 *   - 不在 --check 里覆盖任何文件，方便放进定时任务只看不动。
 */
'use strict';

const fs = require('fs');
const https = require('https');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const SRC_URL =
  'https://cdn.jsdelivr.net/gh/nvkelso/natural-earth-vector@master/geojson/ne_110m_admin_0_countries.geojson';
const GEO = path.join(ROOT, 'data', 'world', 'ne_110m_admin_0_countries.geojson');
const OUT = path.join(ROOT, 'data', 'world', 'countries.json');
const META = path.join(ROOT, 'data', 'world', 'source-meta.json');
const TMP = path.join(require('os').tmpdir(), 'ne_110m_refresh.geojson');

const CHECK = process.argv.includes('--check');
const DRY = process.argv.includes('--dry-run');

function download(url, dest, depth = 0) {
  if (depth > 5) return Promise.reject(new Error('重定向过多'));
  return new Promise((resolve, reject) => {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const file = fs.createWriteStream(dest);
    const req = https.get(
      url,
      { headers: { 'User-Agent': 'jiangshan-map/refresh-world' }, timeout: 60000 },
      (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          file.close();
          fs.unlink(dest, () => {});
          resolve(download(res.headers.location, dest, depth + 1));
          return;
        }
        if (res.statusCode !== 200) {
          file.close();
          fs.unlink(dest, () => {});
          reject(new Error(`HTTP ${res.statusCode} for ${url}`));
          return;
        }
        res.pipe(file);
        file.on('finish', () => file.close(() => resolve()));
      }
    );
    req.on('error', (e) => {
      file.close();
      fs.unlink(dest, () => {});
      reject(e);
    });
    req.on('timeout', () => {
      req.destroy(new Error('下载超时 60s'));
    });
  });
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function readJson(p, fallback) {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (_) {
    return fallback;
  }
}

function summarize(geoPath) {
  const doc = readJson(geoPath, null);
  if (!doc || !Array.isArray(doc.features)) return null;
  const ids = doc.features
    .map((f) => (f.properties && (f.properties.ADM0_A3 || f.properties.ISO_A3)) || '')
    .filter(Boolean)
    .sort();
  return { features: doc.features.length, ids };
}

function diffSets(a, b) {
  const A = new Set(a || []);
  const B = new Set(b || []);
  return {
    added: [...B].filter((x) => !A.has(x)),
    removed: [...A].filter((x) => !B.has(x)),
  };
}

async function main() {
  const meta = readJson(META, null);
  console.log('== 世界底图刷新 ==');
  console.log(`  来源  ${SRC_URL}`);
  console.log(`  本地  ${meta ? `${meta.sha256.slice(0, 12)}… · ${meta.fetchedAt} · ${meta.features} 要素` : '无记录（首次比对）'}`);

  const target = CHECK || DRY ? TMP : GEO;
  const backup = `${GEO}.bak`;
  if (!CHECK && !DRY && fs.existsSync(GEO)) fs.copyFileSync(GEO, backup);

  let dlErr = null;
  process.stdout.write('  下载  上游 geojson … ');
  try {
    await download(SRC_URL, target);
    console.log('ok');
  } catch (e) {
    console.log('失败');
    dlErr = e;
  }
  if (dlErr) {
    console.error(`\n✗ 无法获取上游数据：${dlErr.message}`);
    console.error('  这通常是网络问题；--check 不会改动任何文件，可稍后重试。');
    process.exit(2);
  }

  const remote = summarize(target);
  const remoteSha = sha256(target);
  console.log(`  上游  ${remoteSha.slice(0, 12)}… · ${remote ? remote.features + ' 要素' : '解析失败'}`);

  if (!remote) {
    console.error('\n✗ 上游文件不是合法的 GeoJSON FeatureCollection');
    process.exit(2);
  }

  const same = meta && meta.sha256 === remoteSha;
  if (same) {
    console.log('\n✓ 与记录一致，无需刷新');
    if (CHECK || DRY) fs.unlink(target, () => {});
    if (!CHECK && !DRY && fs.existsSync(backup)) fs.unlink(backup, () => {});
    process.exit(0);
  }

  // 差异摘要：先比要素 id，再比构建后的国家条目
  const beforeGeo = summarize(GEO);
  const idDiff = beforeGeo ? diffSets(beforeGeo.ids, remote.ids) : { added: [], removed: [] };
  console.log('\n== 差异 ==');
  console.log(`  要素  ${beforeGeo ? beforeGeo.features : '?'} → ${remote.features}`);
  console.log(`  新增  ${idDiff.added.length ? idDiff.added.join(', ') : '（无）'}`);
  console.log(`  移除  ${idDiff.removed.length ? idDiff.removed.join(', ') : '（无）'}`);

  if (CHECK || DRY) {
    console.log('\n（--check / --dry-run：未改动任何文件）');
    if (CHECK) {
      console.log('  确认要更新，跑：node scripts/refresh_world.js');
    }
    fs.unlink(target, () => {});
    process.exit(0);
  }

  // 正式更新：重建 countries.json
  const beforeCountries = readJson(OUT, { features: [] });
  try {
    execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'build_world_countries.js')], {
      cwd: ROOT,
      stdio: 'inherit',
    });
  } catch (e) {
    console.error('\n✗ countries.json 重建失败，正在回滚 geojson');
    if (fs.existsSync(backup)) fs.copyFileSync(backup, GEO);
    process.exit(1);
  }
  const afterCountries = readJson(OUT, { features: [] });
  const cDiff = diffSets(
    (beforeCountries.features || []).map((f) => f.id),
    (afterCountries.features || []).map((f) => f.id)
  );
  console.log(`\n  countries.json  国家 ${(beforeCountries.features || []).length} → ${(afterCountries.features || []).length}`);
  if (cDiff.added.length) console.log(`    新增 ${cDiff.added.join(', ')}`);
  if (cDiff.removed.length) console.log(`    移除 ${cDiff.removed.join(', ')}`);

  const nextMeta = {
    v: 1,
    source: SRC_URL,
    upstream: 'Natural Earth 1:110m Admin 0 Countries (public domain)',
    fetchedAt: new Date().toISOString().slice(0, 10),
    sha256: remoteSha,
    features: remote.features,
    bytes: fs.statSync(GEO).size,
    note: '此处记录的是本仓库停用的上游版本；比对用 sha256，不看日期。' +
      'events.json / polities.json / figures.json 是本站撰写的文本，不在刷新范围。',
  };
  fs.writeFileSync(META, JSON.stringify(nextMeta, null, 2) + '\n');
  if (fs.existsSync(backup)) fs.unlink(backup, () => {});

  console.log(`\n✓ 已更新，记录写入 data/world/source-meta.json`);
  console.log('  下一步：node scripts/build_world.js --check　确认世界数据仍自洽');
  console.log('  　　　　node scripts/sync_version.js　　　　刷新资源指纹后再提交');
}

main().catch((e) => {
  console.error(`✗ ${e.message}`);
  process.exit(2);
});
