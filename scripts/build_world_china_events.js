#!/usr/bin/env node
/**
 * Build data/world/china-events.json from the China atlas milestones.
 *
 * The China map already carries 542 dated milestones with a primary coordinate.
 * The world background deliberately does not repeat China's domestic events, so
 * without this bridge the China area on the world map has no event layer. This
 * script derives a small, coordinate-bearing feed for that layer only; it does
 * not change data/world/events.json.
 *
 * Usage:
 *   node scripts/build_world_china_events.js
 *   node scripts/build_world_china_events.js --check
 *   node scripts/build_world_china_events.js --out <path>
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '..');
const SOURCE = path.join(ROOT, 'js/map_data.js');
const DEFAULT_OUT = path.join(ROOT, 'data/world/china-events.json');

function parseArgs(argv) {
  const opts = { check: false, out: DEFAULT_OUT };
  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--check') opts.check = true;
    else if (arg === '--out') opts.out = path.resolve(argv[++i]);
    else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node scripts/build_world_china_events.js [--check] [--out file]');
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return opts;
}

function loadDynasties() {
  const sandbox = { window: {} };
  vm.runInNewContext(fs.readFileSync(SOURCE, 'utf8'), sandbox, { filename: 'js/map_data.js' });
  const data = sandbox.window.DYNASTY_DATA;
  if (!Array.isArray(data)) throw new Error('DYNASTY_DATA not found in js/map_data.js');
  return data;
}

function normalizeTitle(value) {
  return String(value == null ? '' : value)
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildEvents(dynasties) {
  const seen = new Set();
  const events = [];
  for (const dynasty of dynasties) {
    const key = String(dynasty.key || '');
    for (const milestone of dynasty.milestones || []) {
      const year = Number(milestone.year);
      const title = normalizeTitle(milestone.headline);
      const place = normalizeTitle(milestone.site);
      const coord = milestone.coord;
      if (!Number.isFinite(year) || year === 0 || !title) continue;
      if (!Array.isArray(coord) || coord.length < 2) continue;
      const lng = Number(coord[0]);
      const lat = Number(coord[1]);
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
      if (lng < 60 || lng > 150 || lat < 0 || lat > 60) continue;
      const dedupeKey = `${year}|${title}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      events.push([year, title, 'cn', place, Math.round(lng * 1000) / 1000, Math.round(lat * 1000) / 1000, key]);
    }
  }
  events.sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1], 'zh-Hans-CN'));
  return events;
}

function serialize(events) {
  const lines = [];
  lines.push('{');
  lines.push('  "schema": 1,');
  lines.push('  "source": "js/map_data.js · DYNASTY_DATA[].milestones",');
  lines.push('  "updated": "2026-12-11",');
  lines.push('  "note": "中国主图里程碑派生的世界地图事件层；region 为 cn，lng/lat 为原图标注点，不改 events.json。",');
  lines.push(`  "count": ${events.length},`);
  lines.push('  "e": [');
  events.forEach((event, index) => {
    lines.push(`    ${JSON.stringify(event)}${index === events.length - 1 ? '' : ','}`);
  });
  lines.push('  ]');
  lines.push('}');
  return lines.join('\n') + '\n';
}

function main() {
  const opts = parseArgs(process.argv);
  const events = buildEvents(loadDynasties());
  const output = serialize(events);
  const stats = {
    events: events.length,
    first: events.length ? events[0][0] : null,
    last: events.length ? events[events.length - 1][0] : null,
    bytes: Buffer.byteLength(output),
    gzip: zlib.gzipSync(Buffer.from(output), { level: 9 }).length,
  };
  if (opts.check) {
    const current = fs.existsSync(opts.out) ? fs.readFileSync(opts.out, 'utf8') : '';
    if (current !== output) {
      console.error(`✗ ${path.relative(ROOT, opts.out)} is stale; run node scripts/build_world_china_events.js`);
      process.exit(1);
    }
  } else {
    fs.mkdirSync(path.dirname(opts.out), { recursive: true });
    fs.writeFileSync(opts.out, output);
  }
  console.log(
    `✓ China world events: ${stats.events} events · ${stats.first}–${stats.last} · ` +
      `${(stats.bytes / 1024).toFixed(1)}KB (gzip ${(stats.gzip / 1024).toFixed(1)}KB)`
  );
}

main();
