#!/usr/bin/env node
/**
 * 把 data/places/*.json 的地名小志注入 js/lore_detail.js 的 PLACE_GAZETTEER_NOTES。
 *
 * 为什么不写进 lore_core.js：那是首屏同步脚本，200 条正文约 20KB 原文，
 * 首屏只剩 1.9KB 余量，放不下。lore_detail.js 本来就随「点地溯源」懒加载，
 * 且 openGenealogyAt 会先 _ensureLoreDetail() 再重开面板，正文必然到位。
 *
 * 用法：
 *   node scripts/build_place_notes.js          # 注入（幂等）
 *   node scripts/build_place_notes.js --check  # 只核对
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
const warns = [];
const fail = (m) => errors.push(m);

/* 1. 源 */
function readSources() {
  if (!fs.existsSync(SRC_DIR)) {
    fail('data/places/ 不存在');
    return [];
  }
  const files = fs.readdirSync(SRC_DIR).filter((f) => /^gazetteer-notes-.*\.json$/.test(f)).sort();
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

/* 2. 现有地名志（名字必须存在） */
function loadGazetteer() {
  const sandbox = { window: {} };
  vm.createContext(sandbox);
  const file = path.join(ROOT, 'js', 'lore_core.js');
  vm.runInContext(fs.readFileSync(file, 'utf8'), sandbox, { filename: file, timeout: 240000 });
  const G = (sandbox.window.ATLAS_LORE_DATA || {}).PLACE_GAZETTEER || [];
  return { names: new Set(G.map((g) => g.name)), list: G };
}

/* 3. 校验 */
function validate(places, gaz) {
  const seen = new Set();
  const out = [];
  for (const { p, where } of places) {
    const tag = `${where} ${p && p.name ? p.name : '?'}`;
    if (!p || typeof p !== 'object') {
      fail(`${tag}：不是对象`);
      continue;
    }
    if (!p.name) fail(`${tag}：缺 name`);
    else if (!gaz.names.has(p.name)) fail(`${tag}：name 不在 PLACE_GAZETTEER 里（拼写要与数据一致）`);
    if (seen.has(p.name)) fail(`${tag}：源内重名`);
    seen.add(p.name);

    const zh = String(p.noteZh || '');
    if (zh.length < 30) fail(`${tag}：noteZh 只有 ${zh.length} 字，太薄（<30）`);
    if (zh.length > 110) fail(`${tag}：noteZh 有 ${zh.length} 字，太长（>110）`);

    const en = String(p.noteEn || '');
    if (!en) fail(`${tag}：缺 noteEn`);
    else {
      if (/[\u4e00-\u9fff]/.test(en)) fail(`${tag}：noteEn 含中文`);
      if (en.split(/\s+/).filter(Boolean).length < 8) fail(`${tag}：noteEn 过短（<8 词）`);
      if (!/^[A-Z]/.test(en.trim())) fail(`${tag}：noteEn 首字母需大写`);
    }
    out.push(p);
  }
  return out;
}

/* 4. 注入 */
const KEY = '"PLACE_GAZETTEER_NOTES"';
const ANCHOR = '\n  "PASS_DETAILS": {';

function serialize(p) {
  return '    ' + JSON.stringify(p.name) + ': ' + JSON.stringify({ noteZh: p.noteZh, noteEn: p.noteEn }) + ',';
}

function main() {
  const raw = readSources();
  const gaz = loadGazetteer();
  const places = validate(raw, gaz);

  console.log(`== 源：${raw.length} 条，校验通过 ${places.length} 条 / 地名志共 ${gaz.names.size} 条 ==`);
  if (warns.length) warns.slice(0, 10).forEach((w) => console.log('   · ' + w));
  if (errors.length) {
    console.error(`\n✗ ${errors.length} 处问题：`);
    errors.slice(0, 40).forEach((e) => console.error('  - ' + e));
    process.exit(1);
  }

  const src = fs.readFileSync(TARGET, 'utf8');
  const exists = src.indexOf(KEY) >= 0;

  if (CHECK) {
    if (!exists) {
      console.error('✗ js/lore_detail.js 里没有 PLACE_GAZETTEER_NOTES，先跑一次注入');
      process.exit(1);
    }
    const at = src.indexOf(KEY);
    const end = src.indexOf(ANCHOR, at);
    const chunk = src.slice(at, end);
    const have = new Set([...chunk.matchAll(/^\s{4}"([^"]+)":/gm)].map((m) => m[1]));
    const missing = places.filter((p) => !have.has(p.name));
    console.log(`\n== 产物核对 ==`);
    console.log(`  已注入 ${have.size} 条`);
    if (missing.length) {
      console.error(`  ✗ 未注入：${missing.map((p) => p.name).join('、')}`);
      process.exit(1);
    }
    console.log('  ✓ 一致');
    process.exit(0);
  }

  if (exists) {
    // 幂等替换：整段重写
    const at = src.indexOf(KEY);
    const end = src.indexOf(ANCHOR, at);
    const head = src.slice(0, at);
    const tail = src.slice(end);
    const body =
      '  "PLACE_GAZETTEER_NOTES": {\n' +
      places.map(serialize).join('\n').replace(/,$/, '') +
      '\n  },';
    const out = head + body + tail;
    try {
      new Function(out);
    } catch (e) {
      console.error(`✗ 注入后语法错误：${e.message}`);
      process.exit(1);
    }
    fs.writeFileSync(TARGET, out, 'utf8');
    console.log(`✓ 已重写 ${places.length} 条地名小志`);
    process.exit(0);
  }

  if (!src.includes(ANCHOR)) {
    fail('lore_detail.js 找不到 PASS_DETAILS 锚点');
    console.error(errors.join('\n'));
    process.exit(1);
  }
  const body =
    '  "PLACE_GAZETTEER_NOTES": {\n' +
    places.map(serialize).join('\n').replace(/,$/, '') +
    '\n  },';
  const out = src.replace(ANCHOR, '\n' + body + ANCHOR);
  try {
    new Function(out);
  } catch (e) {
    console.error(`✗ 注入后语法错误：${e.message}`);
    process.exit(1);
  }
  fs.writeFileSync(TARGET, out, 'utf8');
  console.log(`✓ 注入 ${places.length} 条地名小志 → js/lore_detail.js`);
}

main();
