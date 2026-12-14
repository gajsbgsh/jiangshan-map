/**
 * 同期世界（World Context）— 懒加载主模块
 *
 * 在编年侧栏顶部加「中国 / 世界」切页；世界页显示：
 *   1. 当前年份前后约 35 年的世界事件（不足 4 条时自动放宽窗口）；
 *   2. 最近一个 50 年时间片里按控制面积排序的主要政权（Cliopatria）；
 *   3. 四组中外同代人物志（默认显示前 2 组，可展开）。
 *
 * 数据：data/world/events.json、data/world/china-events.json、data/world/polities.json、data/world/figures.json
 * 由 js/atlas_world_boot.js 在页面空闲时载入模块；数据等第一次切到「世界」再取。
 */
(function () {
  'use strict';

  var SRC_EVENTS = 'data/world/events.json';
  var SRC_CHINA_EVENTS = 'data/world/china-events.json';
  var SRC_POLITIES = 'data/world/polities.json';
  var SRC_FIGURES = 'data/world/figures.json';
  var BASE_WINDOW = 35;
  var WINDOW_STEPS = [35, 70, 110, 160];
  var MIN_EVENTS = 4;
  var EVENT_LIMIT = 5;
  var CN_LIMIT = 5;
  var POLITY_LIMIT = 5;
  var FIGURE_LIMIT = 2;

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

  var STATE = {
    events: null,
    chinaEvents: null,
    polities: null,
    figures: null,
    loading: false,
    error: null,
    section: null,
    year: null,
    expanded: false,
    polityExpanded: false,
    figuresExpanded: false,
    tab: 'cn',
    regionFilter: null,
    regionName: '',
  };

  function app() {
    return typeof window !== 'undefined' ? window.atlasApp : null;
  }

  function yearLabel(y) {
    return y < 0 ? '前' + -y : String(y);
  }

  function lowerBoundEvents(year, list) {
    list = list || STATE.events;
    var lo = 0;
    var hi = list.length;
    while (lo < hi) {
      var mid = (lo + hi) >> 1;
      if (list[mid][0] < year) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  function pickWindow(year, events) {
    events = events || STATE.events || [];
    var span = BASE_WINDOW;
    var from = year - span;
    var to = year + span;
    var hits = [];
    for (var s = 0; s < WINDOW_STEPS.length; s += 1) {
      span = WINDOW_STEPS[s];
      from = Math.max(-403, year - span);
      to = Math.min(2026, year + span);
      hits = [];
      for (var i = lowerBoundEvents(from, events); i < events.length; i += 1) {
        var ev = events[i];
        if (ev[0] > to) break;
        hits.push(ev);
      }
      if (hits.length >= MIN_EVENTS) break;
    }
    return { from: from, to: to, span: span, events: hits };
  }

  function sliceFor(year) {
    var slices = STATE.polities;
    if (!slices || !slices.length) return null;
    if (year <= slices[0].y) return slices[0];
    var lo = 0;
    var hi = slices.length;
    while (lo < hi) {
      var mid = (lo + hi) >> 1;
      if (slices[mid].y <= year) lo = mid + 1;
      else hi = mid;
    }
    return slices[Math.max(0, lo - 1)];
  }

  function formatArea(area) {
    if (!(area > 0)) return '';
    var n = area >= 10 ? Math.round(area) : Math.round(area * 10) / 10;
    return n + ' 万 km²';
  }

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  function buildTabs(pane) {
    if (document.getElementById('pane-mode-tabs')) return;
    var tabs = el('div', 'pane-mode-tabs');
    tabs.id = 'pane-mode-tabs';
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', '侧栏内容');
    [
      ['cn', '中国'],
      ['world', '世界'],
    ].forEach(function (pair) {
      var b = el('button', 'pane-mode-tab', pair[1]);
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('data-mode', pair[0]);
      b.setAttribute('aria-selected', pair[0] === STATE.tab ? 'true' : 'false');
      if (pair[0] === STATE.tab) b.classList.add('is-active');
      tabs.appendChild(b);
    });
    tabs.addEventListener('click', function (e) {
      var btn = e.target && e.target.closest ? e.target.closest('.pane-mode-tab') : null;
      if (!btn) return;
      setTab(btn.getAttribute('data-mode'));
    });
    pane.insertBefore(tabs, pane.firstChild);
  }

  function syncTabButtons() {
    var tabs = document.getElementById('pane-mode-tabs');
    if (!tabs) return;
    Array.prototype.forEach.call(tabs.querySelectorAll('.pane-mode-tab'), function (b) {
      var on = b.getAttribute('data-mode') === STATE.tab;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
  }

  function setTab(mode) {
    if (mode !== 'world') mode = 'cn';
    STATE.tab = mode;
    var pane = document.getElementById('chronicle-pane');
    if (pane && pane.classList) pane.classList.toggle('is-world-mode', mode === 'world');
    syncTabButtons();
    var a = app();
    if (mode === 'cn') {
      STATE.regionFilter = null;
      STATE.regionName = '';
      if (a && a.dynasties && typeof a._renderChroniclePane === 'function') {
        var d = a.dynasties[a.dynastyIdx];
        if (d) a._renderChroniclePane(d);
      }
    } else {
      if (window.AtlasWorldMap && typeof window.AtlasWorldMap.getSelected === 'function') {
        var selected = window.AtlasWorldMap.getSelected();
        if (selected && selected.region) {
          STATE.regionFilter = selected.region;
          STATE.regionName = selected.name || '';
        }
      }
      loadData();
      render(a && typeof a.year === 'number' ? a.year : STATE.year);
      if (pane) pane.scrollTop = 0;
    }
  }

  function buildSection() {
    if (STATE.section && document.body.contains(STATE.section)) return STATE.section;
    var pane = document.getElementById('chronicle-pane');
    if (!pane) return null;

    buildTabs(pane);

    var section = el('section', 'world-section');
    section.id = 'world-section';
    section.setAttribute('aria-labelledby', 'world-heading');

    var head = el('div', 'world-head');
    var h3 = el('h3', null, '同一时期的世界');
    h3.id = 'world-heading';
    var span = el('span', 'world-span');
    span.id = 'world-span';
    head.appendChild(h3);
    head.appendChild(span);

    var list = el('ul', 'world-events');
    list.id = 'world-events';

    var filter = el('div', 'world-filter is-hidden');
    filter.id = 'world-filter';
    var filterLabel = el('span', 'world-filter-label');
    filterLabel.id = 'world-filter-label';
    var filterClear = el('button', 'world-filter-clear', '清除筛选');
    filterClear.id = 'world-filter-clear';
    filterClear.type = 'button';
    filter.appendChild(filterLabel);
    filter.appendChild(filterClear);

    var more = el('button', 'world-more', '');
    more.id = 'world-more';
    more.type = 'button';
    more.hidden = true;

    var polityBlock = el('div', 'world-polity-block');
    var pHead = el('div', 'world-polity-head');
    pHead.appendChild(el('h4', null, '同期主要政权'));
    var pNote = el('span', null, '按控制面积');
    pNote.id = 'world-polity-note';
    pHead.appendChild(pNote);
    var pList = el('ul', 'world-polities');
    pList.id = 'world-polities';
    var pMore = el('button', 'world-more', '');
    pMore.id = 'world-polity-more';
    pMore.type = 'button';
    pMore.hidden = true;
    polityBlock.appendChild(pHead);
    polityBlock.appendChild(pList);
    polityBlock.appendChild(pMore);

    // 同期中国：世界侧栏讲「同一时期的世界」，但读的人是中国史的使用者——
    // 看见前 500 年的希腊，多半想顺手知道此时中国在做什么。
    // 放在世界事件之后、政权与人物志之前：先世界、再对照、后补充信息。
    var cnBlock = el('div', 'world-cn-block');
    var cnHead = el('div', 'world-cn-head');
    cnHead.appendChild(el('h4', null, '同期中国'));
    var cnNote = el('span', null, '');
    cnNote.id = 'world-cn-note';
    cnHead.appendChild(cnNote);
    var cnList = el('ul', 'world-events');
    cnList.id = 'world-cn-events';
    cnBlock.appendChild(cnHead);
    cnBlock.appendChild(cnList);

    var figureBlock = el('div', 'world-figure-block');
    var fHead = el('div', 'world-figure-head');
    fHead.appendChild(el('h4', null, '人物志 · 四组同代人'));
    var fNote = el('span', null, '4 组 · 按年代就近');
    fNote.id = 'world-figure-note';
    fHead.appendChild(fNote);
    var fList = el('div', 'world-figures');
    fList.id = 'world-figures';
    var fMore = el('button', 'world-more', '');
    fMore.id = 'world-figure-more';
    fMore.type = 'button';
    fMore.hidden = true;
    figureBlock.appendChild(fHead);
    figureBlock.appendChild(fList);
    figureBlock.appendChild(fMore);

    var foot = el(
      'p',
      'world-foot',
      '同期世界事件为背景参照，与中国史事不构成对应关系。事件据 Wikipedia / Wikidata 核订；政权面积据 Cliopatria（CC BY 4.0）。'
    );

    section.appendChild(head);
    section.appendChild(filter);
    section.appendChild(list);
    section.appendChild(more);
    section.appendChild(cnBlock);
    section.appendChild(figureBlock);
    section.appendChild(polityBlock);
    section.appendChild(foot);

    var milestones = pane.querySelector('.milestone-section');
    if (milestones) pane.insertBefore(section, milestones);
    else pane.appendChild(section);

    section.addEventListener('click', function (e) {
      var t = e.target;
      if (!t) return;
      var cnRow = t.closest ? t.closest('[data-cn-year]') : null;
      if (cnRow) {
        openChinaEvent(cnRow.getAttribute('data-cn-year'));
        return;
      }
      if (!t.id) return;
      if (t.id === 'world-more') {
        STATE.expanded = !STATE.expanded;
        render(STATE.year);
      } else if (t.id === 'world-polity-more') {
        STATE.polityExpanded = !STATE.polityExpanded;
        render(STATE.year);
      } else if (t.id === 'world-figure-more') {
        STATE.figuresExpanded = !STATE.figuresExpanded;
        render(STATE.year);
      } else if (t.id === 'world-filter-clear') {
        clearRegion();
      }
    });

    STATE.section = section;
    return section;
  }

  function renderEmpty(message) {
    var list = document.getElementById('world-events');
    if (!list) return;
    list.innerHTML = '';
    var li = el('li', 'world-empty', message);
    li.style.gridTemplateColumns = '1fr';
    list.appendChild(li);
    var pList = document.getElementById('world-polities');
    if (pList) pList.innerHTML = '';
    var more = document.getElementById('world-more');
    if (more) more.hidden = true;
    var pMore = document.getElementById('world-polity-more');
    if (pMore) pMore.hidden = true;
    var cnBlock = document.querySelector('#world-section .world-cn-block');
    if (cnBlock) cnBlock.hidden = true;
    var figureBlock = document.querySelector('#world-section .world-figure-block');
    if (figureBlock) figureBlock.hidden = true;
    var fMore = document.getElementById('world-figure-more');
    if (fMore) fMore.hidden = true;
  }

  function nearestEvents(list, year, limit) {
    if (list.length <= limit) return list.slice();
    return list
      .slice()
      .sort(function (a, b) {
        var da = Math.abs(a[0] - year);
        var db = Math.abs(b[0] - year);
        return da - db || a[0] - b[0];
      })
      .slice(0, limit)
      .sort(function (a, b) {
        return a[0] - b[0];
      });
  }

  function figureDistance(item, year) {
    if (year < item.range[0]) return item.range[0] - year;
    if (year > item.range[1]) return year - item.range[1];
    return 0;
  }

  function setRegion(code, name) {
    STATE.regionFilter = code || null;
    STATE.regionName = name || '';
    setTab('world');
    render(STATE.year);
    var section = document.getElementById('world-section');
    var pane = document.getElementById('chronicle-pane');
    if (section && pane) pane.scrollTop = Math.max(0, section.offsetTop - 8);
  }

  function clearRegion() {
    if (!STATE.regionFilter) return;
    STATE.regionFilter = null;
    STATE.regionName = '';
    render(STATE.year);
  }

  /* 同期中国：从 china-events.json（542 条，主图 milestones 派生）取当前年附近
   * 最近 5 件。窗口比世界事件宽一倍——中国事件密，±35 年内常常挤满，
   * 但也不能让「前 500 年」这种空档时刻只剩一条。
   *
   * 侧栏已经按区域筛选时不显示：那时主列表本身就是中国事件，再列一遍是重复。 */
  function renderChina(year, section) {
    var block = section && section.querySelector('.world-cn-block');
    if (!block) return;
    var list = document.getElementById('world-cn-events');
    var note = document.getElementById('world-cn-note');
    var events = STATE.chinaEvents || [];
    var dup = Boolean(STATE.regionFilter);
    block.hidden = dup || !events.length;
    if (!list || dup || !events.length) {
      if (list) list.innerHTML = '';
      if (note) note.textContent = '';
      return;
    }

    var reach = BASE_WINDOW * 2;
    var near = events
      .filter(function (ev) {
        return Number.isFinite(ev[0]) && Math.abs(ev[0] - year) <= reach;
      })
      .sort(function (a, b) {
        return Math.abs(a[0] - year) - Math.abs(b[0] - year) || a[0] - b[0];
      })
      .slice(0, CN_LIMIT)
      .sort(function (a, b) {
        return a[0] - b[0];
      });

    if (!near.length) {
      block.hidden = true;
      if (list) list.innerHTML = '';
      if (note) note.textContent = '';
      return;
    }

    var a = app();
    var english = a && a.locale === 'en';
    var zhFn = a && typeof a._zh === 'function' ? a._zh.bind(a) : function (x) { return x; };
    list.innerHTML = '';
    for (var i = 0; i < near.length; i += 1) {
      var ev = near[i];
      var li = el('li');
      li.setAttribute('data-cn-year', String(ev[0]));
      li.title = english
        ? 'Back to the China map at ' + yearLabel(ev[0])
        : '回到中国主图，查看' + yearLabel(ev[0]) + '年';
      li.appendChild(el('span', 'wev-yr', yearLabel(ev[0])));
      var body = el('span', 'wev-body');
      body.appendChild(el('span', 'wev-title', zhFn(ev[1])));
      if (ev[3]) body.appendChild(el('span', 'wev-meta', zhFn(ev[3])));
      li.appendChild(body);
      list.appendChild(li);
    }
    if (note) {
      note.textContent = english
        ? '±' + reach + 'y · ' + near.length + ' events · click to return'
        : '前后 ' + reach + ' 年 · ' + near.length + ' 件 · 点条目回主图';
    }
  }

  /* 点「同期中国」的一条：切回中国主图 → 跳那年 → 展开事件气泡。
   * 范围切换没有公开 API，直接触发顶部那颗按钮，与用户手动点等价。 */
  function openChinaEvent(year) {
    var a = app();
    if (!a) return;
    var cnBtn = document.querySelector('#map-scope-switch [data-scope="cn"]');
    if (cnBtn) cnBtn.click();
    if (typeof a.jumpToYear === 'function') a.jumpToYear(Number(year));
    var dd = (a.dynasties || []).filter(function (d) {
      return Number(year) >= d.fromYear && Number(year) <= d.toYear;
    })[0];
    var m =
      dd &&
      (dd.milestones || []).filter(function (mm) {
        return Number(mm.year) === Number(year);
      })[0];
    if (m && typeof a.openMilestoneBalloon === 'function') {
      setTimeout(function () {
        a.openMilestoneBalloon(dd, m, {});
      }, 320);
    }
  }

  function renderFigures(year, section) {
    var block = section.querySelector('.world-figure-block');
    if (!block) return;
    var figures = STATE.figures;
    var hasFigures = Array.isArray(figures) && figures.length > 0;
    block.hidden = Boolean(STATE.regionFilter) || !hasFigures;
    var fMore = document.getElementById('world-figure-more');
    if (!hasFigures || STATE.regionFilter) {
      if (fMore) fMore.hidden = true;
      return;
    }
    var fNote = document.getElementById('world-figure-note');
    if (fNote) {
      fNote.textContent = figures.length + ' 组 · 按年代就近';
      fNote.title = '按与当前年份的距离排序';
    }
    var list = document.getElementById('world-figures');
    if (!list) return;
    list.innerHTML = '';
    var ordered = figures.slice().sort(function (a, b) {
      return figureDistance(a, year) - figureDistance(b, year);
    });
    var shown = STATE.figuresExpanded ? ordered : ordered.slice(0, FIGURE_LIMIT);
    for (var i = 0; i < shown.length; i += 1) {
      var item = shown[i];
      var card = el('article', 'world-figure');
      card.setAttribute('data-figure', item.id);
      var near =
        typeof year === 'number' &&
        year >= item.range[0] - 60 &&
        year <= item.range[1] + 60;
      card.classList.toggle('is-current', near);

      var head = el('div', 'wf-head');
      head.appendChild(el('span', 'wf-era', item.era));
      var name = el('span', 'wf-name', item.name);
      name.id = 'wf-title-' + item.id;
      card.setAttribute('aria-labelledby', name.id);
      head.appendChild(name);
      head.appendChild(el('span', 'wf-dates', item.dates));
      card.appendChild(head);
      card.appendChild(el('p', 'wf-meta', item.role + ' · ' + item.place));
      card.appendChild(el('p', 'wf-bio', item.bio));

      var link = el('p', 'wf-link');
      link.appendChild(el('span', 'wf-link-label', '同代中国：'));
      link.appendChild(el('span', 'wf-link-body', item.cn + '，' + item.link));
      card.appendChild(link);

      var quote = el('blockquote', 'wf-quote');
      quote.appendChild(document.createTextNode('“' + item.quote + '”'));
      var cite = el('cite', 'wf-source');
      var sourceText = '——' + item.source;
      if (item.sourceUrl) {
        var a = document.createElement('a');
        a.href = item.sourceUrl;
        a.target = '_blank';
        a.rel = 'noopener';
        a.textContent = sourceText;
        cite.appendChild(a);
      } else {
        cite.textContent = sourceText;
      }
      quote.appendChild(cite);
      if (item.original) quote.title = '原文：' + item.original;
      card.appendChild(quote);
      list.appendChild(card);
    }
    if (fMore) {
      fMore.hidden = figures.length <= FIGURE_LIMIT;
      fMore.textContent = STATE.figuresExpanded
        ? '收起人物志'
        : '展开其余 ' + (figures.length - FIGURE_LIMIT) + ' 组';
      fMore.setAttribute('aria-expanded', STATE.figuresExpanded ? 'true' : 'false');
    }
  }

  function render(year) {
    var section = buildSection();
    if (!section) return;
    var a = app();
    var english = a && a.locale === 'en';
    var worldMode = STATE.tab === 'world';
    var pane = document.getElementById('chronicle-pane');
    var tabsEl = document.getElementById('pane-mode-tabs');
    if (english) {
      section.hidden = true;
      if (tabsEl) tabsEl.hidden = true;
      if (STATE.tab === 'world') {
        STATE.tab = 'cn';
        if (pane && pane.classList) pane.classList.remove('is-world-mode');
        syncTabButtons();
      }
      return;
    }
    if (tabsEl) tabsEl.hidden = false;
    section.hidden = !worldMode;
    if (!worldMode) return;
    if (typeof year === 'number') STATE.year = year;
    if (STATE.year == null) return;

    if (STATE.error) {
      renderEmpty('同期世界资料暂未载入，请通过本地服务器访问后重试。');
      return;
    }
    if (!STATE.events || !STATE.polities) {
      renderEmpty('同期世界资料载入中…');
      return;
    }

    var y = STATE.year;
    var source = STATE.regionFilter === 'cn' ? STATE.chinaEvents || [] : STATE.events;
    var win = pickWindow(y, source);
    if (STATE.regionFilter) {
      win.events = win.events.filter(function (ev) {
        return ev[2] === STATE.regionFilter;
      });
    }
    var filterEl = document.getElementById('world-filter');
    var filterLabel = document.getElementById('world-filter-label');
    if (filterEl) filterEl.classList.toggle('is-hidden', !STATE.regionFilter);
    if (filterLabel && STATE.regionFilter) {
      var codeName = REGION_NAMES[STATE.regionFilter] || STATE.regionFilter;
      filterLabel.textContent =
        STATE.regionName && STATE.regionName !== codeName
          ? STATE.regionName + ' · ' + codeName
          : codeName;
    }
    var polityBlockEl = section.querySelector('.world-polity-block');
    if (polityBlockEl) polityBlockEl.hidden = Boolean(STATE.regionFilter);
    var spanEl = document.getElementById('world-span');
    if (spanEl) {
      spanEl.textContent =
        (win.from === -403 ? '前403' : yearLabel(win.from)) +
        ' — ' +
        yearLabel(win.to) +
        ' · ' +
        win.events.length +
        ' 条';
    }

    var list = document.getElementById('world-events');
    if (list) {
      list.innerHTML = '';
      var shown = STATE.expanded ? win.events : nearestEvents(win.events, y, EVENT_LIMIT);
      var zh = a && typeof a._zh === 'function' ? a._zh.bind(a) : function (x) { return x; };
      for (var i = 0; i < shown.length; i += 1) {
        var ev = shown[i];
        var li = el('li');
        li.appendChild(el('span', 'wev-yr', yearLabel(ev[0])));
        var body = el('span', 'wev-body');
        body.appendChild(el('span', 'wev-title', zh(ev[1])));
        body.appendChild(
          el('span', 'wev-meta', (REGION_NAMES[ev[2]] || ev[2]) + ' · ' + zh(ev[3]))
        );
        li.appendChild(body);
        list.appendChild(li);
      }
      if (!shown.length) {
        var empty = el(
          'li',
          'world-empty',
          STATE.regionFilter ? '该地区此年份前后暂未收录世界事件。' : '此年份前后暂未收录世界事件。'
        );
        empty.style.gridTemplateColumns = '1fr';
        list.appendChild(empty);
      }
      var more = document.getElementById('world-more');
      if (more) {
        more.hidden = win.events.length <= EVENT_LIMIT;
        more.textContent = STATE.expanded ? '收起' : '展开全部 ' + win.events.length + ' 条';
      }
    }

    renderChina(y, section);

    var slice = sliceFor(y);
    var pList = document.getElementById('world-polities');
    var pNote = document.getElementById('world-polity-note');
    var pMore = document.getElementById('world-polity-more');
    if (pList && slice) {
      pList.innerHTML = '';
      var polities = slice.p || [];
      var pShown = STATE.polityExpanded ? polities : polities.slice(0, POLITY_LIMIT);
      var zh2 = a && typeof a._zh === 'function' ? a._zh.bind(a) : function (x) { return x; };
      for (var j = 0; j < pShown.length; j += 1) {
        var p = pShown[j];
        var row = el('li');
        var name = el('span', 'wpol-name', zh2(p[0]));
        name.title = p[1] || p[0];
        row.appendChild(name);
        row.appendChild(el('span', 'wpol-area', formatArea(p[2])));
        pList.appendChild(row);
      }
      if (pNote) pNote.textContent = yearLabel(slice.y) + '年 · 按控制面积';
      if (pMore) {
        pMore.hidden = polities.length <= POLITY_LIMIT;
        pMore.textContent = STATE.polityExpanded
          ? '收起'
          : '展开全部 ' + polities.length + ' 个政权';
      }
    }
    renderFigures(y, section);
  }

  function loadData() {
    if (STATE.loading || STATE.events) return Promise.resolve();
    STATE.loading = true;
    STATE.error = null;
    var base = document.baseURI || location.href;
    var evUrl = new URL(SRC_EVENTS, base).href;
    var cnUrl = new URL(SRC_CHINA_EVENTS, base).href;
    var polUrl = new URL(SRC_POLITIES, base).href;
    var figUrl = new URL(SRC_FIGURES, base).href;
    var getJson = function (url) {
      return fetch(url, { credentials: 'same-origin' }).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + url);
        return r.json();
      });
    };
    return Promise.all([
      getJson(evUrl),
      getJson(cnUrl).catch(function () {
        return null;
      }),
      getJson(polUrl),
      getJson(figUrl).catch(function () {
        return null;
      }),
    ])
      .then(function (res) {
        var evDoc = res[0] || {};
        var cnDoc = res[1] || {};
        var polDoc = res[2] || {};
        var figDoc = res[3] || {};
        STATE.events = Array.isArray(evDoc.e) ? evDoc.e : [];
        STATE.chinaEvents = Array.isArray(cnDoc.e) ? cnDoc.e : [];
        STATE.polities = Array.isArray(polDoc.slices) ? polDoc.slices : [];
        STATE.figures = Array.isArray(figDoc.f) ? figDoc.f : [];
        STATE.loading = false;
        var a = app();
        render(a && typeof a.year === 'number' ? a.year : STATE.year);
      })
      .catch(function (err) {
        STATE.loading = false;
        STATE.error = err;
        if (typeof console !== 'undefined' && console.warn) {
          console.warn('[AtlasWorld] 同期世界数据载入失败', err);
        }
        render(STATE.year != null ? STATE.year : app() && app().year);
      });
  }

  function hook() {
    var a = app();
    if (!a || a.__worldHooked) return Boolean(a);
    if (typeof a._renderChroniclePane !== 'function') return false;
    a.__worldHooked = true;
    var orig = a._renderChroniclePane;
    a._renderChroniclePane = function () {
      var result = orig.apply(this, arguments);
      try {
        STATE.expanded = false;
        STATE.polityExpanded = false;
        STATE.figuresExpanded = false;
        render(this.year);
      } catch (err) {
        if (typeof console !== 'undefined' && console.warn) {
          console.warn('[AtlasWorld] render failed', err);
        }
      }
      return result;
    };
    if (typeof a._highlightCurrentMilestone === 'function') {
      var origHighlight = a._highlightCurrentMilestone;
      a._highlightCurrentMilestone = function () {
        if (STATE.tab === 'world') return;
        return origHighlight.apply(this, arguments);
      };
    }
    return true;
  }

  var tries = 0;

  document.addEventListener('atlas:world-country', function (e) {
    var detail = e && e.detail ? e.detail : null;
    if (!detail || !detail.region) return;
    setRegion(detail.region, detail.name || detail.zh || '');
  });
  document.addEventListener('atlas:world-country-clear', function () {
    clearRegion();
  });

  function init() {
    if (!hook()) {
      tries += 1;
      if (tries < 12) window.setTimeout(init, 800);
      return;
    }
    var a = app();
    if (a && typeof a.year === 'number') render(a.year);
    try {
      var shell = document.getElementById('atlas-shell');
      var worldMapOpen = shell && shell.classList && shell.classList.contains('is-world-mode');
      if (worldMapOpen || new URLSearchParams(location.search).get('view') === 'world') setTab('world');
      if (window.AtlasWorldMap && typeof window.AtlasWorldMap.getSelected === 'function') {
        var selected = window.AtlasWorldMap.getSelected();
        if (selected && selected.region) setRegion(selected.region, selected.name || '');
      }
    } catch (_) {}
  }

  window.AtlasWorld = {
    load: loadData,
    render: render,
    setTab: setTab,
    setRegion: setRegion,
    clearRegion: clearRegion,
    refresh: function () {
      STATE.events = null;
      STATE.chinaEvents = null;
      STATE.polities = null;
      STATE.figures = null;
      STATE.error = null;
      STATE.loading = false;
      return loadData();
    },
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
