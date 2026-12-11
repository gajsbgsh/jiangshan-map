/**
 * Lifelines (生卒对照：谁与谁同时)
 *
 * 人物档案里有 span，但从来没有横向排开过——只能一个个点开看，
 * 看不出「杜甫出生那年李白已经三十五岁」「安史之乱爆发时王维五十六岁」。
 * 这一层把一朝之人按生年排成横条，再把该朝大事画成竖线：条与线一交叉，
 * 「谁经历过什么」就不用算了。
 *
 * 设计取舍：
 *   - 按朝代分屏，不做一条 2400 年的大轴。242 人铺在一条轴上每人才 1 像素，
 *     同代对比反而看不清；而「谁与谁同时」本来就是同代的事。
 *   - 竖线只取该朝里程碑（10–30 条），不叠 542 条全库事件，否则背景变成栅栏。
 *   - 生年不详（spanUnknown 含 birth）的条左端虚化，不假装知道确切起点。
 *   - 点击人条走已有的 openPersonChronicle，不新开一套人物详情。
 *
 * 数据只用已加载的 DYNASTY_DATA + PERSON_PROFILES，不新增数据文件。
 * 档案在 lore_detail.js 里（懒加载），所以打开时先 _ensureLoreDetail()。
 */
(function () {
  'use strict';

  const esc = (s) =>
    String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const fmtYear = (y) => {
    const n = Number(y);
    if (!Number.isFinite(n)) return '';
    return n < 0 ? '前' + Math.abs(n) : String(n);
  };

  function install(Ctrl) {
    Ctrl._extendPrototype({
      /* ---------- 打开 / 关闭 ---------- */

      openLifelines(opts) {
        const sheet = this._id('lifeline-sheet');
        if (!sheet) return;
        const o = opts || {};
        this._lfOpen = true;
        sheet.classList.remove('is-hidden');
        sheet.setAttribute('aria-hidden', 'false');
        if (document.body && document.body.classList) document.body.classList.add('pd-locked');

        // 默认落在「当前年份所在的朝代」——用户看的是哪一年，就先给那一朝的人
        const idx =
          typeof this._findDynastyIndex === 'function' ? this._findDynastyIndex(this.year) : 0;
        const dyn = (this.dynasties || [])[Math.max(0, idx)] || null;
        this._lfDynKey = o.dynastyKey || (dyn ? dyn.key : null);

        const draw = () => {
          this._lfEnsureProfiles().then(() => {
            this._lfRenderDynPills();
            this._lfRender();
          });
        };
        draw();

        if (typeof this._bindLifelineUi === 'function') this._bindLifelineUi();
      },

      closeLifelines() {
        const sheet = this._id('lifeline-sheet');
        if (!sheet) return;
        this._lfOpen = false;
        sheet.classList.add('is-hidden');
        sheet.setAttribute('aria-hidden', 'true');
        if (document.body && document.body.classList) document.body.classList.remove('pd-locked');
        if (typeof this._restoreFromQuery === 'function') {
          /* 关面板不改 URL：由 URL 的 view 参数统一管理 */
        }
      },

      /* ---------- 人物档案（懒加载） ---------- */

      _lfEnsureProfiles() {
        if (this._lfProfilesReady && Array.isArray(window.ATLAS_LORE_DATA?.PERSON_PROFILES)) {
          return Promise.resolve();
        }
        const done = () => {
          this._lfProfilesReady = true;
        };
        if (typeof this._ensureLoreDetail === 'function' && !this._isLoreDetailLoaded?.()) {
          return Promise.resolve(this._ensureLoreDetail()).then(done, done);
        }
        if (typeof this._ensureLoreDetail === 'function') {
          return Promise.resolve(this._ensureLoreDetail()).then(done, done);
        }
        done();
        return Promise.resolve();
      },

      _lfProfiles() {
        const L = (typeof window !== 'undefined' && window.ATLAS_LORE_DATA) || {};
        const all = L.PERSON_PROFILES || [];
        // 事件型档案（安史之乱、传国玉玺）不是人，不该进生卒对照
        return all.filter(
          (p) => p && p.zh && Array.isArray(p.span) && p.span.length === 2 && !p.isStory && !p.isRelic
        );
      },

      /* ---------- 朝代胶囊 ---------- */

      _lfRenderDynPills() {
        const box = this._id('lf-dyn-list');
        if (!box) return;
        const isEn = this.locale === 'en';
        const by = new Map();
        for (const p of this._lfProfiles()) {
          const k = p.dynastyKey || '';
          by.set(k, (by.get(k) || 0) + 1);
        }
        const order = (this.dynasties || []).map((d) => d.key);
        const items = order
          .filter((k) => by.get(k))
          .map((k) => {
            const d = this.dynasties.find((x) => x.key === k);
            return { key: k, title: (d && d.title) || k, n: by.get(k) };
          });
        box.innerHTML = items
          .map(
            (it) =>
              `<button type="button" class="lf-pill${
                it.key === this._lfDynKey ? ' is-on' : ''
              }" data-lf-dyn="${esc(it.key)}">${esc(it.title)}<i>${it.n}</i></button>`
          )
          .join('');
        if (!isEn) box.setAttribute('aria-label', '选择朝代');
      },

      /* ---------- 主体 ---------- */

      _lfRender() {
        const board = this._id('lf-board');
        const stats = this._id('lf-stats');
        if (!board) return;

        const dyn = (this.dynasties || []).find((d) => d.key === this._lfDynKey);
        if (!dyn) {
          board.innerHTML = '';
          return;
        }
        const people = this._lfProfiles()
          .filter((p) => p.dynastyKey === dyn.key)
          .sort((a, b) => a.span[0] - b.span[0] || a.span[1] - b.span[1]);

        if (!people.length) {
          board.innerHTML = `<p class="lf-empty">这一朝暂无人物档案。</p>`;
          if (stats) stats.textContent = '';
          return;
        }

        // 时间窗：人物生卒与朝代起止的并集，再留 8 年余量
        let t0 = Math.min(dyn.fromYear, ...people.map((p) => p.span[0]));
        let t1 = Math.max(dyn.toYear, ...people.map((p) => p.span[1]));
        const pad = Math.max(4, Math.round((t1 - t0) * 0.03));
        t0 -= pad;
        t1 += pad;
        const span = t1 - t0 || 1;
        const x = (t) => ((t - t0) / span) * 100;

        // 刻度：跨度小于 120 年按 20 年，否则按 50/100 年
        const step = span <= 80 ? 10 : span <= 200 ? 25 : span <= 400 ? 50 : span <= 900 ? 100 : 200;
        const ticks = [];
        for (let t = Math.ceil(t0 / step) * step; t <= t1; t += step) ticks.push(t);

        // 大事竖线：取该朝里程碑，最多 26 条，避免背景变成栅栏
        const ms = (dyn.milestones || [])
          .filter((m) => Number.isFinite(m.year))
          .sort((a, b) => a.year - b.year);
        const stepMs = Math.max(1, Math.ceil(ms.length / 26));
        const marks = ms.filter((_, i) => i % stepMs === 0);

        const isEn = this.locale === 'en';
        const ruler = ticks
          .map((t) => `<i class="lf-tick" style="left:${x(t).toFixed(2)}%"><b>${fmtYear(t)}</b></i>`)
          .join('');

        const grid = marks
          .map((m) => {
            const t = isEn ? m.headlineEn || m.headline : m.headline;
            return `<i class="lf-mark" style="left:${x(m.year).toFixed(2)}%" title="${esc(
              fmtYear(m.year) + ' ' + (t || '')
            )}"></i>`;
          })
          .join('');

        const rows = people
          .map((p) => {
            const [b, d] = p.span;
            const left = x(b);
            const width = Math.max(0.4, x(d) - x(b));
            const unknown = String(p.spanUnknown || '');
            const cls =
              unknown === 'both'
                ? ' lf-bar--ghost'
                : unknown === 'birth'
                  ? ' lf-bar--softleft'
                  : unknown === 'death'
                    ? ' lf-bar--softright'
                    : '';
            const label = `${fmtYear(b)}—${fmtYear(d)}`;
            const evN = p.evCount || 0;
            const tip = `${p.zh} ${label}${evN ? ' · ' + evN + (isEn ? ' events' : ' 事') : ''}`;
            return (
              `<div class="lf-row" data-lf-key="${esc(p.key)}" role="button" tabindex="0" title="${esc(tip)}">` +
              `<span class="lf-name">${esc(isEn ? p.en || p.zh : p.zh)}</span>` +
              `<span class="lf-track">` +
              `<i class="lf-bar${cls}" style="left:${left.toFixed(2)}%;width:${width.toFixed(2)}%"></i>` +
              `<em class="lf-years" style="left:${left.toFixed(2)}%">${label}</em>` +
              `</span>` +
              `</div>`
            );
          })
          .join('');

        board.innerHTML =
          `<div class="lf-axis"><span class="lf-head">${isEn ? 'Figure' : '人物'}</span>` +
          `<div class="lf-ruler">${ruler}</div></div>` +
          `<div class="lf-plot"><div class="lf-rows">${rows}</div><div class="lf-grid">${grid}</div></div>`;

        if (stats) {
          const born = people.filter((p) => p.spanUnknown !== 'birth').length;
          stats.textContent = isEn
            ? `${people.length} figures · ${fmtYear(dyn.fromYear)}–${fmtYear(dyn.toYear)} · ${marks.length} events marked`
            : `${people.length} 人 · ${fmtYear(dyn.fromYear)}—${fmtYear(dyn.toYear)} · ${marks.length} 条大事作竖线`;
          if (born < people.length) {
            stats.textContent += isEn
              ? ` · ${people.length - born} with unknown birth year`
              : ` · 其中 ${people.length - born} 人生年不详`;
          }
        }
      },

      /* ---------- 事件绑定 ---------- */

      _bindLifelineUi() {
        if (this.__lfBound) return;
        this.__lfBound = true;
        const self = this;

        const closeBtn = this._id('act-close-lifeline');
        if (closeBtn) closeBtn.addEventListener('click', () => self.closeLifelines());

        const pillBox = this._id('lf-dyn-list');
        if (pillBox) {
          pillBox.addEventListener('click', (e) => {
            const btn = e.target && e.target.closest && e.target.closest('[data-lf-dyn]');
            if (!btn) return;
            self._lfDynKey = btn.getAttribute('data-lf-dyn');
            pillBox.querySelectorAll('.lf-pill').forEach((n) => n.classList.remove('is-on'));
            btn.classList.add('is-on');
            self._lfRender();
            const board = self._id('lf-board');
            if (board) board.scrollTop = 0;
          });
        }

        const board = this._id('lf-board');
        if (board) {
          const openOne = (el) => {
            const key = el && el.getAttribute && el.getAttribute('data-lf-key');
            if (!key) return;
            if (typeof self.openPersonChronicle === 'function') {
              self.closeLifelines();
              self.openPersonChronicle(key, 0);
            }
          };
          board.addEventListener('click', (e) => {
            const row = e.target && e.target.closest && e.target.closest('[data-lf-key]');
            if (row) openOne(row);
          });
          board.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            const row = e.target && e.target.closest && e.target.closest('[data-lf-key]');
            if (row) {
              e.preventDefault();
              openOne(row);
            }
          });
        }

        document.addEventListener('keydown', (e) => {
          if (e.key === 'Escape' && self._lfOpen) {
            self.closeLifelines();
            e.stopPropagation();
          }
        });
      },

      /* ---------- 深链接 ?view=lifelines&dyn=tang ---------- */

      toggleLifelines(dynastyKey) {
        if (this._lfOpen) return this.closeLifelines();
        return this.openLifelines({ dynastyKey: dynastyKey || null });
      },
    });

    if (typeof document !== 'undefined') {
      const bind = () => {
        const app = window.atlasApp;
        if (app && typeof app._bindLifelineUi === 'function') app._bindLifelineUi();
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
