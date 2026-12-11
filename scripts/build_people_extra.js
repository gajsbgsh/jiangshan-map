#!/usr/bin/env node
/**
 * 把 data/people/*.json 的人物注入 js/lore_detail.js 的懒加载层。
 *
 * 为什么写进 lore_detail.js 而不是新建一个包：
 * 上游就是这么设计的——evCount<=4 的人物必须落在 PERSON_PROFILES_LAZY，
 * 由 lore_detail.js 在懒加载时并回 PERSON_PROFILES，首屏预算不受影响
 * （见 scripts/tests/suite_core_data.js 的 core/lazy 分层断言）。
 *
 * 用法：
 *   node scripts/build_people_extra.js          # 注入（幂等，已存在的跳过）
 *   node scripts/build_people_extra.js --check  # 只校验：源里的 key 是否都已注入、字段是否合规
 *   node scripts/build_people_extra.js --audit  # 额外核对：span 内是否真有可挂的事件
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const SRC_DIR = path.join(ROOT, 'data', 'people');
const TARGET = path.join(ROOT, 'js', 'lore_detail.js');

const CHECK = process.argv.includes('--check');
const AUDIT = process.argv.includes('--audit');

const DYN_KEYS = new Set([
  'zhanguo', 'qin', 'xihan', 'donghan', 'sanguo', 'xijin', 'dongjin', 'nanbei',
  'sui', 'tang', 'wudai', 'beisong', 'nansong', 'yuan', 'ming', 'qing', 'roc', 'prc',
]);
// 朝代内排序，让插入后的列表仍有年代秩序
const DYN_ORDER = [
  'zhanguo', 'qin', 'xihan', 'donghan', 'sanguo', 'xijin', 'dongjin', 'nanbei',
  'sui', 'tang', 'wudai', 'beisong', 'nansong', 'yuan', 'ming', 'qing', 'roc', 'prc',
];

const errors = [];
const warns = [];
const fail = (m) => errors.push(m);

/* ---------- 1. 读源 ---------- */

function readSources() {
  if (!fs.existsSync(SRC_DIR)) {
    fail('data/people/ 不存在');
    return [];
  }
  const files = fs.readdirSync(SRC_DIR).filter((f) => /^people-.*\.json$/.test(f)).sort();
  const all = [];
  for (const f of files) {
    const p = path.join(SRC_DIR, f);
    let doc;
    try {
      doc = JSON.parse(fs.readFileSync(p, 'utf8'));
    } catch (e) {
      fail(`${f} JSON 解析失败：${e.message}`);
      continue;
    }
    const list = Array.isArray(doc) ? doc : doc.people;
    if (!Array.isArray(list)) {
      fail(`${f} 缺少 people 数组`);
      continue;
    }
    list.forEach((p, i) => all.push({ p: { ...p }, where: `${f}#${i + 1}` }));
  }

  // 行迹站点单独放（一人一处，便于增补）：合并进对应人的 stops
  const byKey = new Map(all.map((x) => [x.p.key, x]));
  for (const f of fs.readdirSync(SRC_DIR).filter((x) => /^stops-.*\.json$/.test(x)).sort()) {
    let doc;
    try {
      doc = JSON.parse(fs.readFileSync(path.join(SRC_DIR, f), 'utf8'));
    } catch (e) {
      fail(`${f} JSON 解析失败：${e.message}`);
      continue;
    }
    for (const [key, v] of Object.entries(doc.people || {})) {
      const hit = byKey.get(key);
      if (!hit) {
        fail(`${f}：站点所属人物 "${key}" 不在 people-*.json 里`);
        continue;
      }
      const merged = [...(hit.p.stops || []), ...(v.stops || [])];
      // 去重：同年同地算同一条
      const seen = new Set();
      hit.p.stops = merged
        .filter((s) => {
          const k = `${s.year}|${s.ancientZh}`;
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        })
        .sort((a, b) => a.year - b.year);
    }
  }

  return all;
}

/* ---------- 2. 现有数据（判断重复与合规基线） ---------- */

function loadExisting() {
  const sandbox = { window: {} };
  vm.createContext(sandbox);
  for (const rel of ['js/lore_core.js', 'js/lore_detail.js']) {
    const file = path.join(ROOT, rel);
    vm.runInContext(fs.readFileSync(file, 'utf8'), sandbox, { filename: file, timeout: 240000 });
  }
  const L = sandbox.window.ATLAS_LORE_DATA || {};
  const profiles = [...(L.PERSON_PROFILES || []), ...(L.PERSON_PROFILES_LAZY || [])];
  return {
    keys: new Set(profiles.map((p) => p && p.key).filter(Boolean)),
    zhs: new Set(profiles.map((p) => p && p.zh).filter(Boolean)),
    details: L.PERSON_DETAILS || {},
  };
}

/* ---------- 3. 字段校验 ---------- */

function validate(people, existing) {
  const seenKey = new Set();
  const seenZh = new Set();
  const out = [];

  for (const { p, where } of people) {
    const tag = `${where} ${p && (p.zh || p.key) || '?'}`;
    if (!p || typeof p !== 'object') {
      fail(`${tag}：不是对象`);
      continue;
    }
    const { key, zh, en, dynastyKey, span, evCount, tokens, descZh, descEn } = p;

    if (!/^[a-z][a-z0-9_]*$/.test(String(key || ''))) fail(`${tag}：key 必须是小写拼音 ${JSON.stringify(key)}`);
    if (!zh) fail(`${tag}：缺 zh`);
    if (!en) fail(`${tag}：缺 en`);
    if (!p.courtesyZh) fail(`${tag}：缺 courtesyZh`);
    if (!p.courtesyEn) fail(`${tag}：缺 courtesyEn`);
    if (!Array.isArray(p.aliases)) fail(`${tag}：aliases 必须是数组`);

    if (seenKey.has(key)) fail(`${tag}：源内 key 重复`);
    if (seenZh.has(zh)) fail(`${tag}：源内中文名重复`);
    seenKey.add(key);
    seenZh.add(zh);

    if (existing.keys.has(key)) warns.push(`${tag}：key 已在库中，跳过`);
    else if (existing.zhs.has(zh)) fail(`${tag}：中文名已在库中（不同 key）——请确认是否同一人`);

    if (!DYN_KEYS.has(dynastyKey)) fail(`${tag}：dynastyKey 非法 ${dynastyKey}`);

    if (!Array.isArray(span) || span.length !== 2 || !span.every(Number.isFinite)) {
      fail(`${tag}：span 必须是两个数字`);
    } else if (span[0] >= span[1]) {
      fail(`${tag}：span 起止颠倒`);
    } else if (span[1] - span[0] > 100) {
      warnIfLongLife(tag, span);
    }

    if (!(Number.isInteger(evCount) && evCount >= 1 && evCount <= 4)) {
      fail(`${tag}：evCount 必须是 1..4（>=5 属于首屏档，不进本层）`);
    }

    if (!Array.isArray(tokens) || !tokens.includes(zh)) fail(`${tag}：tokens 必须包含 zh`);

    const dz = String(descZh || '');
    if (dz.length < 60) fail(`${tag}：descZh 只有 ${dz.length} 字，太薄（<60）`);
    if (dz.length > 240) fail(`${tag}：descZh 有 ${dz.length} 字，太长（>240）`);

    const de = String(descEn || '');
    if (de.split(/\s+/).filter(Boolean).length < 15) fail(`${tag}：descEn 过短（<15 词）`);

    // 行迹站点：语义是「一生到过哪里」，必须落在 span 内，否则运行时会被年份过滤掉
    if (p.stops != null) {
      if (!Array.isArray(p.stops) || !p.stops.length) fail(`${tag}：stops 必须是非空数组`);
      else {
        let lastY = -Infinity;
        p.stops.forEach((s, si) => {
          const t2 = `${tag} stop#${si + 1}`;
          if (!Number.isFinite(s.year)) fail(`${t2}：year 非法`);
          else if (Array.isArray(span) && span.length === 2 && (s.year < span[0] || s.year > span[1])) {
            fail(`${t2}：年份 ${s.year} 不在 span ${span[0]}..${span[1]} 内——运行时会被过滤，站点等于白写`);
          } else if (s.year < lastY) {
            fail(`${t2}：站点未按年份升序`);
          }
          if (Number.isFinite(s.year)) lastY = s.year;

          if (!Array.isArray(s.coord) || s.coord.length < 2 || !s.coord.every(Number.isFinite)) {
            fail(`${t2}：coord 必须是两个数字`);
          }
          for (const f of ['ancientZh', 'ancientEn', 'titleZh', 'titleEn', 'descZh', 'descEn']) {
            if (!s[f]) fail(`${t2}：缺 ${f}`);
          }
          for (const f of ['ancientEn', 'titleEn', 'descEn']) {
            if (s[f] && /[\u4e00-\u9fff]/.test(s[f])) fail(`${t2}：${f} 含中文`);
          }
          if (s.titleEn && !/^[\p{Lu}]/u.test(String(s.titleEn).trim())) fail(`${t2}：titleEn 首字母需大写`);
          if (String(s.descZh || '').length < 8) fail(`${t2}：descZh 过短`);
          if (String(s.descZh || '').length > 90) fail(`${t2}：descZh 过长（>90）`);
          if (String(s.descEn || '').split(/\s+/).filter(Boolean).length < 6) fail(`${t2}：descEn 过短（<6 词）`);
        });
      }
    }

    out.push({ ...p, __where: where });
  }

  return out;
}

function warnIfLongLife(tag, span) {
  // 生卒超过 100 年一多半是写错（溥仪 96、张学良 100、乾隆 88 都正常，超 100 才可疑）
  warns.push(`${tag}：span 跨度 ${span[1] - span[0]} 年，请确认`);
}

/* ---------- 4. 事件契约审计（可选） ---------- */

function auditEvents(people) {
  const sandbox = { window: {} };
  vm.createContext(sandbox);
  const run = (rel) => {
    const file = path.join(ROOT, rel);
    vm.runInContext(fs.readFileSync(file, 'utf8'), sandbox, { filename: file, timeout: 240000 });
  };
  run('js/map_data.js');
  run('js/lore_detail.js');

  const win = sandbox.window;
  const D = win.DYNASTY_DATA || [];
  const L = win.ATLAS_LORE_DATA || {};

  const pool = [];
  for (const d of D) {
    for (const m of d.milestones || []) {
      pool.push({ y: m.year, d: d.key, t: String(m.headline || '') });
    }
  }
  const exFile = path.join(ROOT, 'data', 'history', 'extra-events.json');
  if (fs.existsSync(exFile)) {
    const ex = JSON.parse(fs.readFileSync(exFile, 'utf8')).events || [];
    for (const e of ex) pool.push({ y: e.y, d: e.d, t: String(e.h || '') });
  }
  for (const lm of L.PLACE_LANDMARK_EVENTS || []) {
    pool.push({ y: lm.year, d: '', t: String(lm.zh || '') });
  }
  for (const j of L.HISTORICAL_JOURNEYS || []) {
    for (const st of j.stops || []) {
      pool.push({ y: st.year, d: '', t: String(st.titleZh || '') });
    }
  }

  const rows = [];
  for (const p of people) {
    const toks = Array.from(new Set([p.zh, ...(p.tokens || []), ...(p.aliases || [])])).filter(Boolean);
    const [a, b] = p.span;
    const hits = pool.filter(
      (e) => Number.isFinite(e.y) && e.y >= a - 3 && e.y <= b + 3 && toks.some((t) => e.t.includes(t))
    );
    rows.push({ zh: p.zh, n: hits.length, sample: hits.slice(0, 3).map((h) => `${h.y} ${h.t.slice(0, 18)}`) });
  }
  rows.sort((x, y) => x.n - y.n);
  console.log('\n== 事件契约审计（span ±3 年内能找到的里程碑/地标数）==');
  for (const r of rows) {
    const mark = r.n === 0 ? '✗' : r.n < 1 ? '!' : '·';
    console.log(`  ${mark} ${String(r.n).padStart(2)}  ${r.zh}  ${r.sample.join(' ; ')}`);
  }
  const empty = rows.filter((r) => r.n === 0);
  if (empty.length) {
    console.log(`\n  ⚠ ${empty.length} 人在现有事件里找不到落点：${empty.map((r) => r.zh).join('、')}`);
    console.log('    这些人的档案页会只有小传没有事件序列，建议删掉或另找来源。');
  }
  return { rows, empty };
}

/* ---------- 5. 序列化与注入 ---------- */

function profileLine(p) {
  const ordered = {
    key: p.key,
    zh: p.zh,
    en: p.en,
    courtesyZh: p.courtesyZh,
    courtesyEn: p.courtesyEn,
    dynastyKey: p.dynastyKey,
  };
  if (p.eraRegimes) ordered.eraRegimes = p.eraRegimes;
  ordered.span = p.span;
  if (p.spanUnknown) ordered.spanUnknown = p.spanUnknown;
  ordered.aliases = p.aliases;
  ordered.evCount = p.evCount;
  if (Array.isArray(p.stops) && p.stops.length) {
    ordered.stops = p.stops.map((s) => {
      const o = { year: s.year, ancientZh: s.ancientZh, ancientEn: s.ancientEn };
      if (s.modernZh) o.modernZh = s.modernZh;
      if (s.modernEn) o.modernEn = s.modernEn;
      o.coord = s.coord;
      o.titleZh = s.titleZh;
      o.titleEn = s.titleEn;
      o.descZh = s.descZh;
      o.descEn = s.descEn;
      return o;
    });
  }
  return '    ' + JSON.stringify(ordered) + ',';
}

function detailLine(p) {
  const o = { tokens: p.tokens, descZh: p.descZh, descEn: p.descEn };
  return '    ' + JSON.stringify(p.key) + ': ' + JSON.stringify(o) + ',';
}

const LAZY_HEAD = '"PERSON_PROFILES_LAZY": [';
const LAZY_TAIL = '\n  ],\n  "PERSON_DETAILS": {';
const DET_HEAD = '"PERSON_DETAILS": {';
const DET_TAIL = '\n  },\n  "PASS_DETAILS": {';

function inject(src, people) {
  let lazyHead = src.indexOf(LAZY_HEAD);
  let lazyTail = src.indexOf(LAZY_TAIL, lazyHead);
  let detHead = src.indexOf(DET_HEAD, lazyTail);
  let detTail = src.indexOf(DET_TAIL, detHead);

  if (lazyHead < 0 || lazyTail < 0 || detHead < 0 || detTail < 0) {
    fail('lore_detail.js 结构定位失败（PERSON_PROFILES_LAZY / PERSON_DETAILS 边界）');
    return null;
  }

  // 已有 key 文本级判断，避免重复注入
  const lazyChunk = src.slice(lazyHead, lazyTail);
  const detChunk = src.slice(detHead, detTail);
  const fresh = people.filter(
    (p) => !lazyChunk.includes(`"key":${JSON.stringify(p.key)}`) && !detChunk.includes(`${JSON.stringify(p.key)}: {`)
  );
  const skipped = people.length - fresh.length;

  if (!fresh.length) {
    console.log(`没有新人物需要注入（${skipped} 人已在库中）`);
    return { src, added: 0, skipped };
  }

  const sorted = fresh.slice().sort((x, y) => {
    const dx = DYN_ORDER.indexOf(x.dynastyKey) - DYN_ORDER.indexOf(y.dynastyKey);
    return dx !== 0 ? dx : x.span[0] - y.span[0];
  });

  // LAZY：把原最后一行补逗号，再追加新行（最后一行不加逗号）
  let head = src.slice(0, lazyTail);
  const tailPart = src.slice(lazyTail);
  const headLines = head.split('\n');
  for (let i = headLines.length - 1; i >= 0; i -= 1) {
    const t = headLines[i].trim();
    if (t && t !== '[' && !t.endsWith(',')) {
      headLines[i] = headLines[i] + ',';
      break;
    }
  }
  const lazyLines = sorted.map(profileLine);
  lazyLines[lazyLines.length - 1] = lazyLines[lazyLines.length - 1].replace(/,$/, '');
  let out = headLines.join('\n') + '\n' + lazyLines.join('\n') + tailPart;

  // DETAILS：同样处理
  const dHead = out.indexOf(DET_HEAD);
  const dTail = out.indexOf(DET_TAIL, dHead);
  const dHeadPart = out.slice(0, dTail);
  const dTailPart = out.slice(dTail);
  const dLines = dHeadPart.split('\n');
  for (let i = dLines.length - 1; i >= 0; i -= 1) {
    const t = dLines[i].trim();
    if (t && t !== '{' && !t.endsWith(',') && !t.endsWith('{')) {
      dLines[i] = dLines[i] + ',';
      break;
    }
  }
  const detLines = sorted.map(detailLine);
  detLines[detLines.length - 1] = detLines[detLines.length - 1].replace(/,$/, '');
  out = dLines.join('\n') + '\n' + detLines.join('\n') + dTailPart;

  return { src: out, added: sorted.length, skipped };
}

/* ---------- main ---------- */

function main() {
  const people = readSources();
  const existing = loadExisting();
  const valid = validate(people, existing);

  console.log(`== 源：${people.length} 人，校验通过 ${valid.length} 人 ==`);
  if (warns.length) {
    console.log(`\n  提示 ${warns.length} 条：`);
    warns.slice(0, 20).forEach((w) => console.log('   · ' + w));
  }
  if (errors.length) {
    console.error(`\n✗ ${errors.length} 处问题：`);
    errors.slice(0, 40).forEach((e) => console.error('  - ' + e));
    process.exit(1);
  }

  let audit = null;
  if (AUDIT) audit = auditEvents(valid);

  const src = fs.readFileSync(TARGET, 'utf8');

  if (CHECK) {
    const lazyHead = src.indexOf(LAZY_HEAD);
    const lazyTail = src.indexOf(LAZY_TAIL, lazyHead);
    const chunk = src.slice(lazyHead, lazyTail);
    const detChunk = src.slice(src.indexOf(DET_HEAD), src.indexOf(DET_TAIL));
    const missing = valid.filter(
      (p) => !chunk.includes(`"key":${JSON.stringify(p.key)}`) || !detChunk.includes(`${JSON.stringify(p.key)}: {`)
    );
    console.log(`\n== 产物核对 ==`);
    console.log(`  已注入 ${valid.length - missing.length} / ${valid.length}`);
    if (missing.length) {
      console.error(`  ✗ 未注入：${missing.map((p) => p.zh).join('、')}`);
      process.exit(1);
    }
    const total = (chunk.match(/"key":/g) || []).length;
    console.log(`  PERSON_PROFILES_LAZY 现有 ${total} 人`);
    console.log('  ✓ 一致');
    process.exit(audit && audit.empty.length ? 1 : 0);
  }

  const res = inject(src, valid);
  if (!res) process.exit(1);
  if (res.added) {
    fs.writeFileSync(TARGET, res.src, 'utf8');
    // 语法自检
    try {
      new Function(res.src);
    } catch (e) {
      console.error(`✗ 注入后语法错误，已中止：${e.message}`);
      process.exit(1);
    }
    console.log(`\n✓ 注入 ${res.added} 人（跳过 ${res.skipped} 人），js/lore_detail.js 已更新`);
  }
  process.exit(audit && audit.empty.length ? 1 : 0);
}

main();
