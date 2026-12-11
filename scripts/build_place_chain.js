#!/usr/bin/env node
/**
 * Poetry Place Chain Builder (诗歌地点链)
 *
 * 把「有核定年份 + 有核定地点」的诗，按 年代 → 地点 → 诗人 → 诗词 重组成一棵可查的链，
 * 输出 data/poetry/place-chain.json。没有年份的诗不强行归组，统一进 pending 并注明原因。
 *
 * 输入（均由本模块维护）：
 *   data/poetry/config.json        模块配置（输出路径、分组规则）
 *   js/poetry_index.js             构建产物：poems 行含 year / place / meta
 *   js/map_data.js                 18 个朝代的起止年份，用来把年份落到年代
 *
 * 输出结构：
 *   eras[].places[].poets[].poems[]   年 → 地 → 人 → 诗
 *   pending[]                         有地名但无系年（或反之），附 reason
 *   stats                             覆盖率与不确定性分布
 *
 * 用法：
 *   node scripts/build_place_chain.js
 *   node scripts/build_place_chain.js --check     # 产物是否落后于输入
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const CFG = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'poetry', 'config.json'), 'utf8'));

function loadGlobal(relPath) {
  const file = path.join(ROOT, relPath);
  if (!fs.existsSync(file)) return {};
  const sandbox = { window: {} };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(file, 'utf8'), sandbox, { filename: file, timeout: 180000 });
  return sandbox.window;
}

function build() {
  const poetry = loadGlobal('js/poetry_index.js').ATLAS_POETRY;
  if (!poetry) {
    console.error('build_place_chain: 缺少 js/poetry_index.js，先跑 node scripts/build_poetry.js');
    process.exit(1);
  }
  const dynasties = (loadGlobal('js/map_data.js').DYNASTY_DATA || []).slice();

  const eraOf = (year) => {
    for (const d of dynasties) {
      const from = d.fromYear;
      const to = d.toYear;
      if (typeof from === 'number' && typeof to === 'number' && year >= from && year < to) return d;
    }
    return null;
  };

  const eras = new Map();
  const pending = [];
  let pendingNoPlace = 0;
  let withBoth = 0;

  for (const row of poetry.poems) {
    const title = row[1];
    const author = row[2];
    const dynasty = row[3] || '';
    const firstLine = row[5] || '';
    const year = row[6];
    const place = row[7];
    const meta = row[8] || null;
    /* 只到年代的诗没有具体年份，但给了区间。归组与排序用区间中值，
     * 对外仍写 year: null + span，不把中值当成作诗年。 */
    const span = meta && Array.isArray(meta.span) ? meta.span : null;
    const anchorYear = year != null ? year : span ? Math.round((span[0] + span[1]) / 2) : null;

    /* 只有「作于此地」才入链。「诗中提及」的地名（比如《忆扬州天宁寺竹》写在京師）
     * 即使订了年份也不能当成写作地——那会把整条年代—地点线带偏。 */
    const placeKind = place ? place[4] || 'mentioned' : null;
    if (anchorYear == null || placeKind !== 'composed') {
      // 不硬凑：缺年份或缺写作地就进待核。
      // 无地名的近万首原因完全一致，只计数不逐条列，否则文件膨胀到 1.8MB 且没有可读性。
      if (!place) {
        pendingNoPlace += 1;
        continue;
      }
      pending.push({
        title,
        author,
        dynasty,
        year: year == null ? null : year,
        place: place[0],
        placeKind,
        conf: meta && meta.conf ? meta.conf : null,
        firstLine,
        reason:
          anchorYear == null
            ? '有地名、无核定系年'
            : placeKind !== 'composed'
            ? '有年，但地点只是诗中提及，非写作地'
            : '有年、无核定地点',
      });
      continue;
    }

    withBoth += 1;
    const d = eraOf(anchorYear);
    const eraKey = d ? d.key : 'unknown';
    const eraLabel = d ? d.badge || d.title : '年代待考';
    if (!eras.has(eraKey)) {
      eras.set(eraKey, {
        key: eraKey,
        label: eraLabel,
        from: d ? d.fromYear : null,
        to: d ? d.toYear : null,
        places: new Map(),
      });
    }
    const era = eras.get(eraKey);

    const pKey = place[0];
    if (!era.places.has(pKey)) {
      era.places.set(pKey, {
        name: pKey,
        modern: place[3] || '',
        coord: [place[1], place[2]],
        poets: new Map(),
      });
    }
    const placeNode = era.places.get(pKey);

    if (!placeNode.poets.has(author)) {
      placeNode.poets.set(author, { name: author, personKey: null, poems: [] });
    }
    const poetNode = placeNode.poets.get(author);

    const poetEntry = (poetry.poets || []).find((p) => p[0] === author);
    if (poetEntry && poetEntry[3]) poetNode.personKey = poetEntry[3];

    poetNode.poems.push({
      title,
      year,
      span: span || null,
      eraLabel: meta && meta.eraLabel ? meta.eraLabel : null,
      conf: meta ? meta.conf : 'exact',
      basis: meta ? meta.basis || '' : '',
      routeStop: meta && meta.route ? meta.route : null,
      line: firstLine,
      placeKind: place[4] || 'composed',
    });
  }

  // 排序：年代按起点，地点按诗数，诗人按诗数
  const eraList = Array.from(eras.values())
    .map((e) => ({
      key: e.key,
      label: e.label,
      from: e.from,
      to: e.to,
      places: Array.from(e.places.values())
        .map((pl) => ({
          name: pl.name,
          modern: pl.modern,
          coord: pl.coord,
          poets: Array.from(pl.poets.values()).sort((a, b) => b.poems.length - a.poems.length),
        }))
        .sort((a, b) => {
          const ca = a.poets.reduce((n, p) => n + p.poems.length, 0);
          const cb = b.poets.reduce((n, p) => n + p.poems.length, 0);
          return cb - ca || (a.name < b.name ? -1 : 1);
        }),
    }))
    .sort((a, b) => (a.from == null ? 1 : b.from == null ? -1 : a.from - b.from));

  const confCount = { exact: 0, circa: 0, disputed: 0, era: 0 };
  for (const e of eraList) {
    for (const pl of e.places) {
      for (const po of pl.poets) {
        for (const pm of po.poems) {
          if (confCount[pm.conf] != null) confCount[pm.conf] += 1;
        }
      }
    }
  }

  const out = {
    schema: 1,
    built: new Date().toISOString().slice(0, 10),
    note:
      '年代→地点→诗人→诗词。只收同时具备核定年份与核定地点的诗；' +
      '缺任一项的进 pending，不按朝代或生卒年硬凑。conf 与 basis 逐条保留，便于回溯。',
    stats: {
      chained: withBoth,
      pending: pending.length,
      pendingNoPlace,
      eras: eraList.length,
      places: eraList.reduce((n, e) => n + e.places.length, 0),
      conf: confCount,
    },
    eras: eraList,
    pending,
  };

  const dest = path.join(ROOT, CFG.output.placeChain);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, JSON.stringify(out, null, 1) + '\n');

  console.log('诗歌地点链  ' + path.relative(ROOT, dest));
  console.log('  入链 ' + withBoth + ' 首 · 待核 ' + pending.length + ' 首');
  console.log('  年代 ' + eraList.length + ' 个 · 地点 ' + out.stats.places + ' 处');
  console.log('  置信度 exact ' + confCount.exact + ' / circa ' + confCount.circa +
    ' / disputed ' + confCount.disputed + ' / era ' + confCount.era);
}

function check() {
  const dest = path.join(ROOT, CFG.output.placeChain);
  if (!fs.existsSync(dest)) {
    console.error('缺少 ' + CFG.output.placeChain + '，先跑 node scripts/build_place_chain.js');
    process.exit(1);
  }
  const src = path.join(ROOT, 'js', 'poetry_index.js');
  if (fs.existsSync(src) && fs.statSync(dest).mtimeMs < fs.statSync(src).mtimeMs) {
    console.error('地点链早于诗库产物，请重跑 node scripts/build_place_chain.js');
    process.exit(1);
  }
  console.log('build_place_chain --check 通过');
}

if (process.argv.includes('--check')) check();
else build();
