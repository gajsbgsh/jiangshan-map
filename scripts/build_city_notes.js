#!/usr/bin/env node
/**
 * 把 data/places/city-notes-*.json 注入 js/lore_detail.js 的 CITY_NOTES。
 *
 * 与地名小志（PLACE_GAZETTEER_NOTES）分工：
 *   地名小志 = 这个地方跨朝代的通名说明（赤壁是什么）
 *   城池小志 = 此城在此朝的角色与亲历事件（邯郸在战国是什么）
 * 所以 key 是「朝代:城名」，而不是地名。
 *
 * 为什么不写 map_data.js：
 *   1. 那是首屏同步脚本，83 条 × 50 字约 25KB 原文，首屏只剩 1.9KB 余量；
 *   2. 直接改 remark 会改变 tier2Rank 的排序判据（它按「治所/重镇/门户」等词
 *      给二级城池标签排优先）与悬浮提示长度——不动 remark 是刻意的。
 *
 * 用法：
 *   node scripts/build_city_notes.js          # 注入（幂等，重复跑会整段重写）
 *   node scripts/build_city_notes.js --check  # 只核对
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const SRC_DIR = path.join(ROOT, 'data', 'places');
const TARGET = path.join(ROOT, 'js', 'lore_detail.js');
const CHECK = process.argv.includes('--check');

const errors = [];
const fail = (m) => errors.push(m);

const DYN_KEYS = new Set([
  'zhanguo', 'qin', 'xihan', 'donghan', 'sanguo', 'xijin', 'dongjin', 'nanbei',
  'sui', 'tang', 'wudai', 'beisong', 'nansong', 'yuan', 'ming', 'qing', 'roc', 'prc',
]);

/* 1. 源 */
function readSources() {
  if (!fs.existsSync(SRC_DIR)) {
    fail('data/places/ 不存在');
    return [];
  }
  const files = fs.readdirSync(SRC_DIR).filter((f) => /^city-notes-.*\.json$/.test(f)).sort();
  const all = [];
  for (const f of files) {
    let doc;
    try {
      doc = JSON.parse(fs.readFileSync(path.join(SRC_DIR, f), 'utf8'));
    } catch (e) {
      fail(`${f} JSON 解析失败：${e.message}`);
      continue;
    }
    const list = Array.isArray(doc) ? doc : doc.places;
    if (!Array.isArray(list)) {
      fail(`${f} 缺少 places 数组`);
      continue;
    }
    list.forEach((p, i) => all.push({ p, where: `${f}#${i + 1}` }));
  }
  return all;
}

/* 2. 朝代与城池索引 */
function loadMap() {
  const sandbox = { window: {} };
  vm.createContext(sandbox);
  const file = path.join(ROOT, 'js', 'map_data.js');
  vm.runInContext(fs.readFileSync(file, 'utf8'), sandbox, { filename: file, timeout: 240000 });
  const D = sandbox.window.DYNASTY_DATA || [];
  const idx = new Map();
  for (const d of D) {
    for (const s of d.settlements || []) idx.set(`${d.key}:${s.ancient}`, { d, s });
  }
  return { dynasties: D, idx };
}

/* 3. 校验 */
function validate(places, map) {
  const seen = new Set();
  const out = [];
  for (const { p, where } of places) {
    const tag = `${where} ${p && p.d ? p.d + ':' + p.city : '?'}`;
    if (!p || typeof p !== 'object') {
      fail(`${tag}：不是对象`);
      continue;
    }
    if (!DYN_KEYS.has(p.d)) fail(`${tag}：朝代非法 ${p.d}`);
    if (!p.city) fail(`${tag}：缺 city`);
    const key = `${p.d}:${p.city}`;
    if (!map.idx.has(key)) fail(`${tag}：map_data 里没有这座城（朝代或城名对不上）`);
    if (seen.has(key)) fail(`${tag}：源内重复`);
    seen.add(key);

    const zh = String(p.noteZh || '');
    if (zh.length < 35) fail(`${tag}：noteZh 只有 ${zh.length} 字，太薄（<35）`);
    if (zh.length > 130) fail(`${tag}：noteZh 有 ${zh.length} 字，太长（>130）`);

    const en = String(p.noteEn || '');
    if (!en) fail(`${tag}：缺 noteEn`);
    else if (/[\u4e00-\u9fff]/.test(en)) fail(`${tag}：noteEn 含中文`);
    else if (en.split(/\s+/).filter(Boolean).length < 8) fail(`${tag}：noteEn 过短（<8 词）`);

    out.push(p);
  }
  return out;
}

/* 4. 注入 */
const KEY = '"CITY_NOTES"';
const ANCHOR = '\n  "PASS_DETAILS": {';

function serialize(p) {
  return (
    '    ' +
    JSON.stringify(`${p.d}:${p.city}`) +
    ': ' +
    JSON.stringify({ noteZh: p.noteZh, noteEn: p.noteEn }) +
    ','
  );
}

function buildBody(places) {
  return (
    '  "CITY_NOTES": {\n' +
    places.map(serialize).join('\n').replace(/,$/, '') +
    '\n  },'
  );
}

function main() {
  const raw = readSources();
  const map = loadMap();
  const places = validate(raw, map);

  console.log(`== 源：${raw.length} 条，校验通过 ${places.length} 条 ==`);
  if (errors.length) {
    console.error(`\n✗ ${errors.length} 处问题：`);
    errors.slice(0, 40).forEach((e) => console.error('  - ' + e));
    process.exit(1);
  }

  const src = fs.readFileSync(TARGET, 'utf8');
  const at = src.indexOf(KEY);

  if (CHECK) {
    if (at < 0) {
      console.error('✗ js/lore_detail.js 里没有 CITY_NOTES，先跑一次注入');
      process.exit(1);
    }
    const end = src.indexOf(ANCHOR, at);
    const chunk = src.slice(at, end);
    const have = new Set([...chunk.matchAll(/^\s{4}"([^"]+)":/gm)].map((m) => m[1]));
    const missing = places.filter((p) => !have.has(`${p.d}:${p.city}`));
    console.log(`\n== 产物核对 ==`);
    console.log(`  已注入 ${have.size} 条`);
    if (missing.length) {
      console.error(`  ✗ 未注入：${missing.map((p) => p.d + ':' + p.city).join('、')}`);
      process.exit(1);
    }
    console.log('  ✓ 一致');
    process.exit(0);
  }

  if (!src.includes(ANCHOR)) {
    fail('lore_detail.js 找不到 PASS_DETAILS 锚点');
    console.error(errors.join('\n'));
    process.exit(1);
  }

  const body = buildBody(places);
  let out;
  if (at >= 0) {
    const end = src.indexOf(ANCHOR, at);
    out = src.slice(0, at) + body + src.slice(end);
  } else {
    out = src.replace(ANCHOR, '\n' + body + ANCHOR);
  }
  try {
    new Function(out);
  } catch (e) {
    console.error(`✗ 注入后语法错误：${e.message}`);
    process.exit(1);
  }
  fs.writeFileSync(TARGET, out, 'utf8');
  console.log(`✓ ${at >= 0 ? '重写' : '注入'} ${places.length} 条城池小志 → js/lore_detail.js`);
}

main();
