/**
 * History Extra（历史增补层：事件正文、在场人物、前因后果、分期说明）
 *
 * 主干数据在 js/map_data.js：542 条里程碑只有一行标题。这一层不碰主干，
 * 只在事件气泡里补三样东西：
 *   1. 正文（背景—经过—影响，见 data/history/milestone-notes.json）
 *   2. 在场人物（点开即跳人物行迹）
 *   3. 前因 / 后果（点开跳到对应年份的事件）
 *
 * 数据 22KB、模块本身 4KB，都在空闲时预取，不进首屏预算；
 * 没有增补条目的事件与以前完全一样（渐进增强）。
 */
(function () {
  'use strict';

  var DATA_SRC = 'js/history_extra.js';
  var DATA_KEY = 'vHistoryExtra';

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function cut(s, n) {
    var t = String(s || '');
    return t.length > n ? t.slice(0, n) + '…' : t;
  }

  var AtlasHistoryMixin = {
    _hxEnsure() {
      if (window.ATLAS_HISTORY_EXTRA) return Promise.resolve(window.ATLAS_HISTORY_EXTRA);
      if (!this.__hxPromise) {
        var url =
          typeof this._lazyAssetUrl === 'function'
            ? this._lazyAssetUrl(DATA_SRC, DATA_KEY)
            : DATA_SRC;
        this.__hxPromise = this._loadScriptOnce(url)
          .then(function () {
            return window.ATLAS_HISTORY_EXTRA || null;
          })
          .catch(function () {
            return null;
          });
      }
      return this.__hxPromise;
    },

    _hxEntry(dynasty, m) {
      var X = window.ATLAS_HISTORY_EXTRA;
      if (!X) return null;
      var hit = X.notes && X.notes[dynasty.key + ':' + m.year];
      if (hit) return hit;
      var ev = (X.events || []).find(function (e) {
        return e.d === dynasty.key && e.y === m.year && e.h === m.headline;
      });
      return ev ? { n: ev.n } : null;
    },

    /* 补充事件（灾害、疫病、迁移、漕运）在运行时并入 map_data 的 milestones：
     * 不改上游文件，注入后同样有 pin、能在时间轴上出现。 */
    _hxInjectEvents(X) {
      if (this.__hxInjected || !X || !X.events || !X.events.length) return;
      this.__hxInjected = true;
      var self = this;
      var touched = {};
      X.events.forEach(function (e) {
        var d = (self.dynasties || []).find(function (x) {
          return x.key === e.d;
        });
        if (!d) return;
        d.milestones = d.milestones || [];
        var dup = d.milestones.some(function (m) {
          return m.year === e.y && m.headline === e.h;
        });
        if (dup) return;
        d.milestones.push({ year: e.y, headline: e.h, site: e.s || '', coord: e.c, extraEvent: true });
        touched[d.key] = true;
      });
      (this.dynasties || []).forEach(function (d) {
        if ((d.milestones || []).length) {
          d.milestones.sort(function (a, b) {
            return Number(a.year) - Number(b.year);
          });
        }
      });
      /* 编年总览的模型是懒建的：清一次，下次打开才统计得到新事件 */
      this._csModel = null;
      var cur = (this.dynasties || []).find(function (d) {
        return self.year >= d.fromYear && self.year <= d.toYear;
      });
      if (cur && touched[cur.key] && !this.activeMilestone && typeof this._renderMilestones === 'function') {
        this._renderMilestones(cur);
      }
    },

    /* 「朝代:年份」→ 该事件的标题，用来做前因后果的按钮文字 */
    _hxLabel(ref) {
      var i = String(ref).lastIndexOf(':');
      var key = String(ref).slice(0, i);
      var year = Number(String(ref).slice(i + 1));
      var d = (this.dynasties || []).find(function (x) {
        return x.key === key;
      });
      var mm = d && (d.milestones || []).find(function (x) {
        return x.year === year;
      });
      return mm ? cut(mm.headline, 18) : String(ref);
    },

    _hxPersonName(key) {
      /* 这几个人物档案其实是「事件故事」（安史之乱、靖康之变、传国玉玺…），
       * 挂在「在场人物」里会被误读成人名，直接不显示。 */
      if (/^(anshi|jingkang|yuxi|chuhan|qintongyi|taiping|changzheng|jingnan|qingming)$/.test(key)) {
        return '';
      }
      var L = window.ATLAS_LORE_DATA || {};
      var p = (L.PERSON_PROFILES || []).find(function (x) {
        return x.key === key;
      });
      return (p && p.zh) || '';
    },

    _hxJump(ref) {
      var i = String(ref).lastIndexOf(':');
      var key = String(ref).slice(0, i);
      var year = Number(String(ref).slice(i + 1));
      var d = (this.dynasties || []).find(function (x) {
        return x.key === key;
      });
      if (!d || !Number.isFinite(year)) return;
      var self = this;
      if (typeof this.jumpToYear === 'function') this.jumpToYear(year);
      setTimeout(function () {
        var mm = (d.milestones || []).find(function (x) {
          return x.year === year;
        });
        if (mm && typeof self.openMilestoneBalloon === 'function') {
          self.openMilestoneBalloon(d, mm, {});
        }
      }, 280);
    },

    _hxBuild(e) {
      var parts = [];
      parts.push(
        '<div class="ep-note" data-hx-note>' +
          '<p class="ep-note-tx">' +
          esc(e.n) +
          '</p>' +
          '<button type="button" class="ep-note-more" hidden>展开</button>' +
          '</div>'
      );
      var rows = [];
      var rel = function (label, refs) {
        if (!refs || !refs.length) return '';
        var BT = refs
          .map(function (r) {
            return (
              '<button type="button" class="ep-rel" data-hx-jump="' +
              esc(r) +
              '">' +
              esc('') +
              '</button>'
            );
          })
          .join('');
        return (
          '<div class="ep-rel-row"><span class="ep-rel-k">' +
          label +
          '</span>' +
          BT +
          '</div>'
        );
      };
      if (e.c && e.c.length) rows.push(rel('前因', e.c));
      if (e.e && e.e.length) rows.push(rel('后果', e.e));
      if (e.p && e.p.length) {
        var chips = e.p
          .filter(function (k) {
            return !!this._hxPersonName(k);
          }, this)
          .map(function (k) {
            return (
              '<button type="button" class="ep-who-p" data-hx-person="' +
              esc(k) +
              '">' +
              esc('') +
              '</button>'
            );
          })
          .join('');
        if (chips) {
          rows.push('<div class="ep-who"><span class="ep-rel-k">在场</span>' + chips + '</div>');
        }
      }
      return parts.join('') + rows.join('');
    },

    _hxAppend(container, dynasty, m) {
      if (!container) return;
      /* 同一个气泡元素会被复用：换了事件就把上一份清掉，否则第二条永远不显示 */
      var want = dynasty.key + ':' + m.year;
      if (container.__hxKey !== want) {
        container.__hxKey = want;
        Array.prototype.forEach.call(container.querySelectorAll('.ep-extra'), function (n) {
          n.remove();
        });
      }
      if (container.querySelector('.ep-extra')) return;
      var self = this;
      this._hxEnsure().then(function (X) {
        if (!X || container.querySelector('.ep-extra') || container.__hxKey !== want) return;
        var e = self._hxEntry(dynasty, m);
        if (!e) return;
        var wrap = document.createElement('div');
        wrap.className = 'ep-extra';
        wrap.innerHTML = self._hxBuild(e);
        container.appendChild(wrap);

        /* 按钮上的文字要用地图数据反查，_hxBuild 里留空再补 */
        wrap.querySelectorAll('[data-hx-jump]').forEach(function (btn) {
          var ref = btn.getAttribute('data-hx-jump');
          btn.textContent = self._hxLabel(ref);
          btn.addEventListener('click', function (ev) {
            ev.stopPropagation();
            self._hxJump(ref);
          });
        });
        wrap.querySelectorAll('[data-hx-person]').forEach(function (btn) {
          var k = btn.getAttribute('data-hx-person');
          btn.textContent = self._hxPersonName(k) || k;
          btn.addEventListener('click', function (ev) {
            ev.stopPropagation();
            if (typeof self._openPerson === 'function') self._openPerson(k);
          });
        });

        /* 正文默认只露三行：气泡本来就窄，150 字会顶到屏幕外 */
        var note = wrap.querySelector('[data-hx-note]');
        var tx = wrap.querySelector('.ep-note-tx');
        var more = wrap.querySelector('.ep-note-more');
        if (note && tx && more && tx.scrollHeight > tx.clientHeight + 4) {
          more.hidden = false;
          more.addEventListener('click', function (ev) {
            ev.stopPropagation();
            var open = note.classList.toggle('is-open');
            more.textContent = open ? '收起' : '展开';
            if (typeof self._measureMilestoneBalloonSize === 'function') {
              self._measureMilestoneBalloonSize();
            }
            if (typeof self._positionMilestoneBalloon === 'function') {
              self._positionMilestoneBalloon();
            }
          });
        }

        if (typeof self._measureMilestoneBalloonSize === 'function') {
          self._measureMilestoneBalloonSize();
        }
        if (typeof self._positionMilestoneBalloon === 'function') {
          self._positionMilestoneBalloon();
        }
      });
      this._hxEnsure().then(function (X) {
        if (!X) return;
        self._hxInjectEvents(X);
      });
    },
  };

  function install(Ctrl) {
    if (!Ctrl || !Ctrl.prototype || typeof Ctrl._extendPrototype !== 'function') return;
    Ctrl._extendPrototype(AtlasHistoryMixin);
    var proto = Ctrl.prototype;

    /* 事件气泡画完会调 _bindMilestonePills，在这里接上增补层：
     * 不改 openMilestoneBalloon，也不影响原有地点 / 传国玺 / 始末按钮。 */
    if (!proto.__hxBaseBind) {
      proto.__hxBaseBind = proto._bindMilestonePills;
      proto._bindMilestonePills = function (container, dynasty, m, anchors, relicStopIdx, storyHit) {
        proto.__hxBaseBind.call(this, container, dynasty, m, anchors, relicStopIdx, storyHit);
        this._hxAppend(container, dynasty, m);
      };
    }
  }

  if (typeof window === 'undefined') return;
  var ready = window.HistoricalAtlasController;
  if (ready && typeof ready._extendPrototype === 'function') {
    install(ready);
    setTimeout(function () {
      var app = window.atlasApp;
      if (app && typeof app._hxEnsure === 'function') {
        app._hxEnsure().then(function (X) {
          if (app._hxInjectEvents) app._hxInjectEvents(X);
        });
      }
    }, 0);
  } else {
    (window.__ATLAS_MIXINS = window.__ATLAS_MIXINS || []).push(install);
  }
})();
