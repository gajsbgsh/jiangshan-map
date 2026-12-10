#!/usr/bin/env node
/**
 * Prose Builder (古文)
 *
 * 从 poem_solo 全库（46 万条索引 + 分块正文）里，按**策展清单**取古文：
 * 清单在 data/poetry/prose-seed.json，逐条写题名与作者用于消歧。
 *
 * 为什么不按标题后缀批量扫：源库的体裁推断（infer_type）把《燕歌行》《胡笳十八拍》
 * 也判成「文」，按其后缀取会把诗词混进来。策展清单是唯一可信的收录边界——
 * 这与 yxcs/poems-db 的教训一致：只信明确的集合，不信启发式。
 *
 * 输出：
 *   js/prose_index.js   目录：题名/作者/朝代/首句/字数/是否也在诗库
 *   js/prose_body.js    正文：段落、注释、译文、赏析（按 id 索引，整份懒加载）
 *
 * 用法：
 *   node scripts/build_prose.js --from ../poem_solo/poem_solo
 *   node scripts/build_prose.js --probe    # 只报命中/缺失，不写文件
 *   node scripts/build_prose.js --check    # 产物是否落后于清单
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const CFG = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'poetry', 'config.json'), 'utf8'));
const SEED = path.join(ROOT, 'data', 'poetry', 'prose-seed.json');
const INDEX_OUT = path.join(ROOT, 'js', 'prose_index.js');
const BODY_OUT = path.join(ROOT, 'js', 'prose_body.js');

const args = process.argv.slice(2);
const FROM = path.resolve(
  ROOT,
  args.includes('--from') ? args[args.indexOf('--from') + 1] : CFG.source.dir
);

function loadSandbox(file) {
  const sandbox = { window: {} };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(file, 'utf8'), sandbox, { filename: file, timeout: 180000 });
  return sandbox.window;
}

/* 全库索引：244 个分块，每块 2000 行；只为建 题名→位置 的对照表 */
function loadFullIndex() {
  const dir = path.join(FROM, 'data', 'full');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.js'));
  const byTitle = new Map();
  let total = 0;
  for (const f of files) {
    const win = loadSandbox(path.join(dir, f));
    for (const key of Object.keys(win.__DB)) {
      if (key === 'fullManifest') continue;
      for (const row of win.__DB[key] || []) {
        total += 1;
        // row = [id, title, author, dynasty, chunk, idx]
        /* 源库有些条目把异题并列写在一个题名里（《兰亭集序 / 兰亭序》），
         * 按「/」拆开各注册一份，清单只写其中一个也能命中。 */
        const full = norm(row[1]);
        const keys = [full].concat(String(row[1]).split(/\s*\/\s*/).map(norm).filter((x) => x && x !== full));
        for (const t of keys) {
          if (!byTitle.has(t)) byTitle.set(t, []);
          byTitle.get(t).push(row);
        }
      }
    }
  }
  return { byTitle, total };
}

/* 源库题名混有繁体（如《楚歸晉知罃》），先按源库自带的繁简字符表转简再比对。
 * 表在 poem_solo/tools/personchars.json：{繁: 简}，898 个常用字。 */
let T2S = null;
function t2sMap() {
  if (T2S) return T2S;
  T2S = new Map();
  const file = path.join(FROM, 'tools', 'personchars.json');
  if (!fs.existsSync(file)) return T2S;
  const obj = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const [k, v] of Object.entries(obj)) T2S.set(k, v);
  return T2S;
}

function toSimp(s) {
  const map = t2sMap();
  if (!map.size) return String(s || '');
  let out = '';
  for (const ch of String(s || '')) out += map.get(ch) || ch;
  return out;
}

function norm(s) {
  return toSimp(String(s == null ? '' : s))
    .replace(/\s+/g, '')
    .replace(/[（(].*?[）)]/g, '');
}

function pickRow(list, author) {
  if (!list || !list.length) return null;
  // 同题多版本时优先 gushiwen 正式条目（有译文/赏析），蒙学改写版与今人拟作排在后面
  const official = list.filter((r) => String(r[0]).indexOf('gw_') === 0);
  if (official.length) list = official.concat(list.filter((r) => String(r[0]).indexOf('gw_') !== 0));
  // 同名只有一条：直接收下，作者字段偶有出入（如「归有光」/「归有光著」）不再拦
  if (list.length === 1) return list[0];
  const a = norm(author);
  if (!a) return list[0];
  const exact = list.find((r) => norm(r[2]) === a);
  if (exact) return exact;
  const loose = list.find((r) => norm(r[2]).includes(a) || a.includes(norm(r[2])));
  return loose || null;
}

function chunkCache() {
  const cache = new Map();
  return (chunk) => {
    if (cache.has(chunk)) return cache.get(chunk);
    const file = path.join(FROM, 'data', 'poems', chunk + '.js');
    let arr = [];
    if (fs.existsSync(file)) {
      const win = loadSandbox(file);
      arr = win.__DB['poem:' + chunk] || [];
    }
    cache.set(chunk, arr);
    return arr;
  };
}

function paragraphs(text) {
  return String(text || '')
    .split(/\n+/)
    .map((s) => s.replace(/^[\s\u3000]+|[\s\u3000]+$/g, '').replace(/[\s\u3000]{2,}/g, ' '))
    .filter(Boolean);
}

function collect() {
  const seed = JSON.parse(fs.readFileSync(SEED, 'utf8'));
  const { byTitle, total } = loadFullIndex();
  const poem = chunkCache();

  // 诗库（精选 1 万）用于判断「这篇是否也在诗库里」，以便检索去重
  const poetryIndex = fs.existsSync(path.join(ROOT, 'js', 'poetry_index.js'))
    ? loadSandbox(path.join(ROOT, 'js', 'poetry_index.js')).ATLAS_POETRY
    : null;
  const inPoems = new Map();
  if (poetryIndex) {
    poetryIndex.poems.forEach((row, i) => inPoems.set(norm(row[1]) + '|' + norm(row[2]), i));
  }

  // 系年表：题名+作者 → 年与地（古文也复用同一张表）
  const chrono = new Map();
  const chronoFile = path.join(ROOT, 'data', 'poetry', 'chronology.json');
  if (fs.existsSync(chronoFile)) {
    for (const e of JSON.parse(fs.readFileSync(chronoFile, 'utf8')).entries || []) {
      chrono.set(norm(e.title) + '|' + norm(e.author), e);
    }
  }

  const rows = [];
  const body = {};
  const missing = [];
  const optionalMissing = [];
  const skipped = [];

  for (const entry of seed.entries) {
    const list = byTitle.get(norm(entry.title));
    const row = pickRow(list, entry.author);
    if (!row) {
      // optional = 已知源库没有；缺失只提示，不阻断构建
      (entry.optional ? optionalMissing : missing).push(
        `${entry.title}（${entry.author || '作者不限'}）`
      );
      continue;
    }
    const [id, title, author, dynasty, chunk, idx] = row;
    const src = poem(chunk)[idx];
    const paras = paragraphs(src && src.paragraphs ? src.paragraphs.join('\n') : '');
    const chars = paras.join('').length;
    if (chars < 60) {
      skipped.push(`${title}（正文 ${chars} 字，疑似残篇）`);
      continue;
    }
    const notes = paragraphs((src.remark || '').replace(/\n/g, '\n'));
    const trans = paragraphs(src.translation || '');
    const shx = paragraphs(src.shangxi || '');

    const key = String(id);
    const c = chrono.get(norm(toSimp(title)) + '|' + norm(toSimp(author))) || null;
    rows.push([
      key,
      toSimp(title),
      toSimp(author),
      dynasty || '',
      paras[0] ? paras[0].slice(0, 40) : '',
      chars,
      inPoems.has(norm(toSimp(title)) + '|' + norm(toSimp(author)))
        ? inPoems.get(norm(toSimp(title)) + '|' + norm(toSimp(author)))
        : -1,
      c && Number.isFinite(c.year) ? c.year : null,
      c && c.place ? c.place : null,
      c && c.conf ? c.conf : null,
      c && c.basis ? c.basis : '',
    ]);
    body[key] = { p: paras, n: notes, t: trans, s: shx };
  }

  return { seed, total, rows, body, missing, optionalMissing, skipped };
}

function report(out) {
  const covered = out.rows.filter((r) => r[6] >= 0).length;
  const withShx = Object.values(out.body).filter((b) => b.s.length).length;
  const withTrans = Object.values(out.body).filter((b) => b.t.length).length;
  const withNotes = Object.values(out.body).filter((b) => b.n.length).length;
  console.log('古文清单  ' + out.seed.entries.length + ' 条（源库索引 ' + out.total + ' 条）');
  console.log('  收录 ' + out.rows.length + ' 篇 · 其中也在诗库 ' + covered + ' 篇');
  console.log('  带注释 ' + withNotes + ' · 带译文 ' + withTrans + ' · 带赏析 ' + withShx);
  if (out.skipped.length) {
    console.log('  跳过 ' + out.skipped.length + ' 条：');
    out.skipped.forEach((s) => console.log('    - ' + s));
  }
  if (out.optionalMissing.length) {
    console.log('  · 已知缺失（optional）' + out.optionalMissing.length + ' 条：' +
      out.optionalMissing.slice(0, 4).join('、') + (out.optionalMissing.length > 4 ? ' 等' : ''));
  }
  if (out.missing.length) {
    console.log('  ✗ 源库中找不到 ' + out.missing.length + ' 条（非 optional，需修正或标 optional）：');
    out.missing.forEach((s) => console.log('    - ' + s));
  }
}

function build() {
  const out = collect();
  report(out);

  if (out.rows.length < 30) {
    console.error('✗ 命中过少（' + out.rows.length + '），检查 --from 指向的数据目录');
    process.exit(1);
  }

  const index = {
    schema: 1,
    built: new Date().toISOString().slice(0, 10),
    note: '策展古文目录。行 = [id, 题, 作者, 朝代, 首句, 字数, 诗库行号(-1 表示仅在此处), 年, 地, 置信度, 依据]',
    count: out.rows.length,
    rows: out.rows,
  };
  fs.writeFileSync(
    INDEX_OUT,
    '/* Generated by scripts/build_prose.js — do not edit */\n' +
      'window.ATLAS_PROSE=' + JSON.stringify(index) + ';\n',
    'utf8'
  );
  fs.writeFileSync(
    BODY_OUT,
    '/* Generated by scripts/build_prose.js — do not edit */\n' +
      'window.ATLAS_PROSE_BODY=' + JSON.stringify(out.body) + ';\n',
    'utf8'
  );
  const kb = (p) => (fs.statSync(p).size / 1024).toFixed(0) + ' KB';
  console.log('  ' + path.relative(ROOT, INDEX_OUT) + '  ' + kb(INDEX_OUT));
  console.log('  ' + path.relative(ROOT, BODY_OUT) + '  ' + kb(BODY_OUT));
  if (out.missing.length) {
    console.error('✗ 清单有 ' + out.missing.length + ' 条未收录，请修正题名/作者后重跑');
    process.exit(1);
  }
}

function check() {
  if (!fs.existsSync(INDEX_OUT) || !fs.existsSync(BODY_OUT)) {
    console.error('build_prose --check: 产物不存在，先跑构建');
    process.exit(1);
  }
  const idx = loadSandbox(INDEX_OUT).ATLAS_PROSE;
  const out = collect();
  const problems = [];
  if (idx.count !== out.rows.length) problems.push(`目录 ${idx.count} 篇，清单解析 ${out.rows.length} 篇`);
  const oldKeys = new Set(idx.rows.map((r) => r[0]));
  for (const r of out.rows) if (!oldKeys.has(r[0])) problems.push('缺篇目 ' + r[1]);
  if (out.missing.length) problems.push('清单中 ' + out.missing.length + ' 条在源库找不到');
  if (problems.length) {
    console.error('✗ 古文产物已落后：');
    problems.slice(0, 10).forEach((p) => console.error('   - ' + p));
    process.exit(1);
  }
  console.log('✓ 古文产物与清单一致：' + out.rows.length + ' 篇');
}

if (args.includes('--probe')) report(collect());
else if (args.includes('--check')) check();
else build();
