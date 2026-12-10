#!/usr/bin/env node
/**
 * Poem Key Sync (系年表 ↔ 诗库的稳定外键)
 *
 * 系年表原来只用「题名 + 作者」匹配诗库，标题一旦异写（《记承天寺夜游》/《记承天夜游》）
 * 就会静默失配，既不报错也不入链。这里给每条记录补一个 `poemKey`——诗库自己的 id
 * （`gw_岳阳楼记_范仲淹`），之后构建优先按 key 取，标题只作兜底与人工可读。
 *
 * 另外补 `aliases`：源库同篇常见的别名，构建时一并试。
 *
 * 设计取舍（对齐 yxcs/poems-db 的做法）：
 *   - 短 id 作外键，不用名称当主键；
 *   - 外键失效要「响」，不能静默跳过——本脚本会列出失配条目并返回非零。
 *
 * 用法：
 *   node scripts/sync_poem_keys.js           # 补齐并写回 chronology.json
 *   node scripts/sync_poem_keys.js --check   # 只检查，不改文件（CI/提交前用）
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const CHRONO = path.join(ROOT, 'data', 'poetry', 'chronology.json');
const INDEX = path.join(ROOT, 'js', 'poetry_index.js');
const CHECK = process.argv.includes('--check');

function loadIndex() {
  const sandbox = { window: {} };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(INDEX, 'utf8'), sandbox, { filename: INDEX, timeout: 180000 });
  const poetry = sandbox.window.ATLAS_POETRY;
  if (!poetry || !poetry.poems) {
    console.error('sync_poem_keys: 缺少 js/poetry_index.js，先跑 node scripts/build_poetry.js');
    process.exit(1);
  }
  return poetry.poems;
}

function norm(s) {
  return String(s || '').trim();
}

function build() {
  const poems = loadIndex();
  const byKey = new Map(poems.map((r) => [r[0], r]));
  // 题名 + 作者 → 行（同名同作者取第一行，与构建器一致）
  const byTitle = new Map();
  for (const row of poems) {
    const k = norm(row[1]) + '\u0000' + norm(row[2]);
    if (!byTitle.has(k)) byTitle.set(k, row);
  }

  const data = JSON.parse(fs.readFileSync(CHRONO, 'utf8'));
  const fixed = [];
  const missing = [];
  const conflicts = [];

  for (const entry of data.entries) {
    const title = norm(entry.title);
    const author = norm(entry.author);
    const names = [title].concat((entry.aliases || []).map(norm)).filter(Boolean);

    // 1) 已有 poemKey 且能解析 → 校验题名是否仍然一致
    if (entry.poemKey) {
      const row = byKey.get(entry.poemKey);
      if (row) {
        if (norm(row[1]) !== title && !names.includes(norm(row[1]))) {
          conflicts.push(`${title} / ${author}：poemKey 指向《${row[1]}》，题名不符`);
        }
        continue;
      }
      // key 失效（源库改名或删条目）→ 尝试用题名重新定位
      entry.__staleKey = entry.poemKey;
    }

    // 2) 按题名（含别名）定位
    let row = null;
    for (const n of names) {
      row = byTitle.get(n + '\u0000' + author);
      if (row) break;
    }
    if (!row) {
      // 作者字段偶有「李白」与「唐：李白」差异，标题对得上时放宽作者
      for (const n of names) {
        const hit = poems.find((r) => norm(r[1]) === n);
        if (hit) {
          row = hit;
          conflicts.push(`${title} / ${author}：按题名命中，但作者为「${norm(hit[2])}」`);
          break;
        }
      }
    }

    if (!row) {
      missing.push(`${title} / ${author}${entry.poemKey ? '（原 key ' + entry.poemKey + ' 已失效）' : ''}`);
      continue;
    }
    if (entry.poemKey !== row[0]) {
      entry.poemKey = row[0];
      fixed.push(`${title} → ${row[0]}`);
    }
  }

  console.log('系年表 ' + data.entries.length + ' 条');
  console.log('  补/改 poemKey ' + fixed.length + ' 条');
  fixed.slice(0, 8).forEach((s) => console.log('    + ' + s));
  if (fixed.length > 8) console.log('    …');
  if (conflicts.length) {
    console.log('  需人工确认 ' + conflicts.length + ' 条：');
    conflicts.forEach((s) => console.log('    ! ' + s));
  }
  if (missing.length) {
    console.log('  ✗ 在诗库中找不到 ' + missing.length + ' 条：');
    missing.forEach((s) => console.log('    - ' + s));
  }

  if (!CHECK && fixed.length) {
    for (const e of data.entries) delete e.__staleKey;
    data.updated = new Date().toISOString().slice(0, 10);
    fs.writeFileSync(CHRONO, JSON.stringify(data, null, 2) + '\n', 'utf8');
    console.log('  已写回 ' + path.relative(ROOT, CHRONO));
  }
  if (CHECK && (missing.length || fixed.length)) {
    console.error('✗ poemKey 未同步（先跑 node scripts/sync_poem_keys.js）');
    process.exit(1);
  }
  if (missing.length) process.exit(1);
}

build();
