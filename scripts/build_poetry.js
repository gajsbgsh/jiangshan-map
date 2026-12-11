#!/usr/bin/env node
/**
 * Poetry Bundle Builder for Jiangshan Atlas (江山时序)
 *
 * Zero external dependencies. Turns a local poem-solo dataset into two lazy-loaded bundles:
 *
 *   js/poetry_index.js   window.ATLAS_POETRY         poets / poems / famous lines (search layer)
 *   js/poetry_lines.js   window.ATLAS_POETRY_LINES   full texts, same order as ATLAS_POETRY.poems
 *
 * Two files on purpose: the index alone is enough to answer "which poem is this", while the
 * texts are several times larger and are only fetched when a poem card is opened. Neither file
 * is in the first-paint set, so the atlas startup budget is untouched.
 *
 * Source layout (poem-solo, produced by its own tools/reindex.py):
 *   data/index.js      window.__DB.index = { core: [[id,title,author,dynasty,firstLine,hasBg,hasTrans,chunk,idx,type]], authors, stats }
 *   data/lines.js      window.__DB.lines = { t: "<full texts joined by \n, in core order>" }
 *   data/sentences.js  window.__DB.sentences = [{ text, from, dynasty }]
 *
 * The poet → figure link is exact-match only: a poet name or alias must equal a name or alias in
 * PERSON_PROFILES (js/lore_core.js). Anything else stays unlinked. The build never guesses a
 * person, a year or a place — a poem with no matching figure simply has no journey button.
 *
 * Usage:
 *   node scripts/build_poetry.js                 # source defaults to ../poem_solo/poem_solo
 *   node scripts/build_poetry.js --from <dir>
 *   node scripts/build_poetry.js --check         # CI: bundles exist and are not older than the source
 *
 * Source of the dataset itself: see docs/POETRY.md.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const OUT_INDEX = path.join(ROOT, 'js', 'poetry_index.js');
const OUT_LINES = path.join(ROOT, 'js', 'poetry_lines.js');

// 与 poem-solo 的 coreCols.type 取值一一对应，仅用于自检与文档，不写入产物
/* 体裁码 → 名称。顺序必须与源库 tools/reindex.py 的 TYPE_NAMES 完全一致：
 *   0 其他 / 1 五绝 / 2 七绝 / 3 五律 / 4 七律 / 5 五古 / 6 七古 /
 *   7 绝句 / 8 古体 / 9 词 / 10 曲 / 11 文
 * 之前这张表从「五绝」开头，整体错位一位：《将进酒》标成「词」、《桃花源记》标成「其他」，
 * 抽样 20 首错 16 首的根因就在这里——数据没错，是标签表错位。 */
const TYPE_NAMES = [
  '其他', '五绝', '七绝', '五律', '七律', '五古',
  '七古', '绝句', '古体', '词', '曲', '文',
];

function argValue(flag, fallback) {
  const i = process.argv.indexOf(flag);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

function fail(msg) {
  console.error('build_poetry: ' + msg);
  process.exit(1);
}

/* JSONP bundle -> plain object. The dataset files assign to window.__DB, so a bare sandbox is
 * enough and no DOM shim is needed. */
function loadDb(file) {
  if (!fs.existsSync(file)) fail('找不到 ' + path.relative(ROOT, file));
  const sandbox = { window: {} };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(file, 'utf8'), sandbox, {
    filename: file,
    timeout: 120000,
  });
  const db = sandbox.window.__DB;
  if (!db) fail('文件未挂载 window.__DB：' + path.relative(ROOT, file));
  return db;
}

/* js/lore_core.js -> PERSON_PROFILES. Loaded through the same sandbox so the build stays
 * zero-dependency and the figure list keeps a single source of truth. */
function loadProfiles() {
  const file = path.join(ROOT, 'js', 'lore_core.js');
  if (!fs.existsSync(file)) return [];
  const sandbox = { window: {} };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(file, 'utf8'), sandbox, {
    filename: file,
    timeout: 120000,
  });
  const data = sandbox.window.ATLAS_LORE_DATA || {};
  return Array.isArray(data.PERSON_PROFILES) ? data.PERSON_PROFILES : [];
}

/* js/map_data.js -> 古今地名点位表（≈1780 处，含坐标与今地名）。
 * 用来给「题中地名」做校验：只有诗题里真的出现、且地名表里确有的名字才会落进 place 字段。 */
function loadDynasties() {
  const file = path.join(ROOT, 'js', 'map_data.js');
  if (!fs.existsSync(file)) return [];
  const sandbox = { window: {} };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(file, 'utf8'), sandbox, { filename: file, timeout: 120000 });
  return sandbox.window.DYNASTY_DATA || [];
}

function loadPlaces() {
  const file = path.join(ROOT, 'js', 'map_data.js');
  const map = new Map();
  if (!fs.existsSync(file)) return map;
  const sandbox = { window: {} };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(file, 'utf8'), sandbox, {
    filename: file,
    timeout: 120000,
  });
  const days = sandbox.window.DYNASTY_DATA || [];
  for (const d of days) {
    for (const s of d.settlements || []) {
      if (s && s.ancient && s.ancient.length >= 2 && Array.isArray(s.coord)) {
        if (!map.has(s.ancient)) map.set(s.ancient, s);
      }
    }
  }
  return map;
}

/* js/lore_detail.js -> HISTORICAL_JOURNEYS。人物的每一站都带年份、古地名与引文；
 * 这是全站唯一「有年份 + 有地点」的诗歌编年来源。
 * 只采纳「引文里出现该诗题，且诗人正是这条行迹的主人」的站点——否则会把
 * 杜甫《蜀相》错绑到诸葛亮 234 年五丈原上。 */
let _loreDetail = null;
function loreDetail() {
  if (_loreDetail) return _loreDetail;
  const file = path.join(ROOT, 'js', 'lore_detail.js');
  if (!fs.existsSync(file)) return (_loreDetail = {});
  const sandbox = { window: {} };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(file, 'utf8'), sandbox, {
    filename: file,
    timeout: 180000,
  });
  _loreDetail = sandbox.window.ATLAS_LORE_DATA || {};
  return _loreDetail;
}

/* 原始行迹（保留站点结构，用于判断诗是否落在某个路线节点上） */
function loadJourneys() {
  const data = loreDetail();
  return Array.isArray(data.HISTORICAL_JOURNEYS) ? data.HISTORICAL_JOURNEYS : [];
}

/* 把行迹站点里的引文摊平：「某站引了哪几首诗」。仅作候选参考，
 * 定年与定点以 data/poetry/chronology.json 为准。 */
function loadChronicles() {
  const out = [];
  for (const j of loadJourneys()) {
    for (const stop of j.stops || []) {
      const text = String(stop.quoteZh || '');
      const re = /《([^》]{2,30})》/g;
      let m;
      while ((m = re.exec(text))) {
        out.push({
          title: m[1].trim(),
          journeyKey: j.key,
          year: stop.year,
          place: stop.ancientZh || '',
          coord: stop.coord || null,
          modern: stop.modernZh || '',
        });
      }
    }
  }
  return out;
}

/* data/poetry/chronology.json -> 人工核定的系年表。
 * 这是年与地的唯一权威：行迹站点的年份只说明「此人此年到此地」，不能直接当诗作年份。
 * 实测按站点取年会错 4/13（《登高》766 应为 767、《黄鹤楼送孟浩然之广陵》727 安陆应为 730 江夏、
 * 《茅屋为秋风所破歌》760 应为 761、《六月二十日夜渡海》1097 儋州应为 1100 渡海），故改为查表。 */
/* 词牌表（源库 tools/cipai.json：{ci:[], qu:[]}）。
 * 只有标题里「牌名·题目」的牌名在这张表里，才算词牌——`国风` 这类诗经篇名不在表内，
 * 不会被误当成词牌。这也符合「只信源站给的集合，不用启发式硬猜」。 */
function loadCipai(fromDir) {
  const file = path.join(fromDir, 'tools', 'cipai.json');
  const set = new Set();
  if (!fs.existsSync(file)) return set;
  const obj = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const k of ['ci', 'qu']) for (const n of obj[k] || []) set.add(n);
  return set;
}

function loadChronology() {
  const file = path.join(ROOT, 'data', 'poetry', 'chronology.json');
  const map = new Map();
  if (!fs.existsSync(file)) return map;
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const e of data.entries || []) {
    if (!e || !e.title || !e.author) continue;
    /* poemKey 是主键（诗库自己的 id，见 scripts/sync_poem_keys.js）；
     * 题名+作者只作兜底，兼顾还没补 key 的条目与人工增补。 */
    if (e.poemKey) map.set(e.poemKey, e);
    map.set(e.title + '\u0000' + e.author, e);
    for (const alias of e.aliases || []) map.set(alias + '\u0000' + e.author, e);
  }
  return map;
}

/* "佚名《越人歌》" -> { author: '佚名', title: '越人歌' } */
function splitFrom(from) {
  const m = /^(.*?)《(.+?)》/.exec(String(from || ''));
  if (m) return { author: m[1].trim(), title: m[2].trim() };
  return { author: '', title: String(from || '').trim() };
}

/* 诗人姓名归一：去掉可能的 "唐：李白" 前缀与 "撰/著" 后缀 */
function cleanPoetName(raw) {
  return String(raw || '')
    .replace(/^.*[：:]/, '')
    .replace(/[撰著编集辑]$/, '')
    .trim();
}

/* 诗题里的地名：词牌后面才是正题（《武陵春·春晚》不能拿「武陵」当地名），
 * 取最长命中，命中即返回 [古地名, 点位对象]。 */
function matchPlace(title, table, namesByLength) {
  const t = String(title || '');
  const body = t.indexOf('·') >= 0 ? t.slice(t.indexOf('·') + 1) : t;
  if (body.length < 2) return null;
  for (const n of namesByLength) {
    if (body.indexOf(n) >= 0) return [n, table.get(n)];
  }
  return null;
}

function build(fromDir) {
  const t0 = Date.now();
  const idxDb = loadDb(path.join(fromDir, 'data', 'index.js')).index;
  const linesDb = loadDb(path.join(fromDir, 'data', 'lines.js')).lines;
  const sentencesDb = loadDb(path.join(fromDir, 'data', 'sentences.js')).sentences;

  if (!idxDb || !Array.isArray(idxDb.core)) fail('index.js 中没有 core 数组');
  const core = idxDb.core;
  const stats = idxDb.stats || {};

  // ---- 正文对齐校验：poem-solo 的 lines.t 按 core 顺序以 \n 拼接 ----
  const texts = String((linesDb && linesDb.t) || '').split('\n');
  if (texts.length !== core.length) {
    fail(`正文与索引不对齐：lines ${texts.length} 条，core ${core.length} 条`);
  }

  // ---- 诗人 -> 人物档案（精确匹配，匹配不到就不连） ----
  const profiles = loadProfiles();
  const byName = new Map();
  const byKey = new Map();
  for (const p of profiles) {
    if (!p || !p.key) continue;
    byKey.set(p.key, p);
    if (p.zh && !byName.has(p.zh)) byName.set(p.zh, p.key);
    for (const alias of p.aliases || []) {
      if (alias && !byName.has(alias)) byName.set(alias, p.key);
    }
  }

  // ---- 年与地：核定表优先，题中地名兜底 ----
  const placeTable = loadPlaces();
  const journeysRaw = loadJourneys();
  const chronicles = loadChronicles();
  // 行迹站点里有几座城不在 settlements 中（夔州、渝州、白帝城、黄州…），借它们补全坐标
  for (const c of chronicles) {
    if (c.place && Array.isArray(c.coord) && !placeTable.has(c.place)) {
      placeTable.set(c.place, { ancient: c.place, coord: c.coord, modern: c.modern || '' });
    }
  }
  const placeNames = Array.from(placeTable.keys()).sort((a, b) => b.length - a.length);
  const chrono = loadChronology();

  // 作者 -> 他自己的那条行迹，用来判断某首诗是否落在路线节点上
  const journeyByOwner = new Map();
  for (const j of journeysRaw) {
    const owner = byKey.get(j.key);
    if (owner && owner.zh) journeyByOwner.set(owner.zh, j);
  }

  const poetCount = new Map();
  for (const row of core) {
    const name = cleanPoetName(row[2]);
    if (!name) continue;
    const cur = poetCount.get(name);
    if (cur) cur[2] += 1;
    else poetCount.set(name, [name, row[3] || '', 1]);
  }

  let linked = 0;
  const poets = [];
  for (const entry of poetCount.values()) {
    const key = byName.get(entry[0]) || null;
    const prof = key ? byKey.get(key) : null;
    if (key) linked += 1;
    // 统一 5 项：[姓名, 朝代, 作品数, 人物 key|null, 生卒区间|null]
    poets.push([entry[0], entry[1], entry[2], key, prof && prof.span ? prof.span : null]);
  }
  // 作品多的诗人排前面，同数量按姓名稳定排序
  poets.sort((a, b) => b[2] - a[2] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

  let exactCount = 0;
  let circaCount = 0;
  let disputedCount = 0;
  let eraCount = 0;
  let placeCount = 0;
  let mentionedCount = 0;
  let routeCount = 0;
  /* 年份 → 该年里程碑，供诗文页显示「同期史事」 */
  const eventIndex = new Map();
  for (const d of loadDynasties()) {
    for (const m of d.milestones || []) {
      if (!Number.isFinite(m.year) || !m.headline) continue;
      if (!eventIndex.has(m.year)) eventIndex.set(m.year, []);
      eventIndex.get(m.year).push({ d: d.key, y: m.year, h: String(m.headline).slice(0, 34) });
    }
  }
  const poems = [];
  for (const row of core) {
    const type = Number.isInteger(row[9]) ? row[9] : 11;
    const title = row[1];
    const author = cleanPoetName(row[2]);

    let year = null;
    let place = null;
    let meta = null;

    const c = chrono.get(row[0]) || chrono.get(title + '\u0000' + author);
    if (c) {
      /* 三种精度：
       *   exact/circa/disputed  有具体年份，写进 year
       *   era                   只到时期（如「天宝初年」），year 留空、给 span 区间
       * 只到年代的诗不能填一个年份冒充精确——卡片显示「天宝初年（742—744）」，
       * 地图跳转时才取区间中值。 */
      const hasSpan = c.conf === 'era' && Array.isArray(c.span) && c.span.length === 2;
      year = hasSpan ? null : Number.isFinite(c.year) ? c.year : null;
      if (c.conf === 'exact') exactCount += 1;
      else if (c.conf === 'disputed') disputedCount += 1;
      else if (c.conf === 'era') eraCount += 1;
      else circaCount += 1;

      const coord = Array.isArray(c.coord) ? c.coord : (placeTable.get(c.place) || {}).coord;
      if (c.place && Array.isArray(coord)) {
        place = [c.place, coord[0], coord[1], c.modern || '', 'composed'];
        placeCount += 1;
      }
      meta = { conf: c.conf || 'circa', basis: c.basis || '' };
      if (hasSpan) {
        meta.span = [c.span[0], c.span[1]];
        if (c.eraLabel) meta.eraLabel = c.eraLabel;
      }
      if (c.year_note) meta.note = c.year_note;

      // 该诗是否落在作者本人的行迹节点上（用于「与某站同一地」的对应关系）
      const j = journeyByOwner.get(author);
      if (j) {
        const stop = (j.stops || []).find(
          (st) => st.ancientZh && c.place && st.ancientZh === c.place
        );
        if (stop) {
          meta.route = { key: j.key, stopYear: stop.year, stopPlace: stop.ancientZh };
          routeCount += 1;
        }
      }
    }
    /* 没有编年、或编年只订了年而没订写作地：仍保留「诗中提及」这条弱信息。
     * 否则「闻京师得雨」这类诗，一入编年表反而把题中地名一起丢了。 */
    if (!place) {
      const hit = matchPlace(title, placeTable, placeNames);
      if (hit) {
        place = [hit[0], hit[1].coord[0], hit[1].coord[1], hit[1].modern || '', 'mentioned'];
        placeCount += 1;
        mentionedCount += 1;
      }
    }

    /* 同期史事：年份相近（±2 年）的里程碑，让诗文页能接上「那几年发生了什么」。
     * 只做弱关联，不改诗文本身的系年；没有就留空。 */
    if (year != null && meta && eventIndex.size) {
      const near = [];
      for (let dy = -2; dy <= 2 && near.length < 3; dy += 1) {
        for (const e of eventIndex.get(year + dy) || []) {
          near.push(e);
          if (near.length >= 3) break;
        }
      }
      if (near.length) meta.sameEvents = near;
    }

    poems.push([row[0], title, author, row[3] || '', type, row[4] || '', year, place, meta]);
  }

  const sentences = [];
  for (const s of Array.isArray(sentencesDb) ? sentencesDb : []) {
    if (!s || !s.text) continue;
    const from = splitFrom(s.from);
    sentences.push([s.text, from.title, from.author, s.dynasty || '']);
  }

  // ---- 词牌索引 ----
  const cipaiSet = loadCipai(fromDir);
  const cipaiCount = new Map();
  for (const row of poems) {
    const title = String(row[1] || '');
    const at = title.indexOf('·');
    if (at <= 0) continue;
    const name = title.slice(0, at).trim();
    if (!cipaiSet.has(name)) continue;
    cipaiCount.set(name, (cipaiCount.get(name) || 0) + 1);
  }
  const cipai = Array.from(cipaiCount.entries())
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .map(([name, count]) => [name, count]);

  // ---- 写出 ----
  const stamp = new Date().toISOString().slice(0, 10);
  const header =
    '// Generated by `node scripts/build_poetry.js` from the poem-solo dataset. Do not edit.\n' +
    '// Search layer only; the texts live in js/poetry_lines.js and load on demand.\n';
  const index =
    header +
    'window.ATLAS_POETRY = ' +
    JSON.stringify({
      v: 1,
      source: 'poem-solo',
      built: stamp,
      stats: {
        // library* 是诗库全量，core 是本包实际收录（能在本站检索到）的数量，两者不要混用
        libraryPoems: stats.poems || 0,
        libraryPoets: stats.authors || 0,
        core: poems.length,
        poets: poets.length,
        sentences: sentences.length,
      },
      types: TYPE_NAMES,
      cipai,
      poets,
      poems,
      sentences,
    }) +
    ';\n';

  const linesHeader =
    '// Generated by `node scripts/build_poetry.js` from the poem-solo dataset. Do not edit.\n' +
    '// Full texts, same order as window.ATLAS_POETRY.poems. Loaded when a poem card opens.\n';
  const lines = linesHeader + 'window.ATLAS_POETRY_LINES = ' + JSON.stringify(texts) + ';\n';

  fs.writeFileSync(OUT_INDEX, index);
  fs.writeFileSync(OUT_LINES, lines);

  const kb = (n) => (n / 1024).toFixed(0) + ' KB';
  console.log('poem-solo  ' + fromDir);
  console.log('  诗 ' + poems.length + ' 首 · 诗人 ' + poets.length + ' 位 · 名句 ' + sentences.length + ' 条');
  console.log('  诗人可连人物行迹 ' + linked + ' 位（精确匹配 PERSON_PROFILES）');
  console.log('  核定编年 ' + (exactCount + circaCount + disputedCount) + ' 首（exact ' +
    exactCount + ' / circa ' + circaCount + ' / disputed ' + disputedCount + '）');
  console.log('  仅到年代 ' + eraCount + ' 首（给区间与时期名，不填具体年份）');
  console.log('  词牌 ' + cipai.length + ' 个（按「牌名·题目」统计，只认源库词牌表内的牌名）');
  console.log('  注疏 另见 js/poetry_notes_index.js（不占首屏，见 docs/poetry.md §11）');
  console.log('  有地点 ' + placeCount + ' 首（作于此地 ' + (placeCount - mentionedCount) +
    ' / 诗中提及 ' + mentionedCount + '）· 落在行迹节点上 ' + routeCount + ' 首');
  console.log('  ' + path.relative(ROOT, OUT_INDEX) + '  ' + kb(index.length));
  console.log('  ' + path.relative(ROOT, OUT_LINES) + '  ' + kb(lines.length));
  console.log('  用时 ' + ((Date.now() - t0) / 1000).toFixed(1) + 's');
}

function check(fromDir) {
  const missing = [OUT_INDEX, OUT_LINES].filter((f) => !fs.existsSync(f));
  if (missing.length) {
    fail('缺少产物：' + missing.map((f) => path.relative(ROOT, f)).join('、'));
  }
  const src = path.join(fromDir, 'data', 'index.js');
  if (fs.existsSync(src)) {
    const srcTime = fs.statSync(src).mtimeMs;
    const outTime = Math.min(fs.statSync(OUT_INDEX).mtimeMs, fs.statSync(OUT_LINES).mtimeMs);
    if (outTime < srcTime) {
      fail('诗库产物早于源数据，请重新运行 node scripts/build_poetry.js');
    }
  }
  console.log('build_poetry --check 通过');
}

const checkOnly = process.argv.includes('--check');
const fromDir = path.resolve(
  ROOT,
  argValue('--from', process.env.POEM_SOLO_DIR || path.join('..', 'poem_solo', 'poem_solo'))
);

if (!checkOnly && !fs.existsSync(path.join(fromDir, 'data', 'index.js'))) {
  fail(
    '诗库数据不存在：' + fromDir + '\n' +
    '  请用 --from 指向 poem-solo 项目根目录（含 data/index.js 的那一层）\n' +
    '  或在环境变量 POEM_SOLO_DIR 中指定'
  );
}

if (checkOnly) check(fromDir);
else build(fromDir);
