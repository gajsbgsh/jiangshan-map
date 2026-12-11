/**
 * Poetry Module (诗库接入：检索、诗卡、与人物行迹联动)
 *
 * Turns the atlas into a reader for the classical-poetry corpus built by
 * scripts/build_poetry.js, without touching the map's core: everything here is a mixin, so
 * js/app.js and js/atlas_search.js keep working unchanged if this file is dropped.
 *
 * Three entry points, all inside the existing quick-search box:
 *   - a poem title or line   -> opens the poem card
 *   - a poet name            -> "poet + works" row, then the work list
 *   - a famous line          -> the poem it belongs to
 *
 * Deliberately not done: guessing a poem's year or place of composition. The corpus has no such
 * fields, so the card only offers what the text itself supports:
 *   - "追随行迹" appears only when the poet is an exact name/alias match in PERSON_PROFILES
 *   - place words are sliced out of the title and verified against the gazetteer on click;
 *     a miss says so instead of falling back to a plausible-looking guess
 *
 * Lazy loading: the index (~1.1 MB) is fetched when the search box is first focused, the texts
 * (~0.85 MB) only when a poem card opens. Neither is in the first-paint budget.
 */
(function () {
  'use strict';

  // Bound at install time so this file may load before or after js/app.js.
  let HistoricalAtlasController = null;

  const INDEX_SRC = 'js/poetry_index.js';
  const LINES_SRC = 'js/poetry_lines.js';

  // 与 js/poetry_index.js 的 poems[i][4] 对应（构建时写入 types 字段，这里只做兜底）
  const FALLBACK_TYPES = [
    '五绝', '七绝', '五律', '七律', '五古', '七古',
    '绝句', '古体', '词', '曲', '文', '其他',
  ];

  // 诗题里的行旅/题咏动词，切地名时先剥掉
  const TITLE_LEAD =
    /^(?:登|题|望|过|游|宿|送|别|赠|寄|和|读|观|咏|至|入|出|经|行|早发|夜泊|晓出|独坐|自|赋得|奉命|陪|同|酬|哭|悼|忆|怀|梦)+/;
  // 地名候选的分隔符
  const TITLE_SPLIT = /[送之至过登临游宿别赠寄和读观咏忆怀梦·，,、。；;：:\s（）()「」]+/;

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /* 校勘异文夹注：「（攀援 一作：攀缘）」「（惟 通：唯）」。源库把它排在句末标点
   * 之后，切行时容易落到下一行行首——所以要既能识别，也能把它搬回上行末尾。 */
  const VARIANT_SRC = '[（(][^（）()]{0,60}(?:一作|通)[：:][^（）()]{0,120}[）)]';
  const VARIANT_ALL = new RegExp(VARIANT_SRC, 'g');
  const VARIANT_HEAD = new RegExp('^' + VARIANT_SRC);

  /* 注音只取本篇注疏里写过的「字词（pīn yīn）」——诗库 1837 首有注疏，698 首带注音。
   * 不做全局字典：「华」在《长歌行》读 huā、在《山行》读 huá，一张全局表必然注错。
   * 音节数等于字数就逐字对齐；只给一个音而词有多字时，按注疏惯例算在末字上
   * （「机杼（zhù）」「货恶（wù）」「讲信修睦（mù）」）。 */
  const PINYIN_RE = /([\u4e00-\u9fa5]{1,4})[（(]([a-zA-Z\u00c0-\u024f\u0300-\u036f\s]{1,24})[）)]/g;
  const PY_SHAPE = /^[a-zA-Z\u00c0-\u024f\u0300-\u036f\s]+$/;
  const PY_LETTER = /[a-z\u0100-\u024f\u01ce]/i;

  function pinyinRuby(text, map) {
    const s = String(text == null ? '' : text);
    let out = '';
    for (let i = 0; i < s.length; i += 1) {
      const ch = s[i];
      const py = map && map.get(ch);
      out += py ? `<ruby>${esc(ch)}<rt>${esc(py)}</rt></ruby>` : esc(ch);
    }
    return out;
  }

  class AtlasPoetryMixin {
    /* ------------------------------------------------------------------ 数据 */

    _poetryUrl(src, datasetKey) {
      return typeof this._lazyAssetUrl === 'function'
        ? this._lazyAssetUrl(src, datasetKey || 'vPoetry')
        : src;
    }

    _ensurePoetry() {
      if (window.ATLAS_POETRY) return Promise.resolve(window.ATLAS_POETRY);
      if (!this._poetryPromise) {
        this._poetryPromise = Promise.resolve(this._loadScriptOnce(this._poetryUrl(INDEX_SRC)))
          .then(() => {
            const data = window.ATLAS_POETRY || null;
            if (!data) this._poetryPromise = null;
            return data;
          });
      }
      return this._poetryPromise;
    }

    _ensurePoetryLines() {
      if (window.ATLAS_POETRY_LINES) return Promise.resolve(window.ATLAS_POETRY_LINES);
      if (!this._poetryLinesPromise) {
        this._poetryLinesPromise = Promise.resolve(
          this._loadScriptOnce(this._poetryUrl(LINES_SRC, 'vPoetryLines'))
        ).then(() => {
          const lines = window.ATLAS_POETRY_LINES || null;
          if (!lines) this._poetryLinesPromise = null;
          return lines;
        });
      }
      return this._poetryLinesPromise;
    }

    /* 诗库在首次聚焦搜索框时预取；到达时若搜索框仍在使用，主动刷新一次下拉 */
    _warmPoetry() {
      if (this._poetryWarmed) return;
      this._poetryWarmed = true;
      // 古文的目录只有 21KB，和诗库索引一起取；正文仍留到点开时
      this._ensureProse();
      this._ensurePoetry().then((data) => {
        if (!data) return;
        const inp =
          (typeof this._id === 'function' && this._id('inp-map-search')) ||
          document.getElementById('inp-map-search');
        if (inp && document.activeElement === inp && inp.value.trim()) {
          inp.dispatchEvent(new Event('input', { bubbles: true }));
        }
      });
    }

    /* 从标题切出词牌名，且必须在索引的 cipai 表里 */
    _poemCipai(title) {
      const data = window.ATLAS_POETRY;
      if (!data || !Array.isArray(data.cipai)) return '';
      const at = String(title || '').indexOf('·');
      if (at <= 0) return '';
      const name = String(title).slice(0, at).trim();
      const hit = data.cipai.find((x) => x[0] === name);
      return hit ? name : '';
    }

    _poetryTypes() {
      const data = window.ATLAS_POETRY;
      return (data && Array.isArray(data.types) && data.types.length ? data.types : FALLBACK_TYPES);
    }

    /* ---------------------------------------------------------------- 检索 */

    /* 返回 { poems: [...], authors: [...], sentences: [...] }，按相关度截断。
     * 只做字面匹配：标题 / 作者 / 首句 / 名句。诗库没有年份与地点，这里也不编。 */
    _poetryMatch(rawQuery, budget) {
      const data = window.ATLAS_POETRY;
      if (!data) return null;
      const q = String(rawQuery || '').trim();
      if (!q) return null;
      const limit = budget || 6;

      const poems = [];
      const authorHits = new Map();
      let authorExact = null;

      for (let i = 0; i < data.poems.length; i += 1) {
        const row = data.poems[i];
        const title = row[1];
        const author = row[2];
        let score = 0;
        if (title === q) score = 100;
        else if (title.indexOf(q) === 0) score = 92;
        else if (author === q) score = 88; // 搜诗人，先给本人的作品
        else if (title.indexOf(q) > 0) score = 84;
        else if (row[5] && row[5].indexOf(q) >= 0) score = 70;
        else if (row[7] && row[7][0] === q) score = 64; // 诗中提及此地
        if (!score) continue;
        if (author === q) {
          if (authorExact === null) authorExact = author;
          authorHits.set(author, (authorHits.get(author) || 0) + 1);
        }
        poems.push({ i, score });
      }

      // 输入诗人名时，作品太多会把地名/人物结果挤下去，只留代表作，其余走 "作者" 聚合行
      const cap = authorExact ? 3 : limit;
      poems.sort((a, b) => b.score - a.score || a.i - b.i);
      const picked = poems.slice(0, cap);

      const sentences = [];
      const sents = data.sentences || [];
      for (let i = 0; i < sents.length && sentences.length < 3; i += 1) {
        if (sents[i][0].indexOf(q) >= 0) sentences.push({ i, score: 66 });
      }

      const authors = [];
      if (authorExact) {
        const poet = this._poetEntry(authorExact);
        authors.push({
          name: authorExact,
          count: authorHits.get(authorExact) || 0,
          total: poet ? poet[2] : 0,
          dynasty: poet ? poet[1] : '',
          personKey: poet && poet[3] ? poet[3] : null,
        });
      }

      return { poems: picked, authors, sentences, authorExact };
    }

    _poetEntry(name) {
      const data = window.ATLAS_POETRY;
      if (!data || !name) return null;
      if (!this._poetMap) {
        this._poetMap = new Map();
        for (const p of data.poets || []) this._poetMap.set(p[0], p);
      }
      return this._poetMap.get(name) || null;
    }

    /* 快搜渲染器对 item.dynasty 调 dynastyBadge()，它要的是朝代对象而不是字符串，
     * 这里补一层包装，避免结果行出现 "undefined · 诗" */
    _poetryDynasty(name) {
      return name ? { badge: name, title: name } : null;
    }

    _poetryResultItem(hit) {
      const data = window.ATLAS_POETRY;
      const row = data.poems[hit.i];
      /* 不显示体裁：诗库的 type 是启发式推断，抽样 20 首错 16 首
       * （《将进酒》标词、《绝句》标五律）。作者、朝代、编年是可靠的，只显示这些。 */
      const meta = row[8] || null;
      const conf = meta && meta.conf;
      const span = meta && Array.isArray(meta.span) ? meta.span : null;
      const tail = span && meta.eraLabel
        ? meta.eraLabel + '（' + span[0] + '—' + span[1] + '）'
        : row[6]
        ? (conf === 'circa' ? '约 ' : '') + row[6] + ' 年' + (conf === 'disputed' ? '（存疑）' : '')
        : '';
      const parts = [row[2]];
      if (row[3]) parts.push(row[3]);
      if (tail) parts.push(tail);
      return {
        kind: 'poem',
        titleZh: row[1],
        titleEn: row[1],
        subZh: parts.join(' · '),
        subEn: [row[2], row[3], tail].filter(Boolean).join(' · '),
        dynasty: this._poetryDynasty(row[3]),
        bucket: 'poem',
        poemIndex: hit.i,
        score: hit.score,
      };
    }

    _poetryAuthorItem(author) {
      const label = this.locale === 'en' ? 'Poet' : '诗人';
      const works = author.total || author.count;
      return {
        kind: 'poem_author',
        titleZh: author.name,
        titleEn: author.name,
        subZh: [label, author.dynasty, works + ' 首'].filter(Boolean).join(' · '),
        subEn: [label, author.dynasty, works + ' poems'].filter(Boolean).join(' · '),
        dynasty: this._poetryDynasty(author.dynasty),
        bucket: 'poem',
        authorName: author.name,
        personKey: author.personKey,
        score: 74,
      };
    }

    _poetrySentenceItem(hit) {
      const data = window.ATLAS_POETRY;
      const row = data.sentences[hit.i];
      const poem = this._findPoemByTitleAuthor(row[1], row[2]);
      return {
        kind: 'poem',
        titleZh: row[0],
        titleEn: row[0],
        subZh: [row[2], row[1] ? '《' + row[1] + '》' : ''].filter(Boolean).join(' · '),
        subEn: [row[2], row[1] ? 'from ' + row[1] : ''].filter(Boolean).join(' · '),
        dynasty: this._poetryDynasty(row[3]),
        bucket: 'poem',
        poemIndex: poem,
        score: hit.score,
      };
    }

    _findPoemByTitleAuthor(title, author) {
      const data = window.ATLAS_POETRY;
      if (!data || !title) return -1;
      if (!this._poemLookup) {
        this._poemLookup = new Map();
        data.poems.forEach((row, i) => {
          const k = row[1] + '\u0000' + row[2];
          if (!this._poemLookup.has(k)) this._poemLookup.set(k, i);
        });
      }
      const k = title + '\u0000' + author;
      if (this._poemLookup.has(k)) return this._poemLookup.get(k);
      // 名句的 from 常只写书名号内的题名，作者可能缺失或写作「佚名」
      for (let i = 0; i < data.poems.length; i += 1) {
        if (data.poems[i][1] === title) return i;
      }
      return -1;
    }

    /* ------------------------------------------------------- 包装快搜与选中 */

    /* app.js 的原实现由 install() 保存为 __poetryBaseQuery；这里只做追加，
     * 地名、人物、纪年的排序权重不受影响（诗歌统一排在它们之后）。 */
    /* ---------------------------------------------------------------- 古文 */

    /* 古文索引只有 21KB，和诗库索引一起取；正文（718KB）留到点开那一篇时再取。 */
    _ensureProse() {
      if (window.ATLAS_PROSE) return Promise.resolve(window.ATLAS_PROSE);
      if (!this.__prosePromise) {
        this.__prosePromise = this._loadScriptOnce(this._poetryUrl('js/prose_index.js', 'vProse'))
          .then(() => window.ATLAS_PROSE || null)
          .catch(() => null);
      }
      return this.__prosePromise;
    }

    /* 行 = [id, 题, 作者, 朝代, 首句, 字数, 诗库行号, 年, 地, 置信度] */
    _proseMatches(rawQuery, limit) {
      const data = window.ATLAS_PROSE;
      const q = String(rawQuery || '').trim();
      if (!data || !data.rows || !q) return [];
      const out = [];
      for (let i = 0; i < data.rows.length; i += 1) {
        const row = data.rows[i];
        const title = row[1];
        const author = row[2];
        let score = 0;
        if (title === q) score = 100;
        else if (title.indexOf(q) === 0) score = 92;
        else if (title.indexOf(q) > 0) score = 84;
        else if (author === q) score = 76;
        else if (row[4] && row[4].indexOf(q) >= 0) score = 68;
        if (!score) continue;
        out.push({ i, score });
      }
      out.sort((a, b) => b.score - a.score || a.i - b.i);
      return out.slice(0, limit || 4);
    }

    _proseResultItem(hit) {
      const row = window.ATLAS_PROSE.rows[hit.i];
      const parts = [row[2]];
      if (row[3]) parts.push(row[3]);
      if (row[5]) parts.push(row[5] + ' 字');
      return {
        kind: 'prose',
        titleZh: row[1],
        titleEn: row[1],
        subZh: parts.join(' · '),
        subEn: [row[2], row[3]].filter(Boolean).join(' · '),
        dynasty: this._poetryDynasty(row[3]),
        bucket: 'prose',
        proseIndex: hit.i,
        score: hit.score,
      };
    }

    _queryQuickSearch(rawQuery) {
      const base = this.__poetryBaseQuery.call(this, rawQuery);
      const data = window.ATLAS_POETRY;
      if (!data) {
        this._warmPoetry();
        return base;
      }
      let hit = null;
      try {
        hit = this._poetryMatch(rawQuery, 6);
      } catch (err) {
        hit = null;
      }
      if (!hit || (!hit.poems.length && !hit.authors.length && !hit.sentences.length)) {
        return base;
      }
      const extra = [];
      for (const a of hit.authors) extra.push(this._poetryAuthorItem(a));
      /* 古文排在诗词之前：同一题名既是「文」又有诗库条目时，读整篇比读卡片更合适，
       * 所以古文优先，且把重复的诗库条目剔掉（下面按题名+作者去重时一并处理）。 */
      const proseHits = this._proseMatches(rawQuery, 4);
      const proseKeys = new Set();
      for (const ph of proseHits) {
        const prow = window.ATLAS_PROSE.rows[ph.i];
        proseKeys.add(prow[1] + '\u0000' + prow[2]);
        extra.push(this._proseResultItem(ph));
      }
      for (const p of hit.poems) {
        const row = data.poems[p.i];
        if (row && proseKeys.has(row[1] + '\u0000' + row[2])) continue;
        extra.push(this._poetryResultItem(p));
      }
      for (const s of hit.sentences) {
        const item = this._poetrySentenceItem(s);
        if (item.poemIndex >= 0) extra.push(item);
      }
      // 诗库里有同名同作者的重复条目（如《六月二十日夜渡海》两条），按题名+作者去重
      const seen = new Set();
      const merged = base.concat(
        extra.filter((item) => {
          if (item.kind !== 'poem' || item.poemIndex < 0) return true;
          const row = data.poems[item.poemIndex];
          const key = row ? row[1] + '\u0000' + row[2] : 'i' + item.poemIndex;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        })
      );
      return merged;
    }

    _selectSearchResult(item) {
      if (item && item.kind === 'prose') {
        /* 详情模块是懒加载的：第一次点古文时它可能还没到，等它装好再开。
         * 不这么写就会「点了没反应」—— composer 里最容易漏的一步。 */
        const open = () => {
          if (typeof this.openProseDetail === 'function') this.openProseDetail(item.proseIndex);
        };
        if (typeof this.openProseDetail === 'function') open();
        else this._ensurePoemDetailModule().then(open);
        return;
      }
      if (item && item.kind === 'poem') {
        if (item.poemIndex >= 0) this.openPoemCard(item.poemIndex);
        return;
      }
      if (item && item.kind === 'poem_author') {
        this.openPoetWorks(item.authorName);
        return;
      }
      return this.__poetryBaseSelect.call(this, item);
    }

    /* --------------------------------------------------------------- 诗卡 */

    _poemCardEl() {
      return document.getElementById('poem-card');
    }

    _closeGenealogyForPoem() {
      const card = document.getElementById('genealogy-card');
      if (!card || card.classList.contains('is-hidden')) return;
      const btn = document.getElementById('act-close-genealogy');
      if (btn) btn.click();
      else card.classList.add('is-hidden');
    }

    openPoemCard(poemIndex) {
      const data = window.ATLAS_POETRY;
      if (!data || !data.poems[poemIndex]) return;
      const card = this._poemCardEl();
      if (!card) return;
      this._closeGenealogyForPoem();
      this._poemCurrent = { mode: 'poem', index: poemIndex };
      this._renderPoemCard(poemIndex);
      card.classList.remove('is-hidden');
      this._ensurePoetryLines().then(() => {
        if (this._poemCurrent && this._poemCurrent.mode === 'poem' &&
            this._poemCurrent.index === poemIndex) {
          this._paintPoemText(poemIndex);
        }
      });
    }

    openPoetWorks(authorName) {
      const data = window.ATLAS_POETRY;
      const poet = this._poetEntry(authorName);
      if (!data || !poet) return;
      const card = this._poemCardEl();
      if (!card) return;
      this._closeGenealogyForPoem();
      this._poemCurrent = { mode: 'poet', name: authorName };

      const title = this._poemTitleEl();
      if (title) title.textContent = authorName;
      this._setText('poem-sub', [poet[1], poet[2] + ' 首'].filter(Boolean).join(' · '));
      this._setText('poem-kicker', this.locale === 'en' ? 'POETRY · WORKS' : this._zh('诗库 · 诗人作品'));

      const body = this._poemBodyEl();
      if (!body) return;
      const rows = [];
      data.poems.forEach((row, i) => {
        if (row[2] === authorName) rows.push(i);
      });
      body.innerHTML =
        '<ol class="poem-work-list">' +
        rows
          .map((i) => {
            const row = data.poems[i];
            return (
              `<li><button type="button" class="poem-work" data-poem-index="${i}">` +
              `<span class="poem-work-title">${esc(row[1])}</span>` +
              (row[6] ? `<span class="poem-work-type">${esc(row[6] + ' 年')}</span>` : '') +
              `</button></li>`
            );
          })
          .join('') +
        '</ol>';
      const links = document.getElementById('poem-links');
      if (links) {
        links.innerHTML = '';
        if (poet[3]) links.appendChild(this._poemAction('追随行迹', 'Follow the journey', () => {
          this._openPerson(poet[3]);
        }));
      }
      card.classList.remove('is-hidden');
      body.scrollTop = 0;
      this._bindPoemWorkList(body);
    }

    _bindPoemWorkList(body) {
      if (!body || body.__poemBound) return;
      body.__poemBound = true;
      body.addEventListener('click', (e) => {
        const btn = e.target && e.target.closest ? e.target.closest('[data-poem-index]') : null;
        if (!btn) return;
        e.preventDefault();
        this.openPoemCard(Number(btn.dataset.poemIndex));
      });
    }

    _renderPoemCard(poemIndex) {
      const data = window.ATLAS_POETRY;
      this.__poemPinyin = null;
      const row = data.poems[poemIndex];
      const title = this._poemTitleEl();
      if (title) title.textContent = row[1];
      this._setText('poem-kicker', this.locale === 'en' ? 'POETRY · VERSE' : this._zh('诗库 · 名篇'));
      /* 副标题：作者 · 朝代 · 词牌。词牌只在标题「牌名·题目」且牌名确在词牌表里时显示，
       * 不做推断；体裁（五律/七绝…）仍不上主标题行。 */
      const parts = [row[2], row[3]].filter(Boolean);
      const cp = this._poemCipai(row[1]);
      if (cp) parts.push(cp);
      this._setText('poem-sub', parts.join(' · '));

      const body = this._poemBodyEl();
      if (!body) return;
      body.innerHTML =
        this._poemMetaHtml(row) +
        '<div id="poem-text" class="poem-text"><span class="poem-loading">' +
        esc(this.locale === 'en' ? 'Loading text…' : this._zh('正在载入正文…')) +
        '</span></div>' +
        '<div id="poem-place" class="poem-place is-hidden"></div>';
      this._bindPoemGeo(row);
      // 卡片上已有可点的地名时，提前把 atlasAPI 取回来，免得第一次点击要等它懒加载
      if (row[7] && typeof this._ensureApi === 'function') this._ensureApi();

      const links = document.getElementById('poem-links');
      if (links) {
        links.innerHTML = '';
        const poet = this._poetEntry(row[2]);
        if (poet && poet[3]) {
          links.appendChild(
            this._poemAction('追随行迹', 'Follow the journey', () => this._openPerson(poet[3]))
          );
        }
        if (poet) {
          links.appendChild(
            this._poemAction('此人全部作品', 'All works', () => this.openPoetWorks(row[2]))
          );
        }
        const speakBtn = this._poemAction('朗读', 'Read aloud', () => {
          this._speakText((window.ATLAS_POETRY_LINES || [])[poemIndex], speakBtn);
        });
        links.appendChild(speakBtn);
        const pyBtn = this._poemAction('注音', 'Pinyin', () =>
          this._poemTogglePinyin(poemIndex, pyBtn)
        );
        links.appendChild(pyBtn);
      }
      body.scrollTop = 0;
      this._paintPoemPlaces(row);

      /* 从搜索结果点开后，快搜层其实还挂着，要等下一次点击才真正收起；
       * 收起时底部「史志」横条出现、地图高度变化，诗卡随之上移，
       * 于是「打开诗卡后的第一次点击」总是落空（既有按钮同样受影响）。
       * 在开卡时就把它收掉：布局一次落定，用户点哪儿都算数。 */
      if (typeof this._closeQuickSearch === 'function') this._closeQuickSearch();

      // 详情页模块不写 <script>：只在真的要用时取，不占首屏同步脚本预算
      this.__lastPoemIndex = poemIndex;
      this._ensurePoemDetailModule();
    }

    /* 详情页（注释/译文/赏析）按需加载。模块装好后自己会把入口补到卡片上，
     * 所以第一次开卡时按钮会晚几十毫秒出现，不影响正文。 */
    _ensurePoemDetailModule() {
      if (this.__pdModulePromise) return this.__pdModulePromise;
      this.__pdModulePromise = this._loadScriptOnce(
        this._poetryUrl('js/atlas_poem_detail.js', 'vPoemDetail')
      );
      return this.__pdModulePromise;
    }

    /* 正文按句读切行：句号/问号/叹号断行，逗号留在行内 */
    _paintPoemText(poemIndex) {
      const lines = window.ATLAS_POETRY_LINES;
      const data = window.ATLAS_POETRY;
      const box = document.getElementById('poem-text');
      if (!box || !lines || !data) return;
      const raw = lines[poemIndex];
      if (!raw) {
        box.innerHTML =
          '<span class="poem-loading">' +
          esc(this.locale === 'en' ? 'Text unavailable' : this._zh('正文暂缺')) +
          '</span>';
        return;
      }
      const chunk = this._poemSplitLines(raw);
      const py = this.__poemPinyin || null;
      box.innerHTML = chunk
        .map((s) => `<p class="poem-line">${this._poemLineHTML(s, py)}</p>`)
        .join('');
    }

    /* ------------------------------------------------------------ 朗读 / 注音 */

    /* 朗读交给系统语音（zh-CN）：不引第三方库，不占首屏预算。
     * 读的是去掉夹注的正文——「（不足贵 一作：何足贵）」念出来会打断节奏。 */
    _speakText(text, btn) {
      const synth = typeof window !== 'undefined' ? window.speechSynthesis : null;
      if (!synth || typeof window.SpeechSynthesisUtterance !== 'function') {
        this._toastPoem(this.locale === 'en' ? 'Speech is not supported' : this._zh('此浏览器不支持朗读'));
        return;
      }
      const idle = () => {
        if (!btn) return;
        btn.textContent = btn.getAttribute('data-label') || btn.textContent;
        btn.classList.remove('is-on');
      };
      if (synth.speaking || synth.pending) {
        synth.cancel();
        idle();
        return;
      }
      const t = String(text == null ? '' : text).replace(VARIANT_ALL, '').replace(/\s+/g, '');
      if (!t) return;
      const u = new window.SpeechSynthesisUtterance(t);
      u.lang = 'zh-CN';
      u.rate = 0.92;
      u.onend = idle;
      u.onerror = idle;
      if (btn) {
        btn.setAttribute('data-label', btn.textContent);
        btn.textContent = this.locale === 'en' ? 'Stop' : this._zh('停止');
        btn.classList.add('is-on');
      }
      synth.speak(u);
    }

    /* 本篇注疏里的「字词（pīn yīn）」→ 字到音；没有就返回空 Map，不猜 */
    _poemPinyinMap(id) {
      const all = window.ATLAS_POETRY_NOTES;
      const rec = all && all[id];
      const map = new Map();
      for (const line of (rec && rec.r) || []) {
        PINYIN_RE.lastIndex = 0;
        let m;
        while ((m = PINYIN_RE.exec(line))) {
          const word = m[1];
          const py = m[2].trim();
          if (!PY_SHAPE.test(py) || !PY_LETTER.test(py)) continue;
          const syl = py.split(/\s+/).filter(Boolean);
          if (syl.length === word.length) {
            for (let i = 0; i < word.length; i += 1) {
              if (!map.has(word[i])) map.set(word[i], syl[i]);
            }
          } else if (syl.length === 1 && !map.has(word[word.length - 1])) {
            map.set(word[word.length - 1], syl[0]);
          }
        }
      }
      return map;
    }

    /* 注音开关：首次要点开时取本篇所在注疏分块，与详情页共用同一份缓存 */
    _poemTogglePinyin(poemIndex, btn) {
      const row = window.ATLAS_POETRY && window.ATLAS_POETRY.poems[poemIndex];
      if (!row) return;
      const off = this.locale === 'en' ? 'Pinyin' : this._zh('注音');
      if (this.__poemPinyin) {
        this.__poemPinyin = null;
        if (btn) btn.textContent = off;
        this._paintPoemText(poemIndex);
        return;
      }
      const id = row[0];
      const say = (msg) => this._toastPoem(this.locale === 'en' ? msg[1] : this._zh(msg[0]));
      const apply = () => {
        const map = this._poemPinyinMap(id);
        if (!map.size) {
          say(['本篇注疏未给注音', 'No pinyin in these notes']);
          return;
        }
        this.__poemPinyin = map;
        if (btn) btn.textContent = this.locale === 'en' ? 'Hide' : this._zh('隐藏注音');
        this._paintPoemText(poemIndex);
      };
      if (window.ATLAS_POETRY_NOTES && window.ATLAS_POETRY_NOTES[id]) {
        apply();
        return;
      }
      const mod =
        typeof this._pdEnsureIndex === 'function'
          ? Promise.resolve(true)
          : typeof this._ensurePoemDetailModule === 'function'
          ? this._ensurePoemDetailModule().then(() => typeof this._pdEnsureIndex === 'function')
          : Promise.resolve(false);
      mod
        .then((ok) => (ok ? this._pdEnsureIndex() : null))
        .then((idx) => {
          const ci = idx && idx.map ? idx.map[id] : null;
          if (ci == null) {
            say(['此篇无注疏', 'No annotated note for this poem']);
            return null;
          }
          return typeof this._pdEnsureChunk === 'function' ? this._pdEnsureChunk(ci) : null;
        })
        .then((ok) => {
          if (ok) apply();
        });
    }

    /* 按句读切行：句号/问号/叹号/分号断行，逗号留在行内。
     * 括号里的分号不算句末——「（不足贵 一作：何足贵；不复醒 一作：…）」
     * 若被劈成两行，异文夹注就散了，正文也会从行首接着读。
     * 切完再把落在行首的夹注搬回上一行末尾：它校的是上一句，
     * 留在下一行行首会被误读成下一句的注。 */
    _poemSplitLines(raw) {
      const s = String(raw == null ? '' : raw);
      const out = [];
      let buf = '';
      let depth = 0;
      for (let i = 0; i < s.length; i += 1) {
        const ch = s[i];
        if (ch === '（' || ch === '(') depth += 1;
        buf += ch;
        if (ch === '）' || ch === ')') {
          depth = Math.max(0, depth - 1);
        } else if (depth === 0 && '。！？；'.indexOf(ch) >= 0) {
          const t = buf.trim();
          if (t) out.push(t);
          buf = '';
        }
      }
      const tail = buf.trim();
      if (tail) out.push(tail);
      for (let i = out.length - 1; i > 0; i -= 1) {
        const m = out[i].match(VARIANT_HEAD);
        if (!m) continue;
        out[i - 1] += m[0];
        out[i] = out[i].slice(m[0].length).trim();
        if (!out[i]) out.splice(i, 1);
      }
      return out.length ? out : [s];
    }

    /* 正文里的「（攀援 一作：攀缘）」是校勘异文：删掉丢信息，同排打断节奏，
     * 缩成小号灰字留在原处。与详情页共用同一规则。
     * pinyin 给了就逐字包 ruby——异文段不注音，它本来就不是诗句。 */
    _poemLineHTML(text, pinyin) {
      const s = String(text == null ? '' : text);
      const body = (t) => (pinyin ? pinyinRuby(t, pinyin) : esc(t));
      let out = '';
      let last = 0;
      let m;
      VARIANT_ALL.lastIndex = 0;
      while ((m = VARIANT_ALL.exec(s))) {
        out += body(s.slice(last, m.index));
        out += `<span class="pd-var pd-var--block">${esc(m[0])}</span>`;
        last = m.index + m[0].length;
      }
      out += body(s.slice(last));
      return out;
    }

    _poemRichLine(text) {
      return this._poemLineHTML(text, null);
    }

    /* 诗题里能切出的地名片段：只做文本切片，不去猜写作地。
     * 点击后才向地名索引求证，查不到就明说查不到。 */
    _paintPoemPlaces(row) {
      const box = document.getElementById('poem-place');
      if (!box) return;
      // 数据里已经有地名（meta 行），不再拿题面切分出来的候选去凑
      if (row && row[7]) {
        box.classList.add('is-hidden');
        box.innerHTML = '';
        return;
      }
      const words = this._poemPlaceWords(row[1], row[2]);
      if (!words.length) {
        box.classList.add('is-hidden');
        return;
      }
      box.classList.remove('is-hidden');
      box.innerHTML =
        `<span class="poem-place-label">${esc(
          this.locale === 'en' ? 'Places named in the title' : this._zh('题中地名')
        )}</span>` +
        words
          .map(
            (w) =>
              `<button type="button" class="poem-place-chip" data-place="${esc(w)}">${esc(w)}</button>`
          )
          .join('');
      box.querySelectorAll('[data-place]').forEach((btn) => {
        btn.addEventListener('click', () => this._openPoemPlace(btn.dataset.place));
      });
    }

    /* 年份与地名只有两种来源：作者本人的行迹站点（作于此地）与诗题里出现的地名（诗中提及）。
     * 数据里用 place[4] 区分，文案也跟着区分，不把「诗中提及」说成「作于此地」。 */
    _poemMetaHtml(row) {
      const year = row[6];
      const place = row[7];
      const meta = row[8] || null;
      const conf = meta && meta.conf;
      const parts = [];

      const span = meta && Array.isArray(meta.span) ? meta.span : null;
      if (span && meta.eraLabel) {
        // 只到年代的诗：写「天宝初年（742—744）」，不给一个具体年冒充精确
        parts.push(
          `<span class="poem-year poem-year--era">${esc(
            meta.eraLabel + '（' + span[0] + '—' + span[1] + '）'
          )}</span>`
        );
      } else if (year) {
        const label = (conf === 'circa' ? '约 ' : '') + year + ' 年' +
          (conf === 'disputed' ? '（存疑）' : '');
        parts.push(`<span class="poem-year">${esc(label)}</span>`);
      } else if (conf === 'disputed') {
        // 连年份都定不下来（如《将进酒》734/736/752 三说）：说存疑，不说待考——
        // 待考是「没人查过」，存疑是「查过，说法不一」，两件事不一样
        parts.push(
          `<span class="poem-year poem-year--soft">${esc(
            this.locale === 'en' ? 'Date disputed' : this._zh('作年存疑')
          )}</span>`
        );
      } else {
        // 没有可靠系年时明说待考，不用朝代或生卒年凑一个看起来精确的数字
        parts.push(
          `<span class="poem-year poem-year--soft">${esc(
            this.locale === 'en' ? 'Date unknown' : this._zh('创作时地待考')
          )}</span>`
        );
      }

      if (place && place[0]) {
        const name = place[0];
        const modern = place[3] || '';
        const suffix = modern && modern !== name ? ' · ' + modern : '';
        /* 带上坐标：同名异地不能只按名字定位。唐「江州」在九江，而站点地名表里的
         * 「江州」是重庆江北；「南京」在北宋是商丘。有坐标时 locate() 优先用坐标。 */
        const lng = Number.isFinite(place[1]) ? place[1] : '';
        const lat = Number.isFinite(place[2]) ? place[2] : '';
        parts.push(
          `<button type="button" class="poem-geo" data-geo-name="${esc(name)}" data-geo-year="${
            year || (span ? Math.round((span[0] + span[1]) / 2) : '')
          }" data-geo-lng="${lng}" data-geo-lat="${lat}" title="${esc(
            this.locale === 'en' ? 'Open in the atlas' : this._zh('在舆图中打开')
          )}">` + `${esc(name + suffix)}</button>`
        );
      }

      let note = '';
      if (meta && meta.route) {
        const r = meta.route;
        // 同地不同时：诗作于 767 年，路线节点记的是 766 年夔州，两者要分开说
        note = span
          ? `行迹 ${r.stopYear} 年曾驻 ${r.stopPlace}`
          : r.stopYear === year
            ? `与行迹「${r.stopYear} 年 ${r.stopPlace}」同站`
            : `行迹 ${r.stopYear} 年曾驻 ${r.stopPlace}`;
      }

      /* 依据不能只藏在折叠块里：默认收起等于没有（上一版就是这样，用户以为依据被删了）。
       * 这里始终先给一行可见的来源摘要，全文再按需展开。 */
      let source = '';
      let basis = '';
      if (meta && meta.basis) {
        source =
          `<div class="poem-source"><span class="poem-source-label">${esc(
            this.locale === 'en' ? 'Basis' : this._zh('依据')
          )}</span>${esc(this._poemSourceSummary(meta.basis))}</div>`;
        basis =
          `<details class="poem-basis"><summary>${esc(
            this.locale === 'en' ? 'Full note' : this._zh('全文')
          )}</summary><p>${esc(meta.basis)}</p></details>`;
      }

      if (!parts.length) return '';
      /* 同期史事：年份 ±2 年内的里程碑，点开直接跳到地图上的那个事件。
       * 只做「那几年发生了什么」的提示，不改诗本身的系年。 */
      let same = '';
      if (meta && Array.isArray(meta.sameEvents) && meta.sameEvents.length) {
        same =
          '<div class="poem-same"><span class="poem-source-label">' +
          esc(this.locale === 'en' ? 'Same years' : this._zh('同期史事')) +
          '</span>' +
          meta.sameEvents
            .map(
              (e) =>
                '<button type="button" class="poem-same-btn" data-same-d="' +
                esc(e.d) +
                '" data-same-y="' +
                Number(e.y) +
                '" title="' +
                esc(this.locale === 'en' ? 'Open this event on the map' : this._zh('在舆图上打开此事')) +
                '">' +
                esc(e.h) +
                '</button>'
            )
            .join('') +
          '</div>';
      }
      return (
        '<div class="poem-meta">' + parts.join('<span class="poem-meta-dot">·</span>') + '</div>' +
        (note ? `<div class="poem-note">${esc(note)}</div>` : '') +
        same +
        source +
        basis
      );
    }

    /* 从考据文字里挑出书名，做一行摘要：据《杜诗详注》《中国历代文学作品选》
     * 没有书名号就截取开头，保证这一行永远有内容。 */
    _poemSourceSummary(basis) {
      const books = [];
      const re = /《([^》]{2,20})》/g;
      let m;
      while ((m = re.exec(basis))) {
        if (books.indexOf(m[1]) < 0) books.push(m[1]);
      }
      if (books.length) {
        const shown = books.slice(0, 3).join('》《');
        return '《' + shown + '》' + (books.length > 3 ? ' 等' : '');
      }
      /* 没有书名号时，取第一个分句做摘要。整段照抄会与下方「全文」重复，
       * 截断在「，」之后也更像一句提要而不是被切断的半句。 */
      const flat = basis.replace(/[。；]$/, '');
      const clause = flat.split(/[。；]/)[0] || flat;
      const cut = clause.length > 24 ? clause.slice(0, 24) + '…' : clause;
      return cut;
    }

    _bindPoemGeo(row) {
      const btn = document.querySelector('#poem-card [data-geo-name]');
      if (!btn) return;
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        const y = btn.dataset.geoYear ? Number(btn.dataset.geoYear) : this.year;
        const lng = btn.dataset.geoLng === '' ? undefined : Number(btn.dataset.geoLng);
        const lat = btn.dataset.geoLat === '' ? undefined : Number(btn.dataset.geoLat);
        this._locatePoemPlace(btn.dataset.geoName, y, lng, lat);
      });
    }

    /* 数据里已校验过的地名，直接用坐标接口定位，不再走一次 resolvePlace */
    _locatePoemPlace(name, year, lng, lat) {
      const run = () => {
        const api = window.atlasAPI;
        if (!api || typeof api.locate !== 'function') return;
        api.locate({ year, place: name, lng, lat });
      };
      if (window.atlasAPI && window.atlasAPI.locate) {
        run();
        return;
      }
      if (typeof this._ensureApi === 'function') {
        this._ensureApi().then((ok) => {
          if (ok) run();
        });
      }
    }

    /* 诗题里能切出的地名片段：只做文本切片，不去猜写作地；
     * 已经有 place 字段的诗不会走到这里。
     * 规则刻意保守 —— 整段诗题本身不当地名；作者名与已知诗人名先排除；
     * 只有整段超过 6 字时才按行旅动词切开，避免「枫桥夜泊」被切成一堆噪音。
     * 点击后才向地名索引求证，查不到就明说查不到。 */
    _poemPlaceWords(title, author) {
      const full = String(title || '').trim();
      const out = [];
      const seen = new Set();
      const push = (w) => {
        const s = String(w || '').trim();
        if (s.length < 2 || s.length > 6) return;
        if (s === full || s === author) return;
        if (this._poetEntry(s)) return; // 人名不是地名
        if (seen.has(s)) return;
        seen.add(s);
        out.push(s);
      };

      const stripped = full.replace(TITLE_LEAD, '');
      if (stripped.length <= 6) {
        push(stripped);
        return out;
      }
      for (const seg of stripped.split(TITLE_SPLIT)) push(seg);
      return out.slice(0, 4);
    }

    _openPoemPlace(name) {
      const run = () => {
        const api = window.atlasAPI;
        if (!api || typeof api.resolvePlace !== 'function') return;
        Promise.resolve(api.resolvePlace(name)).then((hit) => {
          if (hit && typeof api.locate === 'function') {
            api.locate({ year: this.year, place: name });
          } else {
            this._toastPoem(
              this.locale === 'en'
                ? 'No such place in the atlas gazetteer: ' + name
                : this._zh('舆图地名索引中没有「' + name + '」')
            );
          }
        });
      };
      if (window.atlasAPI && window.atlasAPI.resolvePlace) {
        run();
        return;
      }
      if (typeof this._ensureApi === 'function') {
        this._ensureApi().then((ok) => {
          if (ok) run();
        });
      }
    }

    _toastPoem(msg) {
      if (typeof this._toast === 'function') {
        this._toast(msg);
        return;
      }
      const card = this._poemCardEl();
      if (!card) return;
      let tip = card.querySelector('.poem-toast');
      if (!tip) {
        tip = document.createElement('div');
        tip.className = 'poem-toast';
        card.appendChild(tip);
      }
      tip.textContent = msg;
      tip.classList.add('is-on');
      clearTimeout(this._poemToastTimer);
      this._poemToastTimer = setTimeout(() => tip.classList.remove('is-on'), 2600);
    }

    /* 搜索框是诗库的唯一入口，提示语里必须出现「诗句」——
     * 否则用户只会用它找地名，不会想到还能搜诗。覆盖上游的 placeholder 与示例。 */
    _searchPlaceholder(expanded = false) {
      const narrow = typeof window !== 'undefined' && window.innerWidth > 0 && window.innerWidth <= 640;
      if (this.locale === 'en') {
        if (expanded) return narrow ? 'People, places, poems' : 'Search people, places, events, poems';
        return narrow ? 'Search people, places, poems' : 'People, places, events, poems';
      }
      if (expanded) {
        return this._zh(narrow ? '搜人物 / 地名 / 诗句' : '搜人物（李白 杜甫）/ 地名 / 史事 / 诗句');
      }
      return this._zh(narrow ? '搜人物 · 地名 · 诗句' : '搜人物 / 地名 / 史事 / 诗句');
    }

    _getSearchSampleQueries() {
      return this.locale === 'en'
        ? ["Chang'an", 'Hangu Pass', 'Zhenguan', 'Li Bai']
        : ['长安', '函谷关', '贞观', '登高'].map((s) => this._zh(s));
    }

    /* -------------------------------------------------------------- 小工具 */

    _poemTitleEl() {
      return document.getElementById('poem-title');
    }

    _poemBodyEl() {
      return document.getElementById('poem-body');
    }

    _setText(id, text) {
      const el = document.getElementById(id);
      if (el) el.textContent = text || '';
    }

    _poemAction(zh, en, onClick) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'poem-action';
      btn.textContent = this.locale === 'en' ? en : this._zh(zh);
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        onClick();
      });
      return btn;
    }

    closePoemCard() {
      const card = this._poemCardEl();
      if (card) card.classList.add('is-hidden');
      this._poemCurrent = null;
    }

    _bindPoetryUi() {
      if (this._poetryUiBound) return;
      this._poetryUiBound = true;

      const card = this._poemCardEl();
      const closeBtn = document.getElementById('act-close-poem');
      if (closeBtn) closeBtn.addEventListener('click', () => this.closePoemCard());
      if (card) {
        card.addEventListener('keydown', (e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            this.closePoemCard();
          }
        });
      }

      const inp = document.getElementById('inp-map-search');
      if (inp) {
        // 聚焦即拉索引，点了搜索框的人不该再等一次
        inp.addEventListener('focus', () => this._warmPoetry(), { once: true });
      }

      /* 预取时机见 install()：那里在 load 后立刻取，不再等 2.5s——
       * 实测等到 2.5s 会让「打开页面就搜」的人白等一秒多。 */
    }
  }

  function install(Ctrl) {
    HistoricalAtlasController = Ctrl;
    // 保存原实现，包装后仍能走到地图既有的排序与分发
    if (!Ctrl.prototype.__poetryBaseQuery) {
      Ctrl.prototype.__poetryBaseQuery = Ctrl.prototype._queryQuickSearch;
    }
    if (!Ctrl.prototype.__poetryBaseSelect) {
      Ctrl.prototype.__poetryBaseSelect = Ctrl.prototype._selectSearchResult;
    }
    Ctrl._extendPrototype(AtlasPoetryMixin);

    /* 「同期史事」按钮：卡片与详情页都会渲染，用一次文档级委托，
     * 不必每次重绘都重新绑定。 */
    if (typeof document !== 'undefined' && !document.__sameEventBound) {
      document.__sameEventBound = true;
      document.addEventListener('click', (ev) => {
        const btn = ev.target && ev.target.closest ? ev.target.closest('[data-same-d]') : null;
        if (!btn) return;
        const app = window.atlasApp;
        if (!app) return;
        ev.preventDefault();
        const dKey = btn.getAttribute('data-same-d');
        const year = Number(btn.getAttribute('data-same-y'));
        if (app.poemDetailOpen && typeof app.closePoemDetail === 'function') app.closePoemDetail();
        if (typeof app.closePoemCard === 'function') app.closePoemCard();
        if (typeof app._hxJump === 'function') {
          app._hxJump(dKey + ':' + year);
        } else {
          if (typeof app.jumpToYear === 'function') app.jumpToYear(year);
          const d = (app.dynasties || []).find((x) => x.key === dKey);
          const m = d && (d.milestones || []).find((x) => x.year === year);
          if (m && typeof app.openMilestoneBalloon === 'function') {
            setTimeout(() => app.openMilestoneBalloon(d, m, {}), 220);
          }
        }
      });
    }

    /* ?view=poem&poem=<索引> 深链接：详情模块是懒加载的，恢复查询参数时它还没到，
     * 所以这里先记下索引，等模块装好再开。 */
    const proto = Ctrl.prototype;
    if (!proto.__poetryBaseRestore) {
      proto.__poetryBaseRestore = proto._restoreFromQuery;
      proto._restoreFromQuery = function (opts) {
        const out = proto.__poetryBaseRestore.call(this, opts);
        try {
          const q = new URLSearchParams(location.search);
          if (q.get('view') === 'prose' && q.get('prose') != null) {
            const pi = Number(q.get('prose'));
            if (Number.isInteger(pi) && pi >= 0) {
              this._ensureProse()
                .then(() => this._ensurePoemDetailModule())
                .then(() => {
                  if (typeof this.openProseDetail === 'function') {
                    this.openProseDetail(pi, { silent: true });
                  }
                });
            }
          }
          if (q.get('view') === 'poem' && q.get('poem') != null) {
            const i = Number(q.get('poem'));
            if (Number.isInteger(i) && i >= 0) {
              // 先确保诗库索引就位：深链接可能在索引下载完之前就恢复
              Promise.resolve(typeof this._ensurePoetry === 'function' ? this._ensurePoetry() : null)
                .then(() => this._ensurePoemDetailModule())
                .then(() => {
                  if (typeof this.openPoemDetail === 'function') {
                    this.openPoemDetail(i, { silent: true });
                  }
                });
            }
          }
        } catch (_) {}
        return out;
      };
    }

    if (typeof document !== 'undefined') {
      // 卡片按钮绑定要等 app 实例建好
      const bind = () => {
        const app = window.atlasApp;
        if (app && typeof app._bindPoetryUi === 'function') app._bindPoetryUi();
      };
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => setTimeout(bind, 0));
      } else {
        setTimeout(bind, 0);
      }
      window.addEventListener('load', bind);

      /* 搜索框聚焦即预取。用 document 上的捕获式委托，而不是等 _bindPoetryUi 挂完监听——
       * 后者要等 app 实例，用户若在首屏就点搜索框，监听还没绑上，只能空等预取。 */
      document.addEventListener(
        'focusin',
        (e) => {
          if (!e.target || e.target.id !== 'inp-map-search') return;
          const app = window.atlasApp;
          if (app && typeof app._warmPoetry === 'function') app._warmPoetry();
        },
        true
      );

      /* 首屏 load 后立刻在空闲时预取索引（约 2.6MB，gzip 后 0.8MB）。
       * 之前延迟 2.5s，实测「打开页面马上搜索」要等 1130ms 才出诗；提前后只剩匹配耗时。
       * 用 idle 而不是立即，避免和地图瓦片抢首屏带宽。 */
      const warmEarly = () => {
        const app = window.atlasApp;
        if (app && typeof app._warmPoetry === 'function') app._warmPoetry();
      };
      /* load 之后立刻取，不再排进 idle：idle 的 timeout 会把首搜推迟到一秒以上，
       * 而 load 时首屏已经画完，此时取 2.6MB 不影响 LCP。 */
      if (document.readyState === 'complete') setTimeout(warmEarly, 0);
      else window.addEventListener('load', () => setTimeout(warmEarly, 0), { once: true });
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
