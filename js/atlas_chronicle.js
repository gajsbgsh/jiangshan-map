/**
 * Chronicle Sheet (编年总览：先读梗概，再入年表)
 *
 * The atlas already renders a full annals pane for whatever dynasty the current year falls in
 * (#chronicle-pane, fed by DYNASTY_DATA). What it lacked was a way to *choose* a dynasty without
 * first knowing which year to scrub to. This module adds that one missing layer:
 *
 *   编年总览（18 朝，每朝一段梗概 + 三条代表事件）
 *     └ 点朝代  → 跳到该朝 focusYear → 已有的 #chronicle-pane 显示完整年表
 *     └ 点事件  → 跳到该年 → 年表定位到那一年
 *
 * Design notes, borrowed deliberately from CMRH-KG (知识图谱历史系统):
 *   - 摘要与详情分层：列表只给"一眼能判断"的字段（起止、梗概、都城、三条事件），
 *     完整年表留在详情层，不把 542 条大事一次性倾倒在总览上。
 *   - 详情不另开页面：CMRH-KG 用抽屉，这里用已有的侧栏。侧栏常驻、不遮挡地图，
 *     信息密度比抽屉更高，也省掉一套重复的年表渲染。
 *   - 检索降级为过滤：CMRH-KG 是"先填表单再查"，本站地图已有时间轴，
 *     总览可以直接铺开让人扫读，输入框只用来缩小范围，不是必经入口。
 *
 * 数据：全部复用已加载的 DYNASTY_DATA（map_data.js），不新增任何数据文件，
 * 因此打开总览没有额外网络请求；人物姓名与诗库不在此层展开，避免为此拉 2.6MB 索引。
 *
 * Everything here is a mixin: drop this file and the atlas behaves exactly as before.
 */
(function () {
  'use strict';

  const esc = (s) =>
    String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  /* 公元前用「前」，1 年之后直接写数字；与时间轴气泡的写法一致 */
  function fmtYear(y) {
    const n = Number(y);
    if (!Number.isFinite(n)) return '';
    return n < 0 ? '前' + Math.abs(n) : String(n);
  }

  const AtlasChronicleMixin = {
    /* ------------------------------------------------------------ 文案 */

    _csLabels() {
      if (this.locale === 'en') {
        return {
          kicker: 'Chronicle',
          title: 'Eighteen Dynasties at a Glance',
          sub:
            'Read the digest of an age, then open its annals. Dates, capitals and phases come from the atlas dataset — pick a dynasty to land on its year.',
          close: 'Back to map',
          filter: 'Filter by dynasty, event or place…',
          foot: 'Annals and capitals come from the atlas dataset. Boundaries are indicative, not surveyed.',
          open: 'Open annals',
          events: 'events',
          phases: 'phases',
          seat: 'capital',
          empty: 'Nothing matched that filter.',
          stats: (eras, events) => eras + ' dynasties · ' + events + ' events',
          hit: (eras, events) => eras + ' dynasties · ' + events + ' events matched',
        };
      }
      const t = (s) => this._zh(s);
      return {
        kicker: t('编年总览'),
        title: t('十八朝 · 大事总览'),
        sub: t('先读一代之梗概，再入其年表。起止、都城与分期皆出本站疆域数据，点任一朝代即落到那一年。'),
        close: t('返回舆图'),
        filter: t('筛选朝代、事件或地名，如「安史」「长平」「长安」'),
        foot: t('大事年表与都城取自本站疆史数据；疆域为示意性近似，非测绘边界。'),
        open: t('详览年表'),
        events: t('大事'),
        phases: t('分期'),
        seat: t('都城'),
        empty: t('没有匹配的朝代或事件。'),
        stats: (eras, events) => t(eras + ' 朝 · ' + events + ' 件大事'),
        hit: (eras, events) => t('命中 ' + eras + ' 朝 · ' + events + ' 件大事'),
      };
    },

    /* ------------------------------------------------------------ 模型 */

    /* 分期名称在增补层（js/history_extra.js，44KB），编年经常是第一次用它的地方，
     * 所以这里自己取一次：拿不到就只显示年份区间，不阻塞面板打开。 */
    _csExtra() {
      if (window.ATLAS_HISTORY_EXTRA) return Promise.resolve(window.ATLAS_HISTORY_EXTRA);
      if (!this.__csExtraPromise) {
        const url =
          typeof this._lazyAssetUrl === 'function'
            ? this._lazyAssetUrl('js/history_extra.js', 'vHistoryExtra')
            : 'js/history_extra.js';
        this.__csExtraPromise = this._loadScriptOnce(url)
          .then(function () {
            return window.ATLAS_HISTORY_EXTRA || null;
          })
          .catch(function () {
            return null;
          });
      }
      return this.__csExtraPromise;
    },

    _csPhaseHtml(era) {
      const X = window.ATLAS_HISTORY_EXTRA;
      const dyn = (this.dynasties || [])[era.idx];
      const phs = (dyn && dyn.phases) || [];
      if (!X || !X.phases || !phs.length) return '';
      const items = [];
      let prev = dyn.fromYear;
      for (let i = 0; i < phs.length; i += 1) {
        const meta = X.phases[dyn.key + ':' + i];
        const until = phs[i].until;
        if (meta && meta.l) {
          items.push(
            '<li title="' +
              esc(this._zh(meta.n || meta.l)) +
              '"><b>' +
              esc(this._zh(meta.l)) +
              '</b><span>' +
              fmtYear(prev) +
              '–' +
              fmtYear(until) +
              '</span></li>'
          );
        }
        prev = until;
      }
      if (!items.length) return '';
      return (
        '<div class="cs-phases"><span class="cs-phases-k">' +
        esc(this.locale === 'en' ? 'Phases' : this._zh('分期')) +
        '</span><ol class="cs-phase-list">' +
        items.join('') +
        '</ol></div>'
      );
    },

    _chronicleModel() {
      if (this._csModel) return this._csModel;
      const list = Array.isArray(this.dynasties) ? this.dynasties : [];
      this._csModel = list.map((d, idx) => {
        const ms = Array.isArray(d.milestones) ? d.milestones.slice() : [];
        ms.sort((a, b) => Number(a.year) - Number(b.year));
        return {
          idx,
          key: d.key,
          title: d.title || d.badge || d.key,
          badge: d.badge || '',
          fromYear: d.fromYear,
          toYear: d.toYear,
          focusYear: d.focusYear,
          summary: d.summary || '',
          seat: d.seat || '',
          tint: d.tint || 'var(--vermilion)',
          ms,
          phaseCount: Array.isArray(d.phases) ? d.phases.length : 0,
          picks: this._csHighlights(ms, 3),
        };
      });
      return this._csModel;
    },

    /* 代表事件：把该朝大事按时间三等分，每段优先取"有人物"的那条，
     * 这样早/中/晚各一条，比直接取前三条更能说明一代的走向。 */
    _csHighlights(ms, n) {
      const out = [];
      const total = ms.length;
      if (!total) return out;
      const take = Math.min(n, total);
      for (let i = 0; i < take; i++) {
        const from = Math.floor((total * i) / take);
        const to = Math.max(from + 1, Math.floor((total * (i + 1)) / take));
        let pick = null;
        for (let j = from; j < to; j++) {
          const m = ms[j];
          if (m && Array.isArray(m.persons) && m.persons.length) {
            pick = m;
            break;
          }
        }
        if (!pick) pick = ms[from];
        if (pick && out.indexOf(pick) < 0) out.push(pick);
      }
      return out;
    },

    /* ------------------------------------------------------------ 渲染 */

    _renderChronicle(query) {
      const wrap = this._id('cs-list');
      if (!wrap) return;
      // 「制度四线」是同一张面板的第二页：年表按朝代横切，制度按脉络纵切，
      // 两者都是「先纵览再入图」，所以共用外壳而不另开一个面板。
      if (this._csTab === 'inst') return this._csRenderInstitutions();
      const L = this._csLabels();
      const model = this._chronicleModel();
      /* 制度页会改写抬头，切回时要还原 */
      const titleEl = this._id('cs-title');
      if (titleEl) titleEl.textContent = L.title;
      const subEl = this._id('cs-sub');
      if (subEl) subEl.textContent = L.sub;
      const q = String(query == null ? '' : query).trim();
      this.__csQuery = q;

      let hitEras = 0;
      let hitEvents = 0;
      let totalEvents = 0;
      const cards = [];

      for (const era of model) {
        totalEvents += era.ms.length;

        const inMeta = q
          ? (era.title + ' ' + era.badge + ' ' + era.seat).indexOf(q) >= 0
          : false;
        const msHits = q
          ? era.ms.filter(
              (m) =>
                String(m.headline || '').indexOf(q) >= 0 || String(m.site || '').indexOf(q) >= 0
            )
          : [];
        if (q && !inMeta && !msHits.length) continue;

        hitEras += 1;
        hitEvents += msHits.length;

        // 命中朝代名时照常给三条代表事件；只命中正文时，给命中的那几条
        const shown = q && !inMeta ? msHits.slice(0, 4) : era.picks;
        const showBadge = era.badge && era.badge !== era.title;
        const phaseHtml = q ? '' : this._csPhaseHtml(era);

        cards.push(
          '<article class="cs-card" role="listitem" data-cs-era="' +
            era.idx +
            '" style="--cs-tint:' +
            esc(era.tint) +
            '">' +
            '<div class="cs-card-top">' +
            '<button type="button" class="cs-card-open" data-cs-open="' +
            era.idx +
            '">' +
            '<span class="cs-card-title">' +
            esc(this._zh(era.title)) +
            '</span>' +
            '<span class="cs-card-years">' +
            esc(fmtYear(era.fromYear) + ' — ' + fmtYear(era.toYear)) +
            '</span>' +
            '</button>' +
            (showBadge ? '<span class="cs-card-badge">' + esc(this._zh(era.badge)) + '</span>' : '') +
            '</div>' +
            '<p class="cs-card-sum">' +
            esc(this._zh(era.summary)) +
            '</p>' +
            '<p class="cs-card-metrics">' +
            '<span>' +
            esc(L.events) +
            ' ' +
            era.ms.length +
            '</span>' +
            '<span>' +
            esc(L.phases) +
            ' ' +
            era.phaseCount +
            '</span>' +
            (era.seat
              ? '<span class="cs-card-seat">' + esc(L.seat) + ' ' + esc(this._zh(era.seat)) + '</span>'
              : '') +
            '</p>' +
            phaseHtml +
            '<ul class="cs-card-events">' +
            shown
              .map(
                (m) =>
                  '<li><button type="button" class="cs-ev" data-cs-year="' +
                  Number(m.year) +
                  '" data-cs-era="' +
                  era.idx +
                  '">' +
                  '<span class="cs-ev-yr">' +
                  esc(fmtYear(m.year)) +
                  '</span>' +
                  '<span class="cs-ev-tx">' +
                  esc(this._zh(m.headline || '')) +
                  '</span>' +
                  '</button></li>'
              )
              .join('') +
            '</ul>' +
            '<button type="button" class="cs-card-more" data-cs-open="' +
            era.idx +
            '">' +
            esc(L.open) +
            '<span class="cs-more-arrow" aria-hidden="true">→</span>' +
            '</button>' +
            '</article>'
        );
      }

      wrap.innerHTML = cards.length
        ? cards.join('')
        : '<p class="cs-empty">' + esc(L.empty) + '</p>';

      const stats = this._id('cs-stats');
      if (stats) {
        stats.textContent = q ? L.hit(hitEras, hitEvents) : L.stats(model.length, totalEvents);
      }

      /* 首次打开时增补层可能还没到：先出卡片（分期只用年份区间），到了再补一次 */
      if (!window.ATLAS_HISTORY_EXTRA) {
        const self = this;
        this._csExtra().then(function (data) {
          if (data && self.chronicleSheetOpen) self._renderChronicle(self.__csQuery || '');
        });
      }
    },

    /* ------------------------------------------------------------ 开合 */

    openChronicle(opts) {
      const sheet = this._id('chronicle-sheet');
      if (!sheet) return;
      const o = opts || {};
      if (this.chronicleSheetOpen) {
        this._renderChronicle('');
        return;
      }
      this._csReturnFocus = document.activeElement;
      this.chronicleSheetOpen = true;
      sheet.classList.remove('is-hidden');
      sheet.setAttribute('aria-hidden', 'false');
      if (document.body && document.body.classList) document.body.classList.add('cs-locked');
      if (typeof this.stopAutoplay === 'function') this.stopAutoplay();

      const inp = this._id('cs-search');
      if (inp) inp.value = '';
      // 每次打开都从「朝代总览」开始：制度四线是深读，不该成为默认首页
      this._csTab = 'era';
      const tabBox = sheet.querySelector('.cs-tabs');
      if (tabBox) {
        tabBox.querySelectorAll('.cs-tab').forEach((n) => {
          const on = n.getAttribute('data-cs-tab') === 'era';
          n.classList.toggle('is-on', on);
          n.setAttribute('aria-selected', on ? 'true' : 'false');
        });
      }
      const filter = sheet.querySelector('.cs-filter');
      if (filter) filter.classList.remove('is-hidden');
      this._renderChronicle('');

      // 深链接 ?view=chronicle&era=tang：滚到那一朝
      if (o.era) {
        const card = sheet.querySelector('.cs-card[data-cs-era="' + Number(o.era) + '"]');
        if (card && card.scrollIntoView) {
          setTimeout(() => {
            try {
              card.scrollIntoView({ block: 'center' });
            } catch (_) {}
          }, 60);
        }
      }

      const closeBtn = this._id('act-close-chronicle');
      if (closeBtn && closeBtn.focus) setTimeout(() => closeBtn.focus(), 30);

      if (!o.silent && typeof this._writeUrlState === 'function') this._writeUrlState();
    },

    closeChronicle(opts) {
      const sheet = this._id('chronicle-sheet');
      if (!sheet || !this.chronicleSheetOpen) return;
      const o = opts || {};
      this.chronicleSheetOpen = false;
      sheet.classList.add('is-hidden');
      sheet.setAttribute('aria-hidden', 'true');
      if (document.body && document.body.classList) document.body.classList.remove('cs-locked');
      const back = this._csReturnFocus;
      if (back && typeof back.focus === 'function') {
        try {
          back.focus();
        } catch (_) {}
      }
      if (!o.silent && typeof this._writeUrlState === 'function') this._writeUrlState();
    },

    toggleChronicle() {
      if (this.chronicleSheetOpen) this.closeChronicle();
      else this.openChronicle();
    },

    /* 制度四线：选官 / 赋税 / 兵制 / 地方行政。
     * 年表按朝代横切，制度按脉络纵切——同一张面板的第二页，不另开外壳。
     * 数据在 js/history_extra.js（懒加载），未就绪时先取一次再画。 */
    _csRenderInstitutions() {
      const wrap = this._id('cs-list');
      if (!wrap) return;
      const stats = this._id('cs-stats');
      const t = this._id('cs-title');
      const s = this._id('cs-sub');
      if (t) t.textContent = '制度四线 · 选官 赋税 兵制 地方行政';
      if (s) s.textContent = '四条脉络各十二个转折：制度怎么变，为什么要变。';

      const paint = () => {
        const X = typeof window !== 'undefined' && window.ATLAS_HISTORY_EXTRA;
        const lines = (X && X.institutions) || [];
        if (!lines.length) {
          wrap.innerHTML = '<p class="cs-empty">制度数据未载入，请稍后再打开。</p>';
          return;
        }
        const total = lines.reduce((n, l) => n + (l.nodes || []).length, 0);
        wrap.innerHTML =
          '<div class="inst-grid">' +
          lines
            .map(
              (l) =>
                '<section class="inst-card">' +
                `<header class="inst-head"><h3>${esc(l.title)}</h3><p>${esc(l.sub || '')}</p></header>` +
                '<ol class="inst-nodes">' +
                (l.nodes || [])
                  .map(
                    (n) =>
                      `<li class="inst-node" data-inst-year="${esc(n.y)}" title="跳到 ${fmtYear(n.y)} 年">` +
                      `<span class="inst-y">${fmtYear(n.y)}</span>` +
                      `<span class="inst-body"><b>${esc(n.name)}</b><i>${esc(n.desc)}</i></span>` +
                      '</li>'
                  )
                  .join('') +
                '</ol></section>'
            )
            .join('') +
          '</div>';
        if (stats) stats.textContent = `${lines.length} 条主线 · ${total} 个节点 · 点节点跳到那年`;
      };

      if (typeof window !== 'undefined' && window.ATLAS_HISTORY_EXTRA) {
        paint();
      } else if (typeof this._hxEnsure === 'function') {
        wrap.innerHTML = '<p class="cs-empty">正在载入制度脉络…</p>';
        Promise.resolve(this._hxEnsure()).then(paint, paint);
      } else {
        paint();
      }
    },

    /* 从总览落到地图：year 给了就跳该年，否则跳该朝 focusYear */
    _csJump(eraIdx, year) {
      const model = this._chronicleModel();
      const era = model[Number(eraIdx)];
      if (!era) return;
      const y =
        year != null && Number.isFinite(Number(year))
          ? Number(year)
          : era.focusYear != null
          ? era.focusYear
          : era.fromYear;
      this.closeChronicle({ silent: true });
      /* 从总览进来是"读一章"，不是"看某一年"：暂时压掉 app 的「把当前年滚进视野」，
       * 让侧栏停在朝代抬头，年表从头读起。跳年本身照旧高亮那一条。 */
      this._suppressChronicleAutoScroll = true;
      clearTimeout(this._csSuppressTimer);
      this._csSuppressTimer = setTimeout(() => {
        this._suppressChronicleAutoScroll = false;
      }, 1400);
      if (typeof this.jumpToYear === 'function') this.jumpToYear(y);
      this._csFlashPane(y);
      if (typeof this._writeUrlState === 'function') this._writeUrlState();
      this._csLastEra = era.idx;
    },

    /* 侧栏就是"详情页"，跳过来要让人看清楚落点：滚到章节开头 + 标题闪一下。
     * app 在 jumpToYear 后会把"当前年"那条大事滚进视野（rAF），那条滚动会把朝代抬头
     * 挤出可视区。这里用 _suppressChronicleAutoScroll 压掉它，再自己回到顶部——
     * 进入一个朝代，先读抬头与梗概、再顺着年表往下，比停在年中更合阅读顺序。 */
    _csFlashPane(year) {
      const pane = this._id('chronicle-pane');
      if (pane) {
        pane.classList.remove('is-cs-flash');
        // 强制重排，否则连点同一朝不会重播动画
        void pane.offsetWidth;
        pane.classList.add('is-cs-flash');
        clearTimeout(this._csFlashTimer);
        this._csFlashTimer = setTimeout(() => pane.classList.remove('is-cs-flash'), 2000);

        clearTimeout(this._csScrollTimer);
        this._csScrollTimer = setTimeout(() => {
          if (!pane.scrollHeight || pane.scrollHeight <= pane.clientHeight) return;
          try {
            if (typeof pane.scrollTo === 'function') pane.scrollTo({ top: 0, behavior: 'auto' });
            else pane.scrollTop = 0;
          } catch (_) {
            pane.scrollTop = 0;
          }
        }, 180);
      }
      // 窄屏下史志默认折叠，不展开的话"详情"根本看不见
      if (
        typeof this._isMobileViewport === 'function' &&
        this._isMobileViewport() &&
        !this.mobileChronicleOpen &&
        typeof this.toggleMobileChronicle === 'function'
      ) {
        this.toggleMobileChronicle();
      }
      this._csLandingYear = year;
    },

    /* ------------------------------------------------------------ 绑定 */

    _bindChronicleUi() {
      if (this._csBound) return;
      const sheet = this._id('chronicle-sheet');
      if (!sheet) return;
      this._csBound = true;

      const L = this._csLabels();
      const kicker = this._id('cs-kicker');
      const title = this._id('cs-title');
      const sub = this._id('cs-sub');
      const foot = this._id('cs-foot');
      const inp = this._id('cs-search');
      const closeBtn = this._id('act-close-chronicle');
      const trigger = this._id('act-chronicle');

      if (kicker) kicker.textContent = L.kicker;
      if (title) title.textContent = L.title;
      if (sub) sub.textContent = L.sub;
      if (foot) foot.textContent = L.foot;
      if (inp) inp.setAttribute('placeholder', L.filter);
      if (closeBtn) closeBtn.setAttribute('aria-label', L.close);

      if (trigger) {
        trigger.addEventListener('click', (e) => {
          e.preventDefault();
          this.toggleChronicle();
        });
      }

      // 两页：朝代年表 / 制度四线。切页只换列表，外壳与关闭逻辑共用。
      const tabBox = sheet.querySelector('.cs-tabs');
      if (tabBox) {
        tabBox.addEventListener('click', (e) => {
          const btn = e.target && e.target.closest && e.target.closest('[data-cs-tab]');
          if (!btn) return;
          const tab = btn.getAttribute('data-cs-tab');
          if (tab === (this._csTab || 'era')) return;
          this._csTab = tab;
          tabBox.querySelectorAll('.cs-tab').forEach((n) => {
            const on = n === btn;
            n.classList.toggle('is-on', on);
            n.setAttribute('aria-selected', on ? 'true' : 'false');
          });
          const filter = sheet.querySelector('.cs-filter');
          if (filter) filter.classList.toggle('is-hidden', tab === 'inst');
          const search = this._id('cs-search');
          if (search && tab === 'inst') search.value = '';
          this._renderChronicle('');
          const list = this._id('cs-list');
          if (list) list.scrollTop = 0;
        });
      }
      if (closeBtn) {
        closeBtn.addEventListener('click', () => this.closeChronicle());
      }

      // 卡片：先判事件（点事件只跳到那年），再判整卡（进详情）
      sheet.addEventListener('click', (e) => {
        const t = e.target;
        if (!t || !t.closest) return;
        // 制度节点：只有年份，没有朝代，直接跳年
        const inst = t.closest('[data-inst-year]');
        if (inst) {
          e.preventDefault();
          const y = Number(inst.getAttribute('data-inst-year'));
          if (Number.isFinite(y)) {
            this.closeChronicle({ silent: true });
            this.jumpToYear(y);
          }
          return;
        }
        const ev = t.closest('[data-cs-year]');
        if (ev) {
          e.preventDefault();
          this._csJump(ev.getAttribute('data-cs-era'), Number(ev.getAttribute('data-cs-year')));
          return;
        }
        const open = t.closest('[data-cs-open]');
        if (open) {
          e.preventDefault();
          this._csJump(open.getAttribute('data-cs-open'), null);
          return;
        }
        const card = t.closest('.cs-card');
        if (card) {
          e.preventDefault();
          this._csJump(card.getAttribute('data-cs-era'), null);
        }
      });

      if (inp) {
        let timer = null;
        inp.addEventListener('input', () => {
          clearTimeout(timer);
          timer = setTimeout(() => this._renderChronicle(inp.value), 120);
        });
        inp.addEventListener('keydown', (e) => {
          if (e.key === 'Escape' && inp.value) {
            e.stopPropagation();
            inp.value = '';
            this._renderChronicle('');
          }
        });
      }

      document.addEventListener('keydown', (e) => {
        if (!this.chronicleSheetOpen) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          this.closeChronicle();
        }
      });
    },
  };

  function install(Ctrl) {
    Ctrl._extendPrototype(AtlasChronicleMixin);
    const proto = Ctrl.prototype;

    /* URL 记录"总览是否打开"，沿用基础参数函数，不改它原有的 year/person/place 逻辑。
     * 与 terrain 的处理方式一致：都是"当前屏幕状态"的一部分。 */
    if (!proto.__csBaseUrlParams) {
      proto.__csBaseUrlParams = proto._urlStateParams;
      proto._urlStateParams = function () {
        const p = proto.__csBaseUrlParams.call(this);
        if (this.chronicleSheetOpen) p.set('view', 'chronicle');
        return p;
      };
    }

    /* ?view=chronicle 深链接：等年与地点恢复完再开总览，避免盖住开屏定位 */
    if (!proto.__csBaseRestore) {
      proto.__csBaseRestore = proto._restoreFromQuery;
      proto._restoreFromQuery = function (opts) {
        const out = proto.__csBaseRestore.call(this, opts);
        try {
          const q = new URLSearchParams(location.search);
          if (q.get('view') === 'chronicle') {
            const eraQ = q.get('era');
            this.openChronicle({ silent: true, era: eraQ == null ? null : Number(eraQ) });
          }
        } catch (_) {}
        return out;
      };
    }

    if (typeof document !== 'undefined') {
      const bind = () => {
        const app = window.atlasApp;
        if (app && typeof app._bindChronicleUi === 'function') app._bindChronicleUi();
      };
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => setTimeout(bind, 0));
      } else {
        setTimeout(bind, 0);
      }
      window.addEventListener('load', bind);
    }
  }

  if (typeof window === 'undefined') return;
  const readyCtrl = window.HistoricalAtlasController;
  if (readyCtrl && typeof readyCtrl._extendPrototype === 'function') {
    install(readyCtrl);
  } else {
    (window.__ATLAS_MIXINS = window.__ATLAS_MIXINS || []).push(install);
  }
})();
