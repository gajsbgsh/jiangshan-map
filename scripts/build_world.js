#!/usr/bin/env node
/**
 * Build / validate the world-context layer (同期世界).
 *
 *   node scripts/build_world.js            # sort events, rewrite pretty JSON, print stats
 *   node scripts/build_world.js --check    # validate only; non-zero exit on problems
 *
 * The polity slices come from Cliopatria (CC BY 4.0) and are generated offline:
 *   data/world/polities.json  — 50-year slices, top 10 polities by area
 * The figure groups are a small curated layer for the world sidebar:
 *   data/world/figures.json  — four China/world contemporaneous pairs
 * Regeneration notes live in data/world/README.md.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const EVENT_PATH = path.join(ROOT, 'data/world/events.json');
const POLITY_PATH = path.join(ROOT, 'data/world/polities.json');
const FIGURES_PATH = path.join(ROOT, 'data/world/figures.json');

const REGIONS = new Set(['ea', 'ca', 'sa', 'wa', 'eu', 'af', 'am', 'oc', 'gl']);
const MIN_YEAR = -403;
const MAX_YEAR = 2026;

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function validateEvents(doc) {
  const errors = [];
  const seen = new Set();
  const events = doc.e || [];
  if (!Array.isArray(events)) return ['events.e is not an array'];

  for (const [i, row] of events.entries()) {
    if (!Array.isArray(row) || row.length !== 4) {
      errors.push(`e[${i}] must be [year, title, region, place]`);
      continue;
    }
    const [year, title, region, place] = row;
    if (!Number.isInteger(year) || year === 0 || year < MIN_YEAR || year > MAX_YEAR) {
      errors.push(`e[${i}] bad year: ${year}`);
    }
    if (typeof title !== 'string' || title.trim().length < 4 || title.length > 60) {
      errors.push(`e[${i}] bad title: ${title}`);
    }
    if (!REGIONS.has(region)) errors.push(`e[${i}] bad region: ${region}`);
    if (typeof place !== 'string' || !place.trim()) errors.push(`e[${i}] empty place`);
    const key = `${year}|${title}`;
    if (seen.has(key)) errors.push(`e[${i}] duplicate: ${key}`);
    seen.add(key);
  }

  for (let i = 1; i < events.length; i += 1) {
    if (events[i][0] < events[i - 1][0]) {
      errors.push(`e[${i}] out of order: ${events[i - 1][0]} -> ${events[i][0]}`);
      break;
    }
  }
  return errors;
}

function validatePolities(doc) {
  const errors = [];
  const slices = doc.slices || [];
  if (!Array.isArray(slices) || !slices.length) return ['polities.slices is empty'];
  for (const [i, slice] of slices.entries()) {
    if (!Number.isInteger(slice.y)) errors.push(`slices[${i}] bad year`);
    if (!Array.isArray(slice.p)) {
      errors.push(`slices[${i}] p is not an array`);
      continue;
    }
    if (slice.p.length > 10) errors.push(`slices[${i}] has ${slice.p.length} polities (>10)`);
    for (const [j, row] of slice.p.entries()) {
      if (!Array.isArray(row) || row.length !== 4) {
        errors.push(`slices[${i}].p[${j}] must be [zh, en, area, qid]`);
        continue;
      }
      const [zh, en, area, qid] = row;
      if (!zh || !en) errors.push(`slices[${i}].p[${j}] missing name`);
      if (typeof area !== 'number' || area <= 0) errors.push(`slices[${i}].p[${j}] bad area`);
      if (qid && !/^Q\d+$/.test(qid)) errors.push(`slices[${i}].p[${j}] bad qid: ${qid}`);
    }
  }
  return errors;
}

function validateFigures(doc) {
  const errors = [];
  const figures = doc.f || [];
  if (!Array.isArray(figures) || !figures.length) return ['figures.f is empty'];
  if (doc.v !== 1) errors.push('figures.v must be 1');
  const seen = new Set();
  let lastStart = -Infinity;
  for (const [i, item] of figures.entries()) {
    const at = `f[${i}]`;
    if (!item || typeof item !== 'object') {
      errors.push(`${at} is not an object`);
      continue;
    }
    if (!/^[a-z][a-z0-9-]*$/.test(item.id || '')) errors.push(`${at} bad id: ${item.id}`);
    if (seen.has(item.id)) errors.push(`${at} duplicate id: ${item.id}`);
    seen.add(item.id);
    for (const key of ['era', 'name', 'en', 'dates', 'place', 'role', 'bio', 'cn', 'link', 'quote', 'source', 'original']) {
      if (typeof item[key] !== 'string' || !item[key].trim()) errors.push(`${at} missing ${key}`);
    }
    if (!Array.isArray(item.range) || item.range.length !== 2 || !item.range.every(Number.isInteger)) {
      errors.push(`${at} range must be [start, end]`);
    } else {
      const [start, end] = item.range;
      if (start >= end) errors.push(`${at} range is not ascending: ${start}→${end}`);
      if (start < lastStart) errors.push(`${at} is out of chronological order`);
      lastStart = start;
    }
    if (typeof item.sourceUrl !== 'string' || !/^https?:\/\//.test(item.sourceUrl)) {
      errors.push(`${at} bad sourceUrl`);
    }
  }
  return errors;
}

function stats(doc) {
  const byRegion = {};
  let maxGap = 0;
  let gapAt = null;
  const events = doc.e;
  for (const [, , region] of events) byRegion[region] = (byRegion[region] || 0) + 1;
  for (let i = 1; i < events.length; i += 1) {
    const gap = events[i][0] - events[i - 1][0];
    if (gap > maxGap) {
      maxGap = gap;
      gapAt = [events[i - 1][0], events[i][0]];
    }
  }
  return { total: events.length, byRegion, maxGap, gapAt };
}

function main() {
  const check = process.argv.includes('--check');
  const eventsDoc = readJson(EVENT_PATH);
  const politiesDoc = readJson(POLITY_PATH);
  const figuresDoc = readJson(FIGURES_PATH);
  if (!check) eventsDoc.e.sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1], 'zh'));
  const errors = [
    ...validateEvents(eventsDoc),
    ...validatePolities(politiesDoc),
    ...validateFigures(figuresDoc),
  ];

  if (errors.length) {
    console.error(`✗ world data has ${errors.length} problem(s):`);
    for (const e of errors.slice(0, 30)) console.error(`  - ${e}`);
    process.exit(1);
  }

  eventsDoc.e.sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1], 'zh'));
  const s = stats(eventsDoc);

  if (!check) {
    const head = { ...eventsDoc };
    delete head.e;
    const header = JSON.stringify(head, null, 2).replace(/\n}$/, '');
    const rows = eventsDoc.e
      .map(([y, t, r, p]) => `    [${y}, ${JSON.stringify(t)}, ${JSON.stringify(r)}, ${JSON.stringify(p)}]`)
      .join(',\n');
    fs.writeFileSync(EVENT_PATH, `${header},\n  "e": [\n${rows}\n  ]\n}\n`, 'utf8');
  }

  console.log(
    `✓ world data: ${s.total} events · ${politiesDoc.slices.length} polity slices · ` +
      `${figuresDoc.f.length} figure groups · ` +
      `max gap ${s.maxGap}y (${s.gapAt ? `${s.gapAt[0]}→${s.gapAt[1]}` : 'n/a'})`
  );
  console.log(
    '  regions: ' +
      Object.entries(s.byRegion)
        .sort((a, b) => b[1] - a[1])
        .map(([k, v]) => `${k}=${v}`)
        .join(' · ')
  );
}

main();
