/**
 * 全球地图（World Map）— 现代国家/地区参照层
 *
 * 独立于中国历史舆图的第二个 SVG 视图：复用 MercatorProjector、页面相机手势与
 * tooltip 视觉；数据只在第一次切到「全球」时加载。国家/地区支持悬停提示、点击
 * 选中、键盘选择，并通过 atlas:world-country 事件联动侧栏「世界」页。
 *
 * 数据：data/world/countries.json（Natural Earth 110m，公有领域）
 * 入口：js/atlas_world_map.js，由 app.js 在切换时懒加载。
 */
(function () {
  'use strict';

  var SVG_NS = 'http://www.w3.org/2000/svg';
  var SRC_COUNTRIES = 'data/world/countries.json';
  var SRC_EVENTS = 'data/world/events.json';
  var SRC_CHINA_EVENTS = 'data/world/china-events.json';
  var WORLD_BOUNDS = { west: -180, east: 180, south: -58, north: 78 };
  var WORLD_W = 1000;
  var WORLD_H = 700;
  var MIN_W = 120;
  var MAX_W = 2200;
  var WINDOW_YEARS = 35;
  var CARD_EVENTS = 2;

  var REGION_NAMES = {
    ea: '东亚',
    ca: '中亚',
    sa: '南亚',
    wa: '西亚·北非',
    eu: '欧洲',
    af: '非洲',
    am: '美洲',
    oc: '大洋洲',
    gl: '全球',
    cn: '中国',
  };

  var TYPE_NAMES = {
    'Sovereign country': '主权国家',
    Country: '国家',
    Dependency: '属地',
    Disputed: '争议地区',
    Indeterminate: '未定地区',
    Sovereignty: '特殊政体',
  };

  var STATE = {
    active: false,
    svg: null,
    projector: null,
    graticule: null,
    countries: null,
    labels: null,
    ring: null,
    oceanLabels: null,
    markers: null,
    cam: null,
    year: null,
    loaded: false,
    loading: false,
    error: null,
    features: [],
    events: [],
    chinaEvents: [],
    markerEvents: [],
    selectedId: null,
    hoverId: null,
    pointers: new Map(),
    drag: null,
    pinch: null,
    didPan: false,
    userMoved: false,
    raf: null,
    labelKey: '',
    lastLabelW: 0,
    loadPromise: null,
    uiBound: false,
  };

  function app() {
    return typeof window !== 'undefined' ? window.atlasApp : null;
  }

  function shellEl() {
    return document.getElementById('atlas-shell') || document.body;
  }

  function isEn() {
    var a = app();
    return Boolean(a && a.locale === 'en');
  }

  function isHant() {
    var a = app();
    return Boolean(a && a.locale === 'zh-tw');
  }

  function ui(zh, en) {
    if (isEn()) return en;
    if (isHant() && app() && typeof app()._zh === 'function') return app()._zh(zh);
    return zh;
  }

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatYear(year) {
    if (typeof year !== 'number' || !Number.isFinite(year)) return '';
    if (year < 0) return isEn() ? `${-year} BCE` : `前${-year}`;
    return isEn() ? `${year} CE` : String(year);
  }

  function formatArea(area) {
    if (!(area > 0)) return '';
    if (area >= 10000) {
      var wan = Math.round(area / 1000) / 10;
      return `${wan} 万 km²`;
    }
    return `${Math.round(area)} km²`;
  }

  function formatPopulation(pop) {
    if (!(pop > 0)) return '';
    if (pop >= 100000000) return `${Math.round(pop / 10000000) / 10} 亿`;
    if (pop >= 10000) return `${Math.round(pop / 10000)} 万`;
    return String(Math.round(pop));
  }

  function featureById(id) {
    for (var i = 0; i < STATE.features.length; i += 1) {
      if (STATE.features[i].properties.id === id) return STATE.features[i];
    }
    return null;
  }

  function localizedName(feature) {
    if (!feature) return '';
    var p = feature.properties;
    if (isEn()) return p.en || p.fullEn || p.zh;
    if (isHant()) return p.zht || p.fullZht || p.zh;
    return p.zh || p.fullZh || p.en;
  }

  function localizedFullName(feature) {
    if (!feature) return '';
    var p = feature.properties;
    if (isEn()) return p.fullEn || p.en || p.zh;
    if (isHant()) return p.fullZht || p.zht || p.zh;
    return p.fullZh || p.zh || p.en;
  }

  function regionName(code) {
    var zh = REGION_NAMES[code] || code || '';
    if (isEn()) {
      return (
        {
          ea: 'East Asia',
          ca: 'Central Asia',
          sa: 'South Asia',
          wa: 'West Asia & North Africa',
          eu: 'Europe',
          af: 'Africa',
          am: 'Americas',
          oc: 'Oceania',
          gl: 'Global',
        }[code] || code
      );
    }
    return isHant() && app() && typeof app()._zh === 'function' ? app()._zh(zh) : zh;
  }

  function typeName(type) {
    if (isEn()) return type || 'Country';
    return TYPE_NAMES[type] || type || '国家';
  }

  function assetUrl(relPath) {
    var el = document.getElementById('atlas-app-script');
    var v = el && el.dataset ? el.dataset.vWorldMap : '';
    return v ? `${relPath}?v=${encodeURIComponent(v)}` : relPath;
  }

  function fetchJson(url) {
    return fetch(url, { credentials: 'same-origin' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + url);
      return r.json();
    });
  }

  function getProjector() {
    if (STATE.projector) return STATE.projector;
    var Projector = window.MercatorProjector;
    if (!Projector) throw new Error('MercatorProjector 未载入');
    STATE.projector = new Projector(WORLD_W, WORLD_H, WORLD_BOUNDS);
    return STATE.projector;
  }

  function viewportRect() {
    if (!STATE.svg) return null;
    var rect = STATE.svg.getBoundingClientRect();
    if (rect && rect.width > 0 && rect.height > 0) return rect;
    return null;
  }

  function fitCamera() {
    var rect = viewportRect();
    var aspect = rect && rect.height > 0 ? rect.width / rect.height : 1000 / 620;
    if (!Number.isFinite(aspect) || aspect <= 0) aspect = 1000 / 620;
    var boxH = 540;
    // Portrait screens cannot show a 1.85:1 world map at full height without huge
    // letterboxing; crop the outer 12% and let the user pan. Landscape keeps the
    // whole world visible.
    var minW = aspect < 1.05 ? 760 : 1000;
    var camW = Math.max(minW, boxH * 1.04 * aspect);
    var camH = camW / aspect;
    return {
      x: 500 - camW / 2,
      y: 350 - camH / 2,
      w: camW,
      h: camH,
      zoom: 1000 / camW,
    };
  }

  function clampCamera(cam) {
    var marginX = Math.max(0, (cam.w - 1040) / 2);
    var marginY = Math.max(0, (cam.h - 620) / 2);
    cam.x = Math.max(-marginX - 60, Math.min(1000 + marginX - cam.w + 60, cam.x));
    cam.y = Math.max(-marginY - 60, Math.min(700 + marginY - cam.h + 60, cam.y));
    return cam;
  }

  function applyCamera() {
    if (!STATE.svg || !STATE.cam) return;
    var cam = STATE.cam;
    var viewBox = `${cam.x.toFixed(1)} ${cam.y.toFixed(1)} ${cam.w.toFixed(1)} ${cam.h.toFixed(1)}`;
    if (STATE.svg.getAttribute('viewBox') !== viewBox) STATE.svg.setAttribute('viewBox', viewBox);
    layoutLabels();
    layoutOceanLabels();
    layoutMarkerScale();
    updateSelectedRing();
    updateScaleBar();
  }

  function scheduleCamera() {
    if (STATE.raf !== null) return;
    STATE.raf = requestAnimationFrame(function () {
      STATE.raf = null;
      applyCamera();
    });
  }

  function screenToWorld(clientX, clientY, cam) {
    var rect = viewportRect();
    if (!rect || !cam) return [0, 0];
    var scale = Math.min(rect.width / cam.w, rect.height / cam.h);
    var padX = (rect.width - cam.w * scale) * 0.5;
    var padY = (rect.height - cam.h * scale) * 0.5;
    return [cam.x + (clientX - rect.left - padX) / scale, cam.y + (clientY - rect.top - padY) / scale];
  }

  function zoomToWidthAt(nextW, clientX, clientY) {
    var cam = STATE.cam;
    if (!cam) return;
    nextW = Math.max(MIN_W, Math.min(MAX_W, nextW));
    var anchor = screenToWorld(clientX, clientY, cam);
    var k = nextW / cam.w;
    var nextH = cam.h * k;
    var rect = viewportRect();
    if (!rect) return;
    var scale = Math.min(rect.width / nextW, rect.height / nextH);
    var padX = (rect.width - nextW * scale) * 0.5;
    var padY = (rect.height - nextH * scale) * 0.5;
    STATE.cam = clampCamera({
      x: anchor[0] - (clientX - rect.left - padX) / scale,
      y: anchor[1] - (clientY - rect.top - padY) / scale,
      w: nextW,
      h: nextH,
      zoom: 1000 / nextW,
    });
    STATE.userMoved = true;
    scheduleCamera();
  }

  function ensureSvg() {
    if (STATE.svg && document.body.contains(STATE.svg)) return STATE.svg;
    var stage = document.getElementById('svg-stage-wrap');
    if (!stage) return null;

    var svg = document.createElementNS(SVG_NS, 'svg');
    svg.id = 'world-svg';
    svg.setAttribute('class', 'world-svg');
    svg.setAttribute('xmlns', SVG_NS);
    svg.setAttribute('viewBox', '0 0 1000 700');
    svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', '世界现代国家与地区地图');

    svg.innerHTML =
      '<defs>' +
      '<linearGradient id="world-ocean-gradient" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0" stop-color="#dce6e1"></stop>' +
      '<stop offset="0.52" stop-color="#d2ddd8"></stop>' +
      '<stop offset="1" stop-color="#c7d5d1"></stop>' +
      '</linearGradient>' +
      '<radialGradient id="world-vignette-gradient" cx="50%" cy="47%" r="72%">' +
      '<stop offset="0.52" stop-color="#6b5a45" stop-opacity="0"></stop>' +
      '<stop offset="1" stop-color="#6b5a45" stop-opacity="0.10"></stop>' +
      '</radialGradient>' +
      '</defs>' +
      '<rect id="world-ocean" x="-2000" y="-2000" width="6000" height="6000"></rect>' +
      '<g id="world-graticule" aria-hidden="true"></g>' +
      '<g id="world-ocean-labels" aria-hidden="true"></g>' +
      '<g id="world-countries"></g>' +
      '<g id="world-event-layer"></g>' +
      '<circle id="world-selected-ring" class="world-selected-ring" cx="0" cy="0" r="0"></circle>' +
      '<g id="world-labels" aria-hidden="true"></g>' +
      '<rect id="world-vignette" x="-2000" y="-2000" width="6000" height="6000" pointer-events="none"></rect>';

    stage.appendChild(svg);
    STATE.svg = svg;
    STATE.graticule = svg.querySelector('#world-graticule');
    STATE.oceanLabels = svg.querySelector('#world-ocean-labels');
    STATE.countries = svg.querySelector('#world-countries');
    STATE.markers = svg.querySelector('#world-event-layer');
    STATE.labels = svg.querySelector('#world-labels');
    STATE.ring = svg.querySelector('#world-selected-ring');

    svg.addEventListener('pointerdown', onPointerDown);
    svg.addEventListener('pointermove', onPointerMove);
    svg.addEventListener('pointerup', onPointerUp);
    svg.addEventListener('pointercancel', onPointerCancel);
    svg.addEventListener('pointerleave', onPointerLeave);
    svg.addEventListener('wheel', onWheel, { passive: false });
    svg.addEventListener('dblclick', onDoubleClick);
    svg.addEventListener('click', function (e) {
      if (e.detail === 0 && !STATE.didPan) handleClick(e);
    });
    svg.addEventListener('keydown', onKeyDown);

    svg.hidden = true;
    return svg;
  }

  function renderGraticule() {
    if (!STATE.graticule) return;
    var p = getProjector();
    STATE.graticule.innerHTML = '';
    var frag = document.createDocumentFragment();

    for (var lon = -180; lon <= 180; lon += 30) {
      var top = p.toScreen(lon, 78);
      var bottom = p.toScreen(lon, -58);
      var v = document.createElementNS(SVG_NS, 'path');
      v.setAttribute('d', `M${top[0].toFixed(1)} ${top[1].toFixed(1)}L${bottom[0].toFixed(1)} ${bottom[1].toFixed(1)}`);
      v.setAttribute('class', 'world-graticule-line' + (lon === 0 ? ' is-prime' : ''));
      frag.appendChild(v);
    }

    for (var lat = -60; lat <= 60; lat += 30) {
      var d = '';
      for (var lng = -180; lng <= 180; lng += 5) {
        var pt = p.toScreen(lng, lat);
        d += (lng === -180 ? 'M' : 'L') + pt[0].toFixed(1) + ' ' + pt[1].toFixed(1);
      }
      var h = document.createElementNS(SVG_NS, 'path');
      h.setAttribute('d', d);
      h.setAttribute('class', 'world-graticule-line' + (lat === 0 ? ' is-equator' : ''));
      frag.appendChild(h);
    }

    STATE.graticule.appendChild(frag);
  }

  function renderOceanLabels() {
    if (!STATE.oceanLabels) return;
    var p = getProjector();
    STATE.oceanLabels.innerHTML = '';
    var frag = document.createDocumentFragment();
    var labels = isEn()
      ? [
          ['Pacific Ocean', -152, 8],
          ['Atlantic Ocean', -31, 19],
          ['Indian Ocean', 77, -22],
          ['Arctic Ocean', 0, 73],
        ]
      : [
          ['太平洋', -152, 8],
          ['大西洋', -31, 19],
          ['印度洋', 77, -22],
          ['北冰洋', 0, 73],
        ];
    labels.forEach(function (item) {
      var pt = p.toScreen(item[1], item[2]);
      if (!Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) return;
      var text = document.createElementNS(SVG_NS, 'text');
      text.setAttribute('x', pt[0].toFixed(1));
      text.setAttribute('y', pt[1].toFixed(1));
      text.setAttribute('class', 'world-ocean-label');
      text.setAttribute('text-anchor', 'middle');
      text.setAttribute('dominant-baseline', 'central');
      text.textContent = item[0];
      frag.appendChild(text);
    });
    STATE.oceanLabels.appendChild(frag);
    layoutOceanLabels();
  }

  function layoutOceanLabels() {
    if (!STATE.oceanLabels || !STATE.cam) return;
    var rect = viewportRect();
    var pxPerUnit = rect ? rect.width / STATE.cam.w : 1;
    var show = STATE.cam.w >= 720 && (!rect || rect.width >= 520);
    var desiredPx = rect && rect.width <= 760 ? 10 : 12;
    var fontUser = desiredPx / Math.max(0.1, pxPerUnit);
    var nodes = STATE.oceanLabels.querySelectorAll('.world-ocean-label');
    for (var i = 0; i < nodes.length; i += 1) {
      nodes[i].style.display = show ? '' : 'none';
      nodes[i].setAttribute('font-size', fontUser.toFixed(2));
    }
  }

  function renderCountries() {
    if (!STATE.countries) return;
    var p = getProjector();
    STATE.countries.innerHTML = '';
    var frag = document.createDocumentFragment();

    for (var i = 0; i < STATE.features.length; i += 1) {
      var feature = STATE.features[i];
      var d = p.shapeToSvgPath(feature.geometry, false);
      if (!d) continue;
      var path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute('d', d);
      path.setAttribute('class', 'world-country');
      path.setAttribute('vector-effect', 'non-scaling-stroke');
      path.dataset.countryId = feature.properties.id;
      path.dataset.region = feature.properties.region || '';
      if (feature.properties.id === 'CHN') path.classList.add('is-china');
      path.setAttribute('role', 'button');
      path.setAttribute('aria-label', `${localizedName(feature)} · ${regionName(feature.properties.region)}`);
      if (feature.properties.labelRank <= 3 || feature.properties.area > 500000) {
        path.setAttribute('tabindex', '0');
      } else {
        path.setAttribute('tabindex', '-1');
      }
      frag.appendChild(path);
    }

    STATE.countries.appendChild(frag);
  }

  function layoutLabels() {
    if (!STATE.labels || !STATE.cam) return;
    var cam = STATE.cam;
    var rect = viewportRect();
    var pxPerUnit = rect ? rect.width / cam.w : 1;
    var maxRank = cam.w > 600 ? 2 : cam.w > 450 ? 3 : cam.w > 320 ? 4 : 5;
    var desiredPx = rect && rect.width <= 640 ? 9.2 : 10.5;
    var fontUser = desiredPx / Math.max(0.1, pxPerUnit);
    var key = `${maxRank}|${fontUser.toFixed(2)}`;
    if (key === STATE.labelKey) return;
    STATE.labelKey = key;

    var nodes = STATE.labels.querySelectorAll('.world-country-label');
    for (var i = 0; i < nodes.length; i += 1) {
      var node = nodes[i];
      var rank = Number(node.dataset.rank) || 6;
      node.style.display = rank <= maxRank ? '' : 'none';
      var factor = rank <= 2 ? 1 : rank <= 3 ? 0.94 : rank <= 4 ? 0.88 : 0.82;
      node.setAttribute('font-size', (fontUser * factor).toFixed(2));
    }

    // Greedy collision culling: keep the most important label in dense areas
    // (Europe at world scale), let the rest appear as the camera zooms in.
    var visible = [];
    for (var j = 0; j < nodes.length; j += 1) {
      if (nodes[j].style.display !== 'none') visible.push(nodes[j]);
    }
    visible.sort(function (a, b) {
      return (
        (Number(a.dataset.rank) || 6) - (Number(b.dataset.rank) || 6) ||
        (Number(b.dataset.area) || 0) - (Number(a.dataset.area) || 0)
      );
    });
    var boxes = [];
    for (var k = 0; k < visible.length; k += 1) {
      var label = visible[k];
      var box;
      try {
        box = label.getBBox();
      } catch (_) {
        continue;
      }
      var overlaps = false;
      for (var b = 0; b < boxes.length; b += 1) {
        var other = boxes[b];
        if (
          box.x < other.x + other.width + 2 &&
          box.x + box.width + 2 > other.x &&
          box.y < other.y + other.height + 1.5 &&
          box.y + box.height + 1.5 > other.y
        ) {
          overlaps = true;
          break;
        }
      }
      if (overlaps) label.style.display = 'none';
      else boxes.push(box);
    }
  }

  function renderLabels() {
    if (!STATE.labels) return;
    var p = getProjector();
    STATE.labels.innerHTML = '';
    var frag = document.createDocumentFragment();

    for (var i = 0; i < STATE.features.length; i += 1) {
      var feature = STATE.features[i];
      var props = feature.properties;
      if (props.labelRank > 5 || props.labelX === null || props.labelY === null) continue;
      var pt = p.toScreen(props.labelX, props.labelY);
      if (!Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) continue;
      var text = document.createElementNS(SVG_NS, 'text');
      text.setAttribute('x', pt[0].toFixed(1));
      text.setAttribute('y', pt[1].toFixed(1));
      text.setAttribute('class', `world-country-label is-rank-${props.labelRank}`);
      text.dataset.rank = String(props.labelRank);
      text.dataset.area = String(props.area || 0);
      text.dataset.countryId = props.id;
      text.textContent = localizedName(feature);
      frag.appendChild(text);
    }

    STATE.labels.appendChild(frag);
    STATE.labelKey = '';
    syncSelectedLabel();
    layoutLabels();
  }

  function isChinaFeature(feature) {
    return Boolean(feature && feature.properties && feature.properties.id === 'CHN');
  }

  function eventRegionFor(feature) {
    return isChinaFeature(feature) ? 'cn' : feature && feature.properties ? feature.properties.region : '';
  }

  function markerRadius() {
    var camW = STATE.cam && STATE.cam.w ? STATE.cam.w : 1000;
    var rect = viewportRect();
    // Keep the dot roughly 4 CSS px on screen at every zoom and viewport width.
    var wantedPx = rect && rect.width <= 520 ? 4.4 : 4;
    if (rect && rect.width > 0) return Math.max(1.1, (wantedPx * camW) / rect.width);
    return Math.max(1.15, 3.1 * (camW / 1000));
  }

  function markerEventsInWindow(year) {
    if (typeof year !== 'number' || !STATE.chinaEvents.length) return [];
    var from = year - WINDOW_YEARS;
    var to = year + WINDOW_YEARS;
    var out = [];
    for (var i = 0; i < STATE.chinaEvents.length; i += 1) {
      var ev = STATE.chinaEvents[i];
      if (!Array.isArray(ev) || ev[2] !== 'cn') continue;
      if (ev[0] < from || ev[0] > to) continue;
      var lng = Number(ev[4]);
      var lat = Number(ev[5]);
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
      out.push({ ev: ev, index: i });
    }
    // Keep chronological order; the card and side list use the same complete
    // window. There are currently at most 37 China milestones in a ±35-year
    // window, all of which fit as points without a lossy cap.
    out.sort(function (a, b) {
      return Math.abs(a.ev[0] - year) - Math.abs(b.ev[0] - year) || a.ev[0] - b.ev[0];
    });
    return out;
  }

  function renderMarkers() {
    if (!STATE.markers) return;
    STATE.markers.innerHTML = '';
    STATE.markerEvents = [];
    var year = typeof STATE.year === 'number' ? STATE.year : app() && app().year;
    if (!STATE.active || typeof year !== 'number') return;
    var p = getProjector();
    var items = markerEventsInWindow(year);
    if (!items.length) return;
    var frag = document.createDocumentFragment();
    var r = markerRadius();
    for (var i = 0; i < items.length; i += 1) {
      var item = items[i];
      var pt = p.toScreen(Number(item.ev[4]), Number(item.ev[5]));
      if (!Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) continue;
      var g = document.createElementNS(SVG_NS, 'g');
      g.setAttribute('class', 'world-event-marker');
      g.setAttribute('transform', `translate(${pt[0].toFixed(1)} ${pt[1].toFixed(1)})`);
      g.dataset.eventIndex = String(item.index);
      g.setAttribute('role', 'button');
      g.setAttribute('tabindex', '0');
      g.setAttribute('aria-label', `${formatYear(item.ev[0])} · ${item.ev[1]}`);
      g.addEventListener('keydown', function (event) {
        if (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar') {
          event.preventDefault();
          event.stopPropagation();
          jumpToEvent(this.dataset.eventIndex);
        }
      });
      var halo = document.createElementNS(SVG_NS, 'circle');
      halo.setAttribute('class', 'world-event-halo');
      halo.setAttribute('r', (r * 2.35).toFixed(2));
      var dot = document.createElementNS(SVG_NS, 'circle');
      dot.setAttribute('class', 'world-event-dot');
      dot.setAttribute('r', r.toFixed(2));
      g.appendChild(halo);
      g.appendChild(dot);
      frag.appendChild(g);
      STATE.markerEvents.push(item);
    }
    STATE.markers.appendChild(frag);
    syncMarkerSelection();
  }

  function layoutMarkerScale() {
    if (!STATE.markers) return;
    var r = markerRadius();
    var dots = STATE.markers.querySelectorAll('.world-event-dot');
    var halos = STATE.markers.querySelectorAll('.world-event-halo');
    for (var i = 0; i < dots.length; i += 1) dots[i].setAttribute('r', r.toFixed(2));
    for (var j = 0; j < halos.length; j += 1) halos[j].setAttribute('r', (r * 2.35).toFixed(2));
  }

  function syncMarkerSelection() {
    if (!STATE.markers) return;
    STATE.markers.classList.toggle('has-world-selection', Boolean(STATE.selectedId));
    STATE.markers.classList.toggle('is-china-selected', STATE.selectedId === 'CHN');
  }

  function eventByIndex(index) {
    var i = Number(index);
    if (!Number.isFinite(i) || i < 0 || i >= STATE.chinaEvents.length) return null;
    return STATE.chinaEvents[i];
  }

  function showEventTooltip(e, marker) {
    var ev = eventByIndex(marker && marker.dataset ? marker.dataset.eventIndex : '');
    if (!ev) return;
    var a = app();
    var html =
      `<b>${esc(formatYear(ev[0]))} · ${esc(ev[1])}</b>` +
      `<div class="tt-sub">${esc(ev[3] || '中国')} · ${esc(ui('中国同期事件', 'China event'))}</div>` +
      `<div class="tt-sub">${esc(ui('点击跳转到该年份', 'Click to jump to this year'))}</div>`;
    if (a && typeof a._showHoverTip === 'function') {
      a._showHoverTip(e, html);
      return;
    }
    var tip = document.getElementById('hover-tip');
    if (!tip) return;
    tip.innerHTML = html;
    tip.classList.remove('is-hidden');
  }

  function jumpToEvent(index) {
    var ev = eventByIndex(index);
    if (!ev) return;
    var a = app();
    if (a && typeof a.jumpToYear === 'function') a.jumpToYear(ev[0]);
    else STATE.year = ev[0];
    selectCountry('CHN');
    renderMarkers();
  }

  function syncSelectedLabel() {
    if (!STATE.labels) return;
    var nodes = STATE.labels.querySelectorAll('.world-country-label');
    for (var i = 0; i < nodes.length; i += 1) {
      nodes[i].classList.toggle('is-selected-label', Boolean(STATE.selectedId) && nodes[i].dataset.countryId === STATE.selectedId);
    }
  }

  function updateSelectedRing() {
    if (!STATE.ring) return;
    var feature = STATE.selectedId ? featureById(STATE.selectedId) : null;
    if (!feature || !STATE.cam) {
      STATE.ring.setAttribute('r', '0');
      STATE.ring.classList.remove('is-on');
      return;
    }
    var props = feature.properties;
    var lng = props.labelX;
    var lat = props.labelY;
    if (lng === null || lat === null) {
      var bbox = geometryBBox(feature.geometry);
      lng = (bbox[0] + bbox[2]) / 2;
      lat = (bbox[1] + bbox[3]) / 2;
    }
    var pt = getProjector().toScreen(lng, lat);
    var r = Math.max(8, 13 * (STATE.cam.w / 1000));
    STATE.ring.setAttribute('cx', pt[0].toFixed(1));
    STATE.ring.setAttribute('cy', pt[1].toFixed(1));
    STATE.ring.setAttribute('r', r.toFixed(1));
    STATE.ring.classList.add('is-on');
  }

  function geometryBBox(geometry) {
    var minX = Infinity;
    var minY = Infinity;
    var maxX = -Infinity;
    var maxY = -Infinity;
    function walk(node) {
      if (typeof node[0] === 'number') {
        if (node[0] < minX) minX = node[0];
        if (node[0] > maxX) maxX = node[0];
        if (node[1] < minY) minY = node[1];
        if (node[1] > maxY) maxY = node[1];
        return;
      }
      for (var i = 0; i < node.length; i += 1) walk(node[i]);
    }
    walk(geometry.coordinates);
    return [minX, minY, maxX, maxY];
  }

  function setHover(id) {
    if (STATE.hoverId === id) return;
    if (STATE.hoverId) {
      var prev = STATE.countries && STATE.countries.querySelector(`[data-country-id="${STATE.hoverId}"]`);
      if (prev) prev.classList.remove('is-hover');
    }
    STATE.hoverId = id;
    if (id) {
      var next = STATE.countries && STATE.countries.querySelector(`[data-country-id="${id}"]`);
      if (next) next.classList.add('is-hover');
    }
  }

  function showTooltip(e, feature) {
    var a = app();
    var props = feature.properties;
    var html =
      `<b>${esc(localizedName(feature))}</b>` +
      `<div class="tt-sub">${esc(isEn() ? localizedFullName(feature) : props.en)} · ${esc(regionName(props.region))}</div>` +
      `<div class="tt-sub">${esc(ui('点击查看该地区同期事件', 'Click to see events from this region'))}</div>`;
    if (a && typeof a._showHoverTip === 'function') {
      a._showHoverTip(e, html);
      return;
    }
    var tip = document.getElementById('hover-tip');
    if (!tip) return;
    tip.innerHTML = html;
    tip.classList.remove('is-hidden');
  }

  function hideTooltip() {
    var a = app();
    if (a && a.hoverTip) a.hoverTip.classList.add('is-hidden');
    else {
      var tip = document.getElementById('hover-tip');
      if (tip) tip.classList.add('is-hidden');
    }
  }

  function renderCard(feature) {
    var card = document.getElementById('world-country-card');
    if (!card || !feature) return;
    var props = feature.properties;
    var a = app();
    var year = typeof STATE.year === 'number' ? STATE.year : a && a.year;
    var nameEl = document.getElementById('wcc-name');
    var enEl = document.getElementById('wcc-en');
    var metaEl = document.getElementById('wcc-meta');
    var statsEl = document.getElementById('wcc-stats');
    var yearEl = document.getElementById('wcc-year');
    var listEl = document.getElementById('wcc-events');
    var openBtn = document.getElementById('wcc-open');

    if (nameEl) nameEl.textContent = localizedName(feature);
    if (enEl) {
      var fullName = localizedFullName(feature);
      enEl.textContent = isEn() ? fullName : props.en;
      enEl.style.display = isEn() && (!fullName || fullName === localizedName(feature)) ? 'none' : '';
    }
    if (metaEl) metaEl.textContent = `${regionName(props.region)} · ${typeName(props.type)}`;
    if (statsEl) {
      var bits = [];
      var area = formatArea(props.area);
      var pop = formatPopulation(props.population);
      if (area) bits.push(ui('面积约 ', 'Area ') + area);
      if (pop) bits.push(ui('人口约 ', 'Pop. ') + pop);
      statsEl.textContent = bits.join(' · ');
    }

    var hits = regionEvents(year, eventRegionFor(feature));
    if (yearEl) {
      if (typeof year !== 'number') {
        yearEl.textContent = ui('选择年份查看同期事件', 'Pick a year to see events');
      } else {
        yearEl.textContent =
          formatYear(year) +
          (isEn() ? ' · ' : ' 年 · ') +
          (hits.length ? `${hits.length} ` : '0 ') +
          ui('条同期事件', 'events in ±' + WINDOW_YEARS + ' years');
      }
    }

    if (listEl) {
      listEl.innerHTML = '';
      if (!isEn()) {
        var nearest = hits
          .slice()
          .sort(function (a, b) {
            return Math.abs(a[0] - year) - Math.abs(b[0] - year) || a[0] - b[0];
          })
          .slice(0, CARD_EVENTS);
        nearest.forEach(function (ev) {
          var li = document.createElement('li');
          li.innerHTML = `<span class="wcc-ev-year">${esc(formatYear(ev[0]))}</span><span class="wcc-ev-title">${esc(ev[1])}</span>`;
          listEl.appendChild(li);
        });
        if (!nearest.length) {
          var empty = document.createElement('li');
          empty.className = 'wcc-ev-empty';
          empty.textContent = ui('该地区这一时段暂未收录事件。', 'No events recorded for this period.');
          listEl.appendChild(empty);
        }
      }
    }

    if (openBtn) {
      openBtn.disabled = !props.region;
      openBtn.textContent = ui('查看该地区同期事件 ›', 'See regional events ›');
    }

    card.classList.remove('is-hidden');
  }

  function regionEvents(year, region) {
    if (typeof year !== 'number') return [];
    var from = year - WINDOW_YEARS;
    var to = year + WINDOW_YEARS;
    var source = region === 'cn' ? STATE.chinaEvents : STATE.events;
    var out = [];
    for (var i = 0; i < source.length; i += 1) {
      var ev = source[i];
      if (!Array.isArray(ev) || ev[2] !== region) continue;
      if (ev[0] >= from && ev[0] <= to) out.push(ev);
    }
    return out;
  }

  function selectCountry(id, opts) {
    var feature = featureById(id);
    if (!feature) return;
    STATE.selectedId = id;
    var paths = STATE.countries ? STATE.countries.querySelectorAll('.world-country') : [];
    for (var i = 0; i < paths.length; i += 1) {
      paths[i].classList.toggle('is-selected', paths[i].dataset.countryId === id);
    }
    updateSelectedRing();
    renderCard(feature);
    syncSelectedLabel();
    var shell = shellEl();
    if (shell) {
      shell.classList.add('has-world-selection');
      shell.classList.toggle('is-china-selected', feature.properties.id === 'CHN');
    }
    try {
      document.dispatchEvent(
        new CustomEvent('atlas:world-country', {
          detail: {
            id: feature.properties.id,
            zh: feature.properties.zh,
            en: feature.properties.en,
            region: eventRegionFor(feature),
            name: localizedName(feature),
          },
        })
      );
    } catch (_) {}
    if (opts && opts.focus && STATE.svg) {
      var path = STATE.countries && STATE.countries.querySelector(`[data-country-id="${id}"]`);
      if (path && typeof path.focus === 'function') path.focus({ preventScroll: true });
    }
  }

  function clearSelection() {
    STATE.selectedId = null;
    if (STATE.countries) {
      var paths = STATE.countries.querySelectorAll('.world-country.is-selected');
      for (var i = 0; i < paths.length; i += 1) paths[i].classList.remove('is-selected');
    }
    updateSelectedRing();
    syncSelectedLabel();
    syncMarkerSelection();
    var card = document.getElementById('world-country-card');
    if (card) card.classList.add('is-hidden');
    var shell = shellEl();
    if (shell) {
      shell.classList.remove('has-world-selection');
      shell.classList.remove('is-china-selected');
    }
    try {
      document.dispatchEvent(new CustomEvent('atlas:world-country-clear'));
    } catch (_) {}
  }

  function handleClick(e) {
    var target = e.target;
    // Pointer capture retargets pointerup to the root SVG; ask the document what is
    // actually under the cursor. Keyboard activation keeps its event target.
    var fromPointer = e.type === 'pointerup' || e.type === 'pointercancel' || e.detail !== 0;
    if (fromPointer && typeof document.elementFromPoint === 'function') {
      target = document.elementFromPoint(e.clientX, e.clientY) || target;
    }
    if (!target || !target.closest) return;
    var marker = target.closest('.world-event-marker');
    if (marker) {
      jumpToEvent(marker.dataset.eventIndex);
      return;
    }
    var country = target.closest('.world-country');
    if (country) selectCountry(country.dataset.countryId);
    else clearSelection();
  }

  function onPointerDown(e) {
    if (!STATE.active) return;
    e.stopPropagation();
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (STATE.svg.setPointerCapture) STATE.svg.setPointerCapture(e.pointerId);
    STATE.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    STATE.didPan = false;
    hideTooltip();

    if (STATE.pointers.size === 1) {
      STATE.pinch = null;
      STATE.drag = {
        startX: e.clientX,
        startY: e.clientY,
        camX: STATE.cam.x,
        camY: STATE.cam.y,
      };
    } else if (STATE.pointers.size === 2) {
      STATE.drag = null;
      var pts = Array.from(STATE.pointers.values());
      STATE.pinch = {
        dist: Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)),
        camW: STATE.cam.w,
        camH: STATE.cam.h,
      };
      STATE.didPan = true;
    }
  }

  function onPointerMove(e) {
    if (!STATE.active) return;
    e.stopPropagation();
    if (STATE.pointers.has(e.pointerId)) {
      STATE.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    if (STATE.pointers.size === 2 && STATE.pinch) {
      STATE.didPan = true;
      var pts = Array.from(STATE.pointers.values());
      var dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      var factor = dist / STATE.pinch.dist;
      var midX = (pts[0].x + pts[1].x) * 0.5;
      var midY = (pts[0].y + pts[1].y) * 0.5;
      zoomToWidthAt(STATE.pinch.camW / factor, midX, midY);
      return;
    }

    if (!STATE.drag) {
      if (e.pointerType === 'touch') return;
      var marker = e.target && e.target.closest ? e.target.closest('.world-event-marker') : null;
      if (marker) {
        setHover(null);
        showEventTooltip(e, marker);
        return;
      }
      var target = e.target && e.target.closest ? e.target.closest('.world-country') : null;
      if (target) {
        setHover(target.dataset.countryId);
        var feature = featureById(target.dataset.countryId);
        if (feature) showTooltip(e, feature);
      } else {
        setHover(null);
        hideTooltip();
      }
      return;
    }

    var dx = e.clientX - STATE.drag.startX;
    var dy = e.clientY - STATE.drag.startY;
    if (Math.hypot(dx, dy) > 4) {
      STATE.didPan = true;
      setHover(null);
      hideTooltip();
      if (STATE.svg.classList) STATE.svg.classList.add('is-panning');
    }
    if (!STATE.didPan) return;
    var rect = viewportRect();
    if (!rect) return;
    var scale = Math.min(rect.width / STATE.cam.w, rect.height / STATE.cam.h);
    STATE.cam.x = STATE.drag.camX - dx / scale;
    STATE.cam.y = STATE.drag.camY - dy / scale;
    STATE.userMoved = true;
    clampCamera(STATE.cam);
    scheduleCamera();
  }

  function finishPointer(e, cancelled) {
    var wasPan = STATE.didPan;
    STATE.pointers.delete(e.pointerId);
    if (STATE.pointers.size < 2) STATE.pinch = null;
    if (STATE.pointers.size === 1) {
      var rem = Array.from(STATE.pointers.values())[0];
      STATE.drag = { startX: rem.x, startY: rem.y, camX: STATE.cam.x, camY: STATE.cam.y };
      return;
    }
    STATE.drag = null;
    if (STATE.svg.classList) STATE.svg.classList.remove('is-panning');
    if (!cancelled && !wasPan && STATE.active) handleClick(e);
  }

  function onPointerUp(e) {
    if (STATE.active) e.stopPropagation();
    finishPointer(e, false);
  }

  function onPointerCancel(e) {
    if (STATE.active) e.stopPropagation();
    finishPointer(e, true);
  }

  function onPointerLeave(e) {
    if (e.pointerType === 'touch') return;
    if (STATE.active) e.stopPropagation();
    setHover(null);
    hideTooltip();
  }

  function onWheel(e) {
    if (!STATE.active) return;
    e.stopPropagation();
    e.preventDefault();
    var factor = Math.exp(-e.deltaY * 0.0015);
    zoomToWidthAt(STATE.cam.w / factor, e.clientX, e.clientY);
  }

  function onDoubleClick(e) {
    if (!STATE.active) return;
    e.preventDefault();
    zoomToWidthAt(STATE.cam.w / 1.7, e.clientX, e.clientY);
  }

  function onKeyDown(e) {
    if (!STATE.active) return;
    if (e.key === 'Escape') {
      clearSelection();
      return;
    }
    if (e.key !== 'Enter' && e.key !== ' ') return;
    var target = e.target;
    if (!target || !target.closest) return;
    var country = target.closest('.world-country');
    if (!country) return;
    e.preventDefault();
    selectCountry(country.dataset.countryId, { focus: true });
  }

  function updateScaleBar() {
    var lblEl = document.getElementById('scale-label-text');
    var barEl = document.getElementById('scale-ruler-bar');
    var rect = viewportRect();
    if (!lblEl || !barEl || !rect || !STATE.cam) return;
    var screenScale = Math.min(rect.width / STATE.cam.w, rect.height / STATE.cam.h);
    var center = getProjector().toGeo(STATE.cam.x + STATE.cam.w * 0.5, STATE.cam.y + STATE.cam.h * 0.5);
    var lat = Math.max(-70, Math.min(70, center[1] || 0));
    var kmPerSvgUnit = (111.32 * Math.cos((lat * Math.PI) / 180)) / getProjector().scale;
    var kmPerCssPx = kmPerSvgUnit / Math.max(0.05, screenScale);
    var candidates = [50, 100, 200, 500, 1000, 2000, 3000, 5000];
    var bestKm = 1000;
    var bestDiff = Infinity;
    for (var i = 0; i < candidates.length; i += 1) {
      var px = candidates[i] / kmPerCssPx;
      var diff = Math.abs(px - 86);
      if (px >= 48 && px <= 145 && diff < bestDiff) {
        bestDiff = diff;
        bestKm = candidates[i];
      }
    }
    var barPx = Math.max(44, Math.min(150, Math.round(bestKm / kmPerCssPx)));
    barEl.style.width = `${barPx}px`;
    lblEl.textContent = `${bestKm} km`;
  }

  function bindUi() {
    if (STATE.uiBound) return;
    STATE.uiBound = true;
    var close = document.getElementById('wcc-close');
    if (close) close.addEventListener('click', clearSelection);
    var open = document.getElementById('wcc-open');
    if (open) {
      open.addEventListener('click', function () {
        var feature = STATE.selectedId ? featureById(STATE.selectedId) : null;
        if (!feature) return;
        var region = eventRegionFor(feature);
        if (window.AtlasWorld && typeof window.AtlasWorld.setRegion === 'function') {
          window.AtlasWorld.setRegion(region, localizedName(feature));
          return;
        }
        var tab = document.querySelector('.pane-mode-tab[data-mode="world"]');
        if (tab) tab.click();
      });
    }
    var retry = document.querySelector('#world-map-status .wms-retry');
    if (retry) {
      retry.addEventListener('click', function () {
        window.AtlasWorldMap.refresh();
      });
    }
    var resetBtn = document.getElementById('world-reset-camera');
    if (resetBtn) resetBtn.addEventListener('click', reset);
  }

  function renderStatus(kind, text) {
    var status = document.getElementById('world-map-status');
    if (!status) return;
    var textEl = status.querySelector('.wms-text');
    var retry = status.querySelector('.wms-retry');
    if (textEl) textEl.textContent = text || '';
    status.dataset.kind = kind || '';
    status.classList.toggle('is-hidden', !kind);
    if (retry) retry.hidden = kind !== 'error';
  }

  function load() {
    if (STATE.loaded) return Promise.resolve(true);
    if (STATE.loadPromise) return STATE.loadPromise;
    STATE.loading = true;
    STATE.error = null;
    renderStatus('loading', ui('正在载入世界国界…', 'Loading world boundaries…'));

    STATE.loadPromise = Promise.all([
      fetchJson(assetUrl(SRC_COUNTRIES)),
      fetchJson(assetUrl(SRC_EVENTS)).catch(function () {
        return null;
      }),
      fetchJson(assetUrl(SRC_CHINA_EVENTS)).catch(function () {
        return null;
      }),
    ])
      .then(function (res) {
        var geo = res[0] || {};
        var evDoc = res[1] || {};
        var cnDoc = res[2] || {};
        STATE.features = Array.isArray(geo.features) ? geo.features : [];
        STATE.events = evDoc && Array.isArray(evDoc.e) ? evDoc.e : [];
        STATE.chinaEvents = cnDoc && Array.isArray(cnDoc.e) ? cnDoc.e : [];
        STATE.loaded = true;
        STATE.loading = false;
        STATE.loadPromise = null;
        if (STATE.svg) {
          renderGraticule();
          renderOceanLabels();
          renderCountries();
          renderMarkers();
          renderLabels();
          updateSelectedRing();
        }
        if (!STATE.features.length) {
          renderStatus('empty', ui('暂无可用的国家边界数据。', 'No country boundaries available.'));
        } else {
          renderStatus('', '');
        }
        return true;
      })
      .catch(function (err) {
        STATE.loading = false;
        STATE.loadPromise = null;
        STATE.error = err;
        if (typeof console !== 'undefined' && console.warn) console.warn('[AtlasWorldMap] 国界载入失败', err);
        renderStatus('error', ui('世界国界载入失败，请检查本地服务器或网络后重试。', 'Failed to load world boundaries. Check the local server and retry.'));
        return false;
      });

    return STATE.loadPromise;
  }

  function show() {
    var svg = ensureSvg();
    if (!svg) return false;
    hookApp();
    bindUi();
    refreshChromeLocale();
    STATE.active = true;
    var shell = shellEl();
    if (shell) shell.classList.add('is-world-mode');
    svg.hidden = false;
    svg.style.display = '';
    var a = app();
    if (typeof a.year === 'number') STATE.year = a.year;
    if (!STATE.cam) STATE.cam = fitCamera();
    applyCamera();
    renderMarkers();
    requestAnimationFrame(function () {
      if (!STATE.active) return;
      if (!STATE.userMoved) STATE.cam = fitCamera();
      applyCamera();
    });
    load().then(function (ok) {
      if (!ok || !STATE.active) return;
      var wanted = '';
      try {
        wanted = new URLSearchParams(location.search).get('country') || '';
      } catch (_) {}
      if (wanted) selectCountry(wanted);
      else if (STATE.selectedId) {
        var feature = featureById(STATE.selectedId);
        if (feature) renderCard(feature);
      }
    });
    return true;
  }

  function hide() {
    STATE.active = false;
    var shell = shellEl();
    if (shell) shell.classList.remove('is-world-mode');
    if (STATE.svg) STATE.svg.hidden = true;
    if (STATE.svg) STATE.svg.style.display = 'none';
    var card = document.getElementById('world-country-card');
    if (card) card.classList.add('is-hidden');
    setHover(null);
    hideTooltip();
  }

  function reset() {
    STATE.cam = fitCamera();
    STATE.userMoved = false;
    applyCamera();
  }

  function refreshLabels() {
    if (STATE.loaded) {
      renderOceanLabels();
      renderMarkers();
      renderLabels();
      if (STATE.selectedId) {
        var f = featureById(STATE.selectedId);
        if (f) renderCard(f);
      }
    }
    layoutLabels();
  }

  function setYear(year) {
    STATE.year = year;
    renderMarkers();
    if (STATE.active && STATE.selectedId) {
      var f = featureById(STATE.selectedId);
      if (f) renderCard(f);
    }
  }

  function refreshChromeLocale() {
    var group = document.getElementById('map-scope-switch');
    if (group) {
      var cn = group.querySelector('[data-scope="cn"]');
      var world = group.querySelector('[data-scope="world"]');
      if (cn) {
        cn.textContent = ui('中国', 'China');
        cn.title = ui('中国历史舆图', 'Chinese historical atlas');
      }
      if (world) {
        world.textContent = ui('全球', 'Global');
        world.title = ui('全球现代国家参照', 'Global modern-country reference');
      }
    }
    var title = document.getElementById('wml-title');
    if (title) title.textContent = ui('全球 · 现代国家参照', 'Global · Modern country reference');
    var reset = document.getElementById('wml-reset-label');
    if (reset) reset.textContent = ui('复位', 'Reset');
    var resetBtn = document.getElementById('world-reset-camera');
    if (resetBtn) resetBtn.title = ui('复位全球视图', 'Reset global view');
    var row = document.getElementById('wml-row-text');
    if (row) row.textContent = ui('点击国家 / 地区，查看该地区同期事件', 'Click a country or region to see events from that region');
    var eventRow = document.getElementById('wml-event-text');
    if (eventRow) eventRow.textContent = ui('朱砂点：中国同期事件', 'Vermilion dot: China event');
    var note = document.getElementById('wml-note');
    if (note) note.textContent = ui('Natural Earth 110m · 边界仅作位置参照', 'Natural Earth 110m · Boundaries for reference only');
    var kicker = document.getElementById('wcc-kicker');
    if (kicker) kicker.textContent = ui('全球 · 国家 / 地区', 'Global · Country / region');
    var close = document.getElementById('wcc-close');
    if (close) {
      close.title = ui('关闭', 'Close');
      close.setAttribute('aria-label', ui('关闭', 'Close'));
    }
    if (STATE.selectedId) {
      var feature = featureById(STATE.selectedId);
      if (feature) renderCard(feature);
    }
  }

  function hookApp() {
    var a = app();
    if (!a || a.__worldMapHooked) return;
    a.__worldMapHooked = true;
    if (typeof a.jumpToYear === 'function') {
      var origJump = a.jumpToYear;
      a.jumpToYear = function () {
        var result = origJump.apply(this, arguments);
        setYear(this.year);
        return result;
      };
    }
    if (typeof a.applyLocale === 'function') {
      var origLocale = a.applyLocale;
      a.applyLocale = function () {
        var result = origLocale.apply(this, arguments);
        refreshLabels();
        refreshChromeLocale();
        return result;
      };
    }
  }

  window.AtlasWorldMap = {
    show: show,
    hide: hide,
    reset: reset,
    refresh: function () {
      STATE.loaded = false;
      STATE.loading = false;
      STATE.error = null;
      STATE.features = [];
      STATE.events = [];
      STATE.chinaEvents = [];
      STATE.markerEvents = [];
      STATE.loadPromise = null;
      if (STATE.countries) STATE.countries.innerHTML = '';
      if (STATE.labels) STATE.labels.innerHTML = '';
      if (STATE.oceanLabels) STATE.oceanLabels.innerHTML = '';
      if (STATE.markers) STATE.markers.innerHTML = '';
      clearSelection();
      return load();
    },
    setYear: setYear,
    selectCountry: selectCountry,
    clearSelection: clearSelection,
    getSelected: function () {
      var feature = STATE.selectedId ? featureById(STATE.selectedId) : null;
      if (!feature) return null;
      return {
        id: feature.properties.id,
        zh: feature.properties.zh,
        en: feature.properties.en,
        region: eventRegionFor(feature),
        name: localizedName(feature),
      };
    },
    isActive: function () {
      return STATE.active;
    },
    updateScaleBar: updateScaleBar,
    getState: function () {
      return STATE;
    },
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('resize', function () {
      if (!STATE.active) return;
      if (!STATE.userMoved) STATE.cam = fitCamera();
      applyCamera();
    });
    if (typeof ResizeObserver !== 'undefined') {
      var stage = document.getElementById('svg-stage-wrap');
      if (stage) {
        new ResizeObserver(function () {
          if (!STATE.active) return;
          if (!STATE.userMoved) STATE.cam = fitCamera();
          applyCamera();
        }).observe(stage);
      }
    }
  }
})();
