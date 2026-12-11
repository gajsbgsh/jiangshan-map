/**
 * Poem Detail Sheet (诗文详情：注释 / 译文 / 赏析)
 *
 * 诗文卡回答的是「这是谁写的、写在何年何地」；它没回答的是「这句怎么讲、全篇好在哪」。
 * 诗库里本来就有这三样东西（remark / translation / shangxi），只是从来没接出来。
 * 这一层把它们接出来，入口是诗卡底部的「注 · 赏析」。
 *
 * 数据分两级，按需取：
 *   js/poetry_index.js          已含 notes[]（哪些诗有注疏），卡片据此决定是否给入口
 *   js/poetry_notes_index.js    清单：poemId -> 分块序号（约 60KB，首次点开才取）
 *   js/notes/nN-<hash>.js       分块：约 600KB/块，同一作者的诗通常在同一块
 *
 * 为什么不合成一个文件：1837 首注疏合计 7.3MB���一次下发会让「点开详情」等好几秒。
 * 分块文件名带内容指纹，改数据即换名，长期缓存不会拿到旧内容。
 *
 * 版式沿用编年总览（chronicle-sheet）的全屏纸面：同样的宣纸底、朱砂标、衬线标题，
 * 打开的是「一篇文章」，不是又一张浮在地图上的小卡片。
 *
 * 全部是混入：删掉本文件与 #poem-detail 容器，地图与诗卡行为不变。
 */
(function () {
  'use strict';

  const NOTES_INDEX_SRC = 'js/poetry_notes_index.js';

  const esc = (s) =>
    String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  /* 正文里夹着「（攀援 一作：攀缘）」这类校勘异文。删掉会丢信息，
   * 与正文同排又会打断读诗的节奏——缩成小一号的灰字留在原处。 */
  const VARIANT = /[（(][^（）()]{0,60}(?:一作|通)[：:][^（）()]{0,120}[）)]/g;

  function richLineLocal(text) {
    const s = String(text);
    let out = '';
    let last = 0;
    let m;
    VARIANT.lastIndex = 0;
    while ((m = VARIANT.exec(s))) {
      out += esc(s.slice(last, m.index));
      out += `<span class="pd-var pd-var--block">${esc(m[0])}</span>`;
      last = m.index + m[0].length;
    }
    out += esc(s.slice(last));
    return out;
  }

  /* 卡片模块常驻，优先复用它的实现，避免两处规则走偏 */
  function richLine(text) {
    return typeof window !== 'undefined' &&
      window.atlasApp &&
      typeof window.atlasApp._poemRichLine === 'function'
      ? window.atlasApp._poemRichLine(text)
      : richLineLocal(text);
  }

  /* 按句切行，但括号里的「；」不算句末——否则「（不足贵 一作：何足贵；不复醒 一作：…）」
   * 会被劈成两行，异文夹注也就拆散了。 */
  function splitLinesLocal(raw) {
    const s = String(raw || '');
    const out = [];
    let buf = '';
    let depth = 0;
    for (let i = 0; i < s.length; i += 1) {
      const ch = s[i];
      if (ch === '（' || ch === '(') depth += 1;
      buf += ch;
      if (ch === '）' || ch === ')') depth = Math.max(0, depth - 1);
      if (depth === 0 && '。！？；'.indexOf(ch) >= 0) {
        const t = buf.trim();
        if (t) out.push(t);
        buf = '';
      }
    }
    const tail = buf.trim();
    if (tail) out.push(tail);
    return out.length ? out : [s];
  }

  /* 切行规则同样只写一份：卡片模块常驻，优先用它的，本地实现兜底 */
  function splitLines(raw) {
    return typeof window !== 'undefined' &&
      window.atlasApp &&
      typeof window.atlasApp._poemSplitLines === 'function'
      ? window.atlasApp._poemSplitLines(raw)
      : splitLinesLocal(raw);
  }

  /* 注释每行形如「将进酒：属乐府旧题。将（qiāng）：请。」
   * 冒号前若是短词，提出来做词头，读起来像词典条目而不是一坨文字。 */
  function noteTerm(line) {
    const m = String(line).match(/^([^：:]{1,12})[：:]\s*(.+)$/);
    if (!m) return { term: '', body: String(line) };
    return { term: m[1], body: m[2] };
  }

  const AtlasPoemDetailMixin = {
    /* ------------------------------------------------------------ 数据 */

    /* 入口按需出现：清单（62KB）在第一次开诗卡时才取，取到后只给有注疏的诗补按钮。
     * 不在索引里塞 1837 个 id：那份清单会进首屏同步脚本的 gzip 预算（上游校验会拦）。 */
    _pdAttachEntry(poemIndex) {
      const data = window.ATLAS_POETRY;
      const row = data && data.poems ? data.poems[poemIndex] : null;
      const links = document.getElementById('poem-links');
      if (!row || !links || typeof this._poemAction !== 'function') return;
      if (links.querySelector('[data-pd-entry]')) return;
      const poemId = row[0];
      this._pdEnsureIndex().then((idx) => {
        if (!idx || !idx.map || idx.map[poemId] == null) return;
        // 等请求回来时卡片可能已经换成别的诗了，确认还是同一个人、同一处容器
        const box = document.getElementById('poem-links');
        const titleEl = document.getElementById('poem-title');
        if (!box || !titleEl || titleEl.textContent !== row[1]) return;
        if (box.querySelector('[data-pd-entry]')) return;
        const btn = this._poemAction('注 · 赏析', 'Notes & reading', () =>
          this.openPoemDetail(poemIndex)
        );
        if (btn && btn.dataset) btn.dataset.pdEntry = '1';
        if (btn) box.appendChild(btn);
      });
    },

    _pdUrl(src, key) {
      return typeof this._poetryUrl === 'function' ? this._poetryUrl(src, key) : src;
    },

    /* 清单与分块都只取一次；并发点击共用同一个 Promise */
    _pdEnsureIndex() {
      if (window.ATLAS_POETRY_NOTES_INDEX) return Promise.resolve(window.ATLAS_POETRY_NOTES_INDEX);
      if (!this.__pdIndexPromise) {
        this.__pdIndexPromise = this._loadScriptOnce(this._pdUrl(NOTES_INDEX_SRC, 'vPoetryNotesIndex'))
          .then(() => window.ATLAS_POETRY_NOTES_INDEX || null)
          .catch(() => null);
      }
      return this.__pdIndexPromise;
    },

    _pdEnsureChunk(ci) {
      const idx = window.ATLAS_POETRY_NOTES_INDEX;
      if (!idx || !idx.chunks || !idx.chunks[ci]) return Promise.resolve(false);
      this.__pdChunks = this.__pdChunks || {};
      if (this.__pdChunks[ci]) return Promise.resolve(true);
      if (!this.__pdChunkPromises) this.__pdChunkPromises = {};
      if (!this.__pdChunkPromises[ci]) {
        this.__pdChunkPromises[ci] = this._loadScriptOnce(idx.chunks[ci]).then(() => {
          this.__pdChunks[ci] = true;
          return true;
        });
      }
      return this.__pdChunkPromises[ci];
    },

    /* ------------------------------------------------------------ 开合 */

    /* 古文正文 718KB，点开某篇才取；目录（21KB）由 atlas_poetry 随诗库索引一起预取 */
    _pdEnsureProseBody() {
      if (window.ATLAS_PROSE_BODY) return Promise.resolve(true);
      if (!this.__pdProseBodyPromise) {
        this.__pdProseBodyPromise = this._loadScriptOnce(
          this._pdUrl('js/prose_body.js', 'vProseBody')
        ).then(() => !!window.ATLAS_PROSE_BODY);
      }
      return this.__pdProseBodyPromise;
    },

    openProseDetail(proseIndex, opts) {
      const sheet = this._id('poem-detail');
      const data = window.ATLAS_PROSE;
      if (!sheet) return;
      if (!data || !data.rows || !data.rows[proseIndex]) {
        if (typeof this._ensureProse === 'function') {
          this._ensureProse().then(() => this.openProseDetail(proseIndex, opts));
        }
        return;
      }
      const o = opts || {};
      this.__pdMode = 'prose';
      this.__pdIndex = proseIndex;
      this.__pdPinyin = null;
      this.poemDetailOpen = true;
      sheet.classList.remove('is-hidden');
      sheet.setAttribute('aria-hidden', 'false');
      if (document.body && document.body.classList) document.body.classList.add('pd-locked');
      if (typeof this.stopAutoplay === 'function') this.stopAutoplay();

      this._pdSyncTools(true);
      this._pdRenderProse(proseIndex);
      const body = this._id('pd-body');
      if (body) body.scrollTop = 0;
      const closeBtn = this._id('act-close-poem-detail');
      if (closeBtn && closeBtn.focus) setTimeout(() => closeBtn.focus(), 30);
      if (!o.silent && typeof this._writeUrlState === 'function') this._writeUrlState();
    },

    openPoemDetail(poemIndex, opts) {
      const sheet = this._id('poem-detail');
      const data = window.ATLAS_POETRY;
      if (!sheet) return;
      if (!data || !data.poems || !data.poems[poemIndex]) {
        // 索引可能还在路上（深链接/极快的点击）：等它到再开
        if (typeof this._ensurePoetry === 'function') {
          this._ensurePoetry().then(() => this.openPoemDetail(poemIndex, opts));
        }
        return;
      }
      const o = opts || {};

      this.__pdIndex = poemIndex;
      this.__pdPinyin = null;
      this.poemDetailOpen = true;
      sheet.classList.remove('is-hidden');
      sheet.setAttribute('aria-hidden', 'false');
      if (document.body && document.body.classList) document.body.classList.add('pd-locked');
      if (typeof this.stopAutoplay === 'function') this.stopAutoplay();

      this._pdSyncTools(false);
      this._pdRender(poemIndex);
      const body = this._id('pd-body');
      if (body) body.scrollTop = 0;

      const closeBtn = this._id('act-close-poem-detail');
      if (closeBtn && closeBtn.focus) setTimeout(() => closeBtn.focus(), 30);
      if (!o.silent && typeof this._writeUrlState === 'function') this._writeUrlState();
    },

    closePoemDetail(opts) {
      const sheet = this._id('poem-detail');
      if (!sheet || !this.poemDetailOpen) return;
      const o = opts || {};
      this.poemDetailOpen = false;
      this.__pdIndex = null;
      this.__pdMode = null;
      sheet.classList.add('is-hidden');
      sheet.setAttribute('aria-hidden', 'true');
      if (document.body && document.body.classList) document.body.classList.remove('pd-locked');
      if (!o.silent && typeof this._writeUrlState === 'function') this._writeUrlState();
    },

    togglePoemDetail(poemIndex) {
      if (this.poemDetailOpen && this.__pdIndex === poemIndex) this.closePoemDetail();
      else this.openPoemDetail(poemIndex);
    },

    /* ------------------------------------------------------------ 渲染 */

    _pdRender(poemIndex) {
      const data = window.ATLAS_POETRY;
      const row = data.poems[poemIndex];
      const titleEl = this._id('pd-title');
      const subEl = this._id('pd-sub');
      const body = this._id('pd-body');
      if (!body) return;

      if (titleEl) titleEl.textContent = row[1];
      if (subEl) subEl.textContent = [row[2], row[3]].filter(Boolean).join(' · ');

      body.innerHTML =
        '<div class="pd-meta">' +
        this._poemMetaHtml(row) +
        '</div>' +
        '<section class="pd-sec"><h3 class="pd-sec-h">正文</h3>' +
        '<div id="pd-text" class="pd-text"><span class="pd-loading">' +
        esc(this.locale === 'en' ? 'Loading text…' : '正在载入正文…') +
        '</span></div></section>' +
        '<section id="pd-sec-note" class="pd-sec is-hidden"><h3 class="pd-sec-h">注释</h3>' +
        '<dl id="pd-note" class="pd-note"></dl></section>' +
        '<section id="pd-sec-trans" class="pd-sec is-hidden"><h3 class="pd-sec-h">译文</h3>' +
        '<div id="pd-trans" class="pd-prose"></div></section>' +
        '<section id="pd-sec-shangxi" class="pd-sec is-hidden"><h3 class="pd-sec-h">赏析</h3>' +
        '<div id="pd-shangxi" class="pd-prose"></div></section>' +
        '<p id="pd-empty" class="pd-empty is-hidden">本首暂无注疏，仅存正文与编年。</p>';

      // 年份与地名：与诗卡同一套口径，点地名直接回舆图
      body.querySelectorAll('[data-geo-name]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          const y = btn.dataset.geoYear ? Number(btn.dataset.geoYear) : this.year;
          const lng = btn.dataset.geoLng === '' ? undefined : Number(btn.dataset.geoLng);
          const lat = btn.dataset.geoLat === '' ? undefined : Number(btn.dataset.geoLat);
          this.closePoemDetail({ silent: true });
          this._locatePoemPlace(btn.dataset.geoName, y, lng, lat);
        });
      });

      this._pdPaintText(poemIndex);
      this._pdPaintNotes(row);
    },

    /* 行 = [id, 题, 作者, 朝代, 首句, 字数, 诗库行号, 年, 地, 置信度] */
    _pdRenderProse(proseIndex) {
      const row = window.ATLAS_PROSE.rows[proseIndex];
      const titleEl = this._id('pd-title');
      const subEl = this._id('pd-sub');
      const kickerEl = document.querySelector('#poem-detail .pd-kicker');
      const body = this._id('pd-body');
      if (!body) return;

      if (titleEl) titleEl.textContent = row[1];
      if (subEl) subEl.textContent = [row[2], row[3]].filter(Boolean).join(' · ');
      if (kickerEl) kickerEl.textContent = '古文 · 注疏';

      const meta = [];
      if (row[7]) meta.push(`<span class="poem-year">${esc(row[7] + ' 年')}</span>`);
      if (row[8]) meta.push(`<span class="poem-place-plain">${esc(row[8])}</span>`);
      if (row[5]) meta.push(`<span class="pd-chars">${esc(row[5] + ' 字')}</span>`);

      /* 有编年的古文把「依据」也带过来：与诗卡同一套写法，摘要常驻、全文折叠 */
      let basisHtml = '';
      if (row[10]) {
        basisHtml =
          '<div class="poem-source"><span class="poem-source-label">依据</span>' +
          esc(this._poemSourceSummary(row[10])) +
          '</div><details class="poem-basis"><summary>全文</summary><p>' +
          esc(row[10]) +
          '</p></details>';
      }

      body.innerHTML =
        (meta.length
          ? '<div class="pd-meta"><div class="poem-meta">' +
            meta.join('<span class="poem-meta-dot">·</span>') +
            '</div>' + basisHtml + '</div>'
          : '') +
        '<section class="pd-sec"><h3 class="pd-sec-h">正文</h3>' +
        '<div id="pd-text" class="pd-prose pd-prose--main"><span class="pd-loading">正在载入全文…</span></div></section>' +
        '<section id="pd-sec-note" class="pd-sec is-hidden"><h3 class="pd-sec-h">注释</h3>' +
        '<dl id="pd-note" class="pd-note"></dl></section>' +
        '<section id="pd-sec-trans" class="pd-sec is-hidden"><h3 class="pd-sec-h">译文</h3>' +
        '<div id="pd-trans" class="pd-prose"></div></section>' +
        '<section id="pd-sec-shangxi" class="pd-sec is-hidden"><h3 class="pd-sec-h">赏析</h3>' +
        '<div id="pd-shangxi" class="pd-prose"></div></section>' +
        '<p id="pd-empty" class="pd-empty is-hidden">本篇暂无注疏，仅存正文。</p>';

      const fill = (ok) => {
        const rec = ok && window.ATLAS_PROSE_BODY ? window.ATLAS_PROSE_BODY[row[0]] : null;
        if (!rec) {
          const box = this._id('pd-text');
          if (box) box.innerHTML = '<span class="pd-loading">正文暂缺</span>';
          return;
        }
        const textBox = this._id('pd-text');
        if (textBox) {
          textBox.innerHTML = (rec.p || []).map((p) => `<p>${richLine(p)}</p>`).join('');
        }
        this._pdFill({ r: rec.n || [], t: rec.t || [], s: rec.s || [] });
      };
      this._pdEnsureProseBody().then(fill).catch(() => fill(false));
    },

    _pdPaintText(poemIndex) {
      const box = this._id('pd-text');
      if (!box) return;
      const paint = () => {
        const lines = window.ATLAS_POETRY_LINES;
        const raw = lines && lines[poemIndex];
        if (!raw) {
          box.innerHTML = '<span class="pd-loading">正文暂缺</span>';
          return;
        }
        const chunk = splitLines(raw);
        const lineHTML =
          typeof this._poemLineHTML === 'function'
            ? (s) => this._poemLineHTML(s, this.__pdPinyin || null)
            : (s) => richLine(s);
        box.innerHTML = chunk.map((s) => `<p class="pd-line">${lineHTML(s)}</p>`).join('');
      };
      if (window.ATLAS_POETRY_LINES) {
        paint();
      } else if (typeof this._ensurePoetryLines === 'function') {
        this._ensurePoetryLines().then(paint);
      } else {
        paint();
      }
    },

    _pdPaintNotes(row) {
      const empty = this._id('pd-empty');
      const showEmpty = () => {
        if (empty) empty.classList.remove('is-hidden');
      };
      const poemId = row[0];
      this._pdEnsureIndex()
        .then((idx) => {
          if (!idx || !idx.map || idx.map[poemId] == null) {
            showEmpty();
            return null;
          }
          return this._pdEnsureChunk(idx.map[poemId]).then((ok) => {
            if (!ok) {
              showEmpty();
              return null;
            }
            const all = window.ATLAS_POETRY_NOTES || {};
            this._pdFill(all[poemId]);
            return true;
          });
        })
        .catch(() => showEmpty());
    },

    _pdFill(rec) {
      if (!rec) {
        const empty = this._id('pd-empty');
        if (empty) empty.classList.remove('is-hidden');
        return;
      }
      const notes = rec.r || [];
      const trans = rec.t || [];
      const shangxi = rec.s || [];

      if (notes.length) {
        const dl = this._id('pd-note');
        if (dl) {
          dl.innerHTML = notes
            .map((line) => {
              const t = noteTerm(line);
              return t.term
                ? `<dt class="pd-note-term">${esc(t.term)}</dt><dd class="pd-note-body">${esc(
                    t.body
                  )}</dd>`
                : `<dd class="pd-note-body pd-note-body--plain">${esc(t.body)}</dd>`;
            })
            .join('');
        }
        const sec = this._id('pd-sec-note');
        if (sec) sec.classList.remove('is-hidden');
      }

      if (trans.length) {
        const box = this._id('pd-trans');
        if (box) box.innerHTML = trans.map((p) => `<p>${esc(p)}</p>`).join('');
        const sec = this._id('pd-sec-trans');
        if (sec) sec.classList.remove('is-hidden');
      }

      if (shangxi.length) {
        const box = this._id('pd-shangxi');
        if (box) box.innerHTML = shangxi.map((p) => `<p>${esc(p)}</p>`).join('');
        const sec = this._id('pd-sec-shangxi');
        if (sec) sec.classList.remove('is-hidden');
      }

      const empty = this._id('pd-empty');
      if (empty) {
        if (notes.length || trans.length || shangxi.length) empty.classList.add('is-hidden');
        else empty.classList.remove('is-hidden');
      }
    },

    /* 朗读 / 注音：散文只给朗读（注音数据取自诗注疏的字词注，古文那套注疏结构不同） */
    _pdSyncTools(isProse) {
      const py = this._id('act-pd-pinyin');
      if (py) {
        py.classList.toggle('is-hidden', !!isProse);
        py.textContent = '注音';
      }
      const say = this._id('act-pd-speak');
      if (say) {
        say.textContent = '朗读';
        say.classList.remove('is-on');
      }
    },

    _pdSay(btn) {
      if (typeof this._speakText !== 'function') return;
      let text = '';
      if (this.__pdMode === 'prose') {
        const rows = (window.ATLAS_PROSE && window.ATLAS_PROSE.rows) || [];
        const row = rows[this.__pdIndex];
        const rec = row && window.ATLAS_PROSE_BODY ? window.ATLAS_PROSE_BODY[row[0]] : null;
        text = rec && rec.p ? rec.p.join('\n') : '';
      } else {
        text = (window.ATLAS_POETRY_LINES || [])[this.__pdIndex] || '';
      }
      if (!text) {
        if (typeof this._toastPoem === 'function') this._toastPoem('正文尚未载入');
        return;
      }
      this._speakText(text, btn);
    },

    _pdTogglePinyin(btn) {
      if (this.__pdMode === 'prose' || this.__pdIndex == null) return;
      if (this.__pdPinyin) {
        this.__pdPinyin = null;
        if (btn) btn.textContent = '注音';
        this._pdPaintText(this.__pdIndex);
        return;
      }
      const row = (window.ATLAS_POETRY.poems || [])[this.__pdIndex];
      const map =
        row && typeof this._poemPinyinMap === 'function' ? this._poemPinyinMap(row[0]) : null;
      if (!map || !map.size) {
        if (typeof this._toastPoem === 'function') this._toastPoem('本篇注疏未给注音');
        return;
      }
      this.__pdPinyin = map;
      if (btn) btn.textContent = '隐藏注音';
      this._pdPaintText(this.__pdIndex);
    },

    _bindPoemDetailUi() {
      const sheet = this._id('poem-detail');
      if (!sheet) return;
      const closeBtn = this._id('act-close-poem-detail');
      if (closeBtn && !closeBtn.__pdBound) {
        closeBtn.__pdBound = true;
        closeBtn.addEventListener('click', () => this.closePoemDetail());
      }
      const backBtn = this._id('act-pd-back');
      if (backBtn && !backBtn.__pdBound) {
        backBtn.__pdBound = true;
        backBtn.addEventListener('click', () => this.closePoemDetail());
      }
      const sayBtn = this._id('act-pd-speak');
      if (sayBtn && !sayBtn.__pdBound) {
        sayBtn.__pdBound = true;
        sayBtn.addEventListener('click', () => this._pdSay(sayBtn));
      }
      const pyBtn = this._id('act-pd-pinyin');
      if (pyBtn && !pyBtn.__pdBound) {
        pyBtn.__pdBound = true;
        pyBtn.addEventListener('click', () => this._pdTogglePinyin(pyBtn));
      }
      if (!this.__pdEscBound) {
        this.__pdEscBound = true;
        // 详情页在最上层：Esc 只关它，不再往下传给诗卡与侧栏
        document.addEventListener(
          'keydown',
          (e) => {
            if (e.key !== 'Escape' || !this.poemDetailOpen) return;
            e.preventDefault();
            e.stopPropagation();
            this.closePoemDetail();
          },
          true
        );
      }
    },
  };

  function install(Ctrl) {
    if (!Ctrl || !Ctrl.prototype || typeof Ctrl._extendPrototype !== 'function') return;
    Ctrl._extendPrototype(AtlasPoemDetailMixin);
    const proto = Ctrl.prototype;

    /* 诗卡底部补一个入口。包装而不是改写 _renderPoemCard：
     * 原有动作（追随行迹、此人全部作品）保持原样，新入口只在有注疏时出现。 */
    if (!proto.__pdBaseRender) {
      proto.__pdBaseRender = proto._renderPoemCard;
      proto._renderPoemCard = function (poemIndex) {
        proto.__pdBaseRender.call(this, poemIndex);
        this._pdAttachEntry(poemIndex);
      };
    }

    /* URL：详情页属于"当前在看什么"，与 view=chronicle 同级。
     * 用 poem=<索引> 而非诗名，索引与索引数据同批生成，短且不会撞名。 */
    if (!proto.__pdBaseUrlParams) {
      proto.__pdBaseUrlParams = proto._urlStateParams;
      proto._urlStateParams = function () {
        const p = proto.__pdBaseUrlParams.call(this);
        if (this.poemDetailOpen && this.__pdIndex != null) {
          const mode = this.__pdMode === 'prose' ? 'prose' : 'poem';
          p.set('view', mode);
          p.set(mode, String(this.__pdIndex));
        }
        return p;
      };
    }

    if (typeof document !== 'undefined') {
      const bind = () => {
        const app = window.atlasApp;
        if (!app || typeof app._bindPoemDetailUi !== 'function') return;
        app._bindPoemDetailUi();
        /* 本模块是懒加载的：第一次开卡时诗卡已经画完了，这里补一次入口，
         * 否则「第一张卡没有注 · 赏析，第二张才有」。 */
        const card = document.getElementById('poem-card');
        const open = card && !card.classList.contains('is-hidden');
        if (open && typeof app._pdAttachEntry === 'function' && typeof app.__lastPoemIndex === 'number') {
          app._pdAttachEntry(app.__lastPoemIndex);
        }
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
  const ready = window.HistoricalAtlasController;
  if (ready && typeof ready._extendPrototype === 'function') install(ready);
  else (window.__ATLAS_MIXINS = window.__ATLAS_MIXINS || []).push(install);
})();
