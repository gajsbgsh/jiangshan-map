#!/usr/bin/env node
/**
 * Poetry Chronology Auditor (诗词系年核对器)
 *
 * 让「逐首核对」变成可执行的流程，而不是一次性人工：
 *   1. 校验 data/poetry/chronology.json 已有条目是否自洽（年份落在作者生卒内、地点可解析、依据非空）；
 *   2. 把尚未核定的诗按「可核性」分级列出来，指明每首该查什么；
 *   3. 输出机器可读报告，供后续逐批补充。
 *
 * 用法：
 *   node scripts/audit_poetry_chronology.js                 # 摘要
 *   node scripts/audit_poetry_chronology.js --list 40       # 列出前 40 条待核（按可核性排序）
 *   node scripts/audit_poetry_chronology.js --report        # 写 data/poetry/audit-report.json
 *   node scripts/audit_poetry_chronology.js --strict        # 有任何校验错误即非零退出（CI 用）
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

const poetry = loadGlobal('js/poetry_index.js').ATLAS_POETRY;
const lore = loadGlobal('js/lore_core.js').ATLAS_LORE_DATA || {};
const map = loadGlobal('js/map_data.js');
const detail = loadGlobal('js/lore_detail.js').ATLAS_LORE_DATA || {};
const chrono = JSON.parse(fs.readFileSync(path.join(ROOT, CFG.chronology.file), 'utf8'));

if (!poetry) {
  console.error('缺少 js/poetry_index.js，先跑 node scripts/build_poetry.js');
  process.exit(1);
}

/* ---------- 索引 ---------- */
const poemsByKey = new Map();
for (const row of poetry.poems) {
  const k = row[1] + '\u0000' + row[2];
  if (!poemsByKey.has(k)) poemsByKey.set(k, row);
}
const poetsByName = new Map();
for (const p of poetry.poets || []) poetsByName.set(p[0], p);

const profiles = new Map();
for (const p of lore.PERSON_PROFILES || []) {
  if (p.zh) profiles.set(p.zh, p);
  for (const a of p.aliases || []) if (!profiles.has(a)) profiles.set(a, p);
}

const places = new Map();
for (const d of map.DYNASTY_DATA || []) {
  for (const s of d.settlements || []) {
    if (s.ancient && Array.isArray(s.coord)) places.set(s.ancient, s.coord);
  }
}
for (const j of detail.HISTORICAL_JOURNEYS || []) {
  for (const st of j.stops || []) {
    if (st.ancientZh && Array.isArray(st.coord) && !places.has(st.ancientZh)) {
      places.set(st.ancientZh, st.coord);
    }
  }
}

const journeyOwners = new Map();
for (const j of detail.HISTORICAL_JOURNEYS || []) {
  const owner = (lore.PERSON_PROFILES || []).find((p) => p.key === j.key);
  if (owner && owner.zh) journeyOwners.set(owner.zh, j);
}

/* ---------- 校验已核条目 ---------- */
const errors = [];
const warnings = [];

for (const e of chrono.entries || []) {
  const tag = (e.title || '?') + ' / ' + (e.author || '?');
  const row = poemsByKey.get(e.title + '\u0000' + e.author);
  if (!row) {
    warnings.push(tag + '：诗库中找不到该题+作者组合（可能题名有异写，需确认）');
    continue;
  }
  if (!CFG.chronology.allowedConf.includes(e.conf)) {
    errors.push(tag + '：conf 非法（' + e.conf + '）');
  }
  if (CFG.chronology.requireBasis && (!e.basis || e.basis.length < 8)) {
    errors.push(tag + '：basis 缺失或过短');
  }
  if (e.conf === 'era') {
    // 只到年代的条目：不填 year，必须给区间与时期名，否则前端无法显示
    if (!Array.isArray(e.span) || e.span.length !== 2 || !e.span.every(Number.isFinite)) {
      errors.push(tag + '：era 档必须给 span: [起, 止]');
    } else if (!e.eraLabel) {
      errors.push(tag + '：era 档必须给 eraLabel（如「天宝初年」）');
    } else {
      const prof = profiles.get(e.author);
      if (prof && Array.isArray(prof.span)) {
        const [birth, death] = prof.span;
        if (birth && e.span[0] < birth) errors.push(tag + '：区间起点早于作者生年 ' + birth);
        if (death && e.span[1] > death) errors.push(tag + '：区间终点晚于作者卒年 ' + death);
      }
    }
  } else if (!Number.isFinite(e.year)) {
    // 争议到连年份都无法取定（如《将进酒》734/736/752 三说）：允许只记争议，不填 year
    if (e.conf === 'disputed') warnings.push(tag + '：未定年，仅记录年份争议');
    else errors.push(tag + '：year 不是数字');
  } else {
    const prof = profiles.get(e.author);
    if (prof && Array.isArray(prof.span)) {
      const [birth, death] = prof.span;
      if (birth && e.year < birth) errors.push(tag + '：' + e.year + ' 早于作者生年 ' + birth);
      if (death && e.year > death) errors.push(tag + '：' + e.year + ' 晚于作者卒年 ' + death);
    } else {
      warnings.push(tag + '：人物档案无生卒，年份无法交叉核对');
    }
  }
  if (e.place) {
    const hasCoord = Array.isArray(e.coord) || places.has(e.place);
    if (!hasCoord) warnings.push(tag + '：地点「' + e.place + '」在地名表中查不到，需自带 coord');
  } else {
    warnings.push(tag + '：无 place');
  }
}

/* ---------- 待核清单 ---------- */
const audited = new Set((chrono.entries || []).map((e) => e.title + '\u0000' + e.author));
const pending = [];
for (const row of poetry.poems) {
  const k = row[1] + '\u0000' + row[2];
  if (audited.has(k)) continue;
  const author = row[2];
  const hasPlace = !!(row[7] && row[7][0]);
  const hasJourney = journeyOwners.has(author);
  const prof = profiles.get(author);
  const hasSpan = !!(prof && Array.isArray(prof.span));

  // 可核性：能同时拿到「题中地名」和「作者行迹/生卒」的最值得先查
  let score = 0;
  const hints = [];
  if (hasPlace) {
    score += 2;
    hints.push('题中地名「' + row[7][0] + '」');
  }
  if (hasJourney) {
    score += 3;
    hints.push('作者有行迹（' + journeyOwners.get(author).stops.length + ' 站）可对照');
  }
  if (hasSpan) {
    score += 1;
    hints.push('生卒 ' + prof.span[0] + '–' + prof.span[1]);
  }
  if (row[7] && row[7][4] === 'composed') score += 2;

  pending.push({
    title: row[1],
    author,
    dynasty: row[3] || '',
    place: hasPlace ? row[7][0] : null,
    firstLine: row[5] || '',
    score,
    hints,
    todo: [
      hasJourney ? '查作者行迹该年的活动' : '查作者年谱',
      hasPlace ? '确认该地是否为写作地（题中地名 ≠ 写作地）' : '从题跋/编年材料找地点',
      '记录依据（书名/卷次或权威网页）',
    ],
  });
}
pending.sort((a, b) => b.score - a.score || (a.title < b.title ? -1 : 1));

/* ---------- 输出 ---------- */
const listN = process.argv.includes('--list')
  ? Number(process.argv[process.argv.indexOf('--list') + 1]) || 20
  : 0;

console.log('核订表  ' + (chrono.entries || []).length + ' 条');
console.log('  校验错误 ' + errors.length + ' 条 · 提示 ' + warnings.length + ' 条');
errors.slice(0, 10).forEach((e) => console.log('  ✗ ' + e));
if (errors.length > 10) console.log('  … 其余 ' + (errors.length - 10) + ' 条见 --report');
warnings.slice(0, 6).forEach((w) => console.log('  – ' + w));
if (warnings.length > 6) console.log('  … 其余 ' + (warnings.length - 6) + ' 条见 --report');

const high = pending.filter((p) => p.score >= 5).length;
const mid = pending.filter((p) => p.score >= 3 && p.score < 5).length;
console.log('');
console.log('待核 ' + pending.length + ' 首');
console.log('  高可核（有地名且有行迹/已定地点可对照）' + high + ' 首');
console.log('  中可核（有地名或有行迹）' + mid + ' 首');
console.log('  其余（仅朝代）' + (pending.length - high - mid) + ' 首');

if (listN) {
  console.log('');
  console.log('前 ' + listN + ' 条待核：');
  for (const p of pending.slice(0, listN)) {
    console.log(
      '  [' + p.score + '] ' + p.title + ' — ' + p.author +
      (p.place ? ' @ ' + p.place : '') + ' ｜ ' + p.hints.join('；')
    );
  }
}

if (process.argv.includes('--report')) {
  const dest = path.join(ROOT, CFG.output.auditReport);
  fs.writeFileSync(
    dest,
    JSON.stringify(
      {
        generated: new Date().toISOString().slice(0, 10),
        audited: (chrono.entries || []).length,
        errors,
        warnings,
        pending: pending.slice(0, 500),
        pendingTotal: pending.length,
        buckets: { high, mid, low: pending.length - high - mid },
      },
      null,
      1
    ) + '\n'
  );
  console.log('');
  console.log('报告 ' + path.relative(ROOT, dest));
}

if (process.argv.includes('--strict') && errors.length) {
  process.exit(1);
}
