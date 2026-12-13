#!/usr/bin/env node
/**
 * Build data/world/countries.json from Natural Earth 1:110m Admin 0 Countries.
 *
 * Usage:
 *   node scripts/build_world_countries.js            # download if needed, write output
 *   node scripts/build_world_countries.js --check    # verify the committed file is current
 *   node scripts/build_world_countries.js --src <path> --out <path>
 *
 * The output is intentionally small: only the properties the atlas uses, coordinates
 * rounded to 3 decimals (~100 m), and Taiwan merged into China so the global reference
 * agrees with the China map. Natural Earth is public domain.
 */
'use strict';

const fs = require('fs');
const https = require('https');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SOURCE_URL =
  'https://cdn.jsdelivr.net/gh/nvkelso/natural-earth-vector@master/geojson/ne_110m_admin_0_countries.geojson';
const DEFAULT_SRC = path.join(ROOT, 'data/world/ne_110m_admin_0_countries.geojson');
const DEFAULT_OUT = path.join(ROOT, 'data/world/countries.json');
const EARTH_RADIUS_KM = 6371.0088;
const DEG = Math.PI / 180;
// Antarctica's -90° edge is outside Mercator's finite range; a country reference map
// commonly omits it. It has no events and is not a state.
const EXCLUDE_IDS = new Set(['ATA']);

// Natural Earth carries formal names for a few states; map labels and cards read better
// with the short name used by the rest of the atlas. [zh-Hans, zh-Hant, en]
const SHORT_NAMES = {
  CHN: ['中国', '中國', 'China'],
  PRK: ['朝鲜', '朝鮮', 'North Korea'],
  KOR: ['韩国', '韓國', 'South Korea'],
  BIH: ['波黑', '波赫', 'Bosnia and Herzegovina'],
  CYN: ['北塞浦路斯', '北賽普勒斯', 'Northern Cyprus'],
  ATF: ['法属南部领地', '法屬南部領地', 'French Southern Territories'],
  COD: ['刚果（金）', '剛果（金）', 'DR Congo'],
  COG: ['刚果（布）', '剛果（布）', 'Congo'],
  PSE: ['巴勒斯坦', '巴勒斯坦', 'Palestine'],
  SWZ: ['斯威士兰', '史瓦帝尼', 'Eswatini'],
};

function parseArgs(argv) {
  const opts = { check: false, src: DEFAULT_SRC, out: DEFAULT_OUT };
  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--check') opts.check = true;
    else if (arg === '--src') opts.src = path.resolve(argv[++i]);
    else if (arg === '--out') opts.out = path.resolve(argv[++i]);
    else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node scripts/build_world_countries.js [--check] [--src file] [--out file]');
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return opts;
}

function download(url, dest) {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const file = fs.createWriteStream(dest);
    const req = https.get(url, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        file.close();
        fs.unlink(dest, () => {});
        download(res.headers.location, dest).then(resolve, reject);
        return;
      }
      if (res.statusCode !== 200) {
        file.close();
        fs.unlink(dest, () => {});
        reject(new Error(`HTTP ${res.statusCode} for ${url}`));
        return;
      }
      res.pipe(file);
      file.on('finish', () => file.close(() => resolve(dest)));
    });
    req.setTimeout(120000, () => req.destroy(new Error('Download timed out')));
    req.on('error', (err) => {
      file.close();
      fs.unlink(dest, () => {});
      reject(err);
    });
  });
}

function roundCoord(value) {
  return Math.round(value * 1000) / 1000;
}

function cleanRing(ring) {
  const out = [];
  for (const point of ring) {
    if (!Array.isArray(point) || point.length < 2) continue;
    const lng = roundCoord(Number(point[0]));
    const lat = roundCoord(Number(point[1]));
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    if (lat < -90 || lat > 90) continue;
    const prev = out[out.length - 1];
    if (prev && prev[0] === lng && prev[1] === lat) continue;
    out.push([lng, lat]);
  }
  if (out.length < 3) return null;
  const first = out[0];
  const last = out[out.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) out.push([first[0], first[1]]);
  return out.length >= 4 ? out : null;
}

function ringAreaKm2(ring) {
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i += 1) {
    const [lng1, lat1] = ring[i];
    const [lng2, lat2] = ring[i + 1];
    sum += (lng2 - lng1) * DEG * (2 + Math.sin(lat1 * DEG) + Math.sin(lat2 * DEG));
  }
  return Math.abs((sum * EARTH_RADIUS_KM * EARTH_RADIUS_KM) / 2);
}

function polygonAreaKm2(polygon) {
  if (!Array.isArray(polygon) || !polygon.length) return 0;
  let area = ringAreaKm2(polygon[0]);
  for (let i = 1; i < polygon.length; i += 1) area -= ringAreaKm2(polygon[i]);
  return Math.max(0, area);
}

function cleanGeometry(geometry) {
  if (!geometry) return null;
  if (geometry.type === 'Polygon') {
    const rings = geometry.coordinates.map(cleanRing).filter(Boolean);
    if (!rings.length || ringAreaKm2(rings[0]) <= 0.0001) return null;
    return { type: 'Polygon', coordinates: rings };
  }
  if (geometry.type === 'MultiPolygon') {
    const polygons = [];
    for (const polygon of geometry.coordinates) {
      const rings = polygon.map(cleanRing).filter(Boolean);
      if (rings.length && ringAreaKm2(rings[0]) > 0.0001) polygons.push(rings);
    }
    if (!polygons.length) return null;
    return { type: 'MultiPolygon', coordinates: polygons };
  }
  return null;
}

function geometryAreaKm2(geometry) {
  if (!geometry) return 0;
  if (geometry.type === 'Polygon') return polygonAreaKm2(geometry.coordinates);
  return geometry.coordinates.reduce((sum, poly) => sum + polygonAreaKm2(poly), 0);
}

function toMultiPolygon(geometry) {
  if (!geometry) return [];
  return geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
}

function mapRegion(id, continent, subregion) {
  if (continent === 'Asia') {
    if (subregion === 'Southern Asia') return 'sa';
    if (subregion === 'Central Asia') return 'ca';
    if (subregion === 'Western Asia') return 'wa';
    return 'ea';
  }
  if (continent === 'Europe') return 'eu';
  if (continent === 'Africa') return subregion === 'Northern Africa' ? 'wa' : 'af';
  if (continent === 'North America' || continent === 'South America') return 'am';
  if (continent === 'Oceania') return 'oc';
  return 'gl';
}

function labelRankValue(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 6;
}

function featureId(props, used) {
  let id = String(props.ISO_A3 || '').trim();
  if (!id || id === '-99') id = String(props.ADM0_A3 || '').trim();
  if (!id || id === '-99') id = String(props.SOV_A3 || '').trim();
  if (!id || id === '-99') id = String(props.NAME_EN || props.NAME || 'X').replace(/[^A-Za-z0-9]/g, '').slice(0, 6).toUpperCase();
  let out = id;
  let n = 2;
  while (used.has(out)) out = `${id}-${n++}`;
  used.add(out);
  return out;
}

function buildFeatures(raw) {
  const features = [];
  const used = new Set();
  for (const feature of raw.features || []) {
    const props = feature.properties || {};
    const geometry = cleanGeometry(feature.geometry);
    if (!geometry) continue;
    const continent = props.CONTINENT || '';
    const subregion = props.SUBREGION || '';
    const id = featureId(props, used);
    if (EXCLUDE_IDS.has(id)) continue;
    const short = SHORT_NAMES[id];
    const fullZh = props.NAME_ZH || props.NAME || props.NAME_EN || id;
    const fullZht = props.NAME_ZHT || fullZh;
    const fullEn = props.NAME_EN || props.NAME || id;
    features.push({
      type: 'Feature',
      properties: {
        id,
        zh: short ? short[0] : fullZh,
        zht: short ? short[1] : fullZht,
        en: short ? short[2] : fullEn,
        fullZh,
        fullZht,
        fullEn,
        type: props.TYPE || 'Country',
        continent,
        subregion,
        region: mapRegion(id, continent, subregion),
        labelX: Number.isFinite(Number(props.LABEL_X)) ? roundCoord(Number(props.LABEL_X)) : null,
        labelY: Number.isFinite(Number(props.LABEL_Y)) ? roundCoord(Number(props.LABEL_Y)) : null,
        labelRank: labelRankValue(props.LABELRANK),
        population: Number(props.POP_EST) || 0,
        area: Math.round(geometryAreaKm2(geometry)),
      },
      geometry,
    });
  }

  // Keep the global reference consistent with the China map: Taiwan is part of China.
  const china = features.find((f) => f.properties.id === 'CHN');
  const taiwanIdx = features.findIndex((f) => f.properties.id === 'TWN');
  if (china && taiwanIdx >= 0) {
    const taiwan = features[taiwanIdx];
    china.geometry = {
      type: 'MultiPolygon',
      coordinates: toMultiPolygon(china.geometry).concat(toMultiPolygon(taiwan.geometry)),
    };
    china.properties.area = Math.round(geometryAreaKm2(china.geometry));
    features.splice(taiwanIdx, 1);
  }

  // Draw large polygons first so small countries and islands stay clickable on top.
  features.sort((a, b) => b.properties.area - a.properties.area || a.properties.id.localeCompare(b.properties.id));
  return features;
}

function serialize(features) {
  const lines = [];
  lines.push('{');
  lines.push('  "schema": 1,');
  lines.push('  "source": "Natural Earth 1:110m Cultural Vectors — Admin 0 Countries",');
  lines.push(`  "sourceUrl": ${JSON.stringify(SOURCE_URL)},`);
  lines.push('  "license": "Public domain",');
  lines.push('  "updated": "2026-12-11",');
  lines.push('  "note": "现代国家/地区边界，仅作全球参照；台湾并入中国，边界不表示主权立场。",');
  lines.push('  "features": [');
  features.forEach((feature, idx) => {
    lines.push(`    ${JSON.stringify(feature)}${idx === features.length - 1 ? '' : ','}`);
  });
  lines.push('  ]');
  lines.push('}');
  return lines.join('\n') + '\n';
}

async function main() {
  const opts = parseArgs(process.argv);
  if (!fs.existsSync(opts.src)) {
    console.log(`Downloading ${SOURCE_URL}`);
    await download(SOURCE_URL, opts.src);
  }
  const raw = JSON.parse(fs.readFileSync(opts.src, 'utf8'));
  const features = buildFeatures(raw);
  const output = serialize(features);
  const stats = {
    features: features.length,
    polygons: features.reduce(
      (n, f) => n + (f.geometry.type === 'Polygon' ? 1 : f.geometry.coordinates.length),
      0
    ),
    bytes: Buffer.byteLength(output),
    gzip: require('zlib').gzipSync(Buffer.from(output)).length,
    labels: features.filter((f) => f.properties.labelRank <= 5 && f.properties.zh).length,
  };
  if (opts.check) {
    const current = fs.existsSync(opts.out) ? fs.readFileSync(opts.out, 'utf8') : '';
    if (current !== output) {
      console.error(`✗ ${path.relative(ROOT, opts.out)} is stale; run node scripts/build_world_countries.js`);
      process.exit(1);
    }
    console.log(`✓ world countries: ${stats.features} features · ${(stats.bytes / 1024).toFixed(1)}KB (gzip ${(stats.gzip / 1024).toFixed(1)}KB)`);
    return;
  }
  fs.writeFileSync(opts.out, output);
  console.log(
    `✓ world countries: ${stats.features} features · ${stats.polygons} polygons · ${stats.labels} labels · ` +
      `${(stats.bytes / 1024).toFixed(1)}KB (gzip ${(stats.gzip / 1024).toFixed(1)}KB)`
  );
  console.log(`  → ${path.relative(ROOT, opts.out)}`);
}

main().catch((err) => {
  console.error(err.stack || err.message || String(err));
  process.exit(1);
});
