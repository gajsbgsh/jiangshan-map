/**
 * Poetry module lazy entry（诗库检索与诗卡：按需加载）
 *
 * js/atlas_poetry.js 干三件事：包装搜索把诗文结果混进列表、渲染诗卡/古文卡、
 * 处理 ?view=poem|prose 深链接。三件事都发生在「用户去搜诗」之后，
 * 而它占 16KB gzip——首屏预算只剩不到 1KB，先把它挪出去。
 *
 * 这个文件做四件事：
 *   1. 搜索框一聚焦就预取（从聚焦到真正敲字通常还有几百毫秒）；
 *   2. 模块到位后，若结果面板开着且有查询词，补跑一次搜索把诗文结果补进来；
 *   3. ?view=poem|prose 深链接：模块到位后重走一次 restore；
 *   4. 模块装好后让位——它自己会包装搜索，这里不再插手。
 *
 * 为什么不在 input 时才加载：输入→防抖 120ms→渲染，这个窗口太短，
 * 16KB 有概率赶不上，用户会以为「搜不到诗」。聚焦预取把这个窗口拉到 300ms+。
 */
(function () {
  'use strict';

  var SRC = 'js/atlas_poetry.js';
  var KEY = 'vPoetryMod';
  var DEEP = /[?&]view=(poem|prose)\b/;

  function app() {
    return window.atlasApp;
  }

  function ready() {
    var a = app();
    return !!(a && typeof a._renderPoemCard === 'function');
  }

  function load() {
    var a = app();
    if (!a || typeof a._loadScriptOnce !== 'function') return Promise.resolve();
    if (a.__poetryModPromise) return a.__poetryModPromise;
    var url = typeof a._lazyAssetUrl === 'function' ? a._lazyAssetUrl(SRC, KEY) : SRC;
    a.__poetryModPromise = Promise.resolve(a._loadScriptOnce(url));
    return a.__poetryModPromise;
  }

  /* 模块到位后补跑一次搜索：直接派发 input，走 app 原有的防抖与渲染，
   * 不碰内部 API——包装过的 _queryQuickSearch 会自动把诗文结果加进去。 */
  function refreshSearch() {
    var i = document.getElementById('inp-map-search');
    var list = document.getElementById('map-search-results');
    if (!i || !list) return;
    if (list.classList.contains('is-hidden')) return;
    if (!String(i.value || '').trim()) return;
    i.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function openDeepLink() {
    var a = app();
    if (!a || typeof a._restoreFromQuery !== 'function') return;
    try {
      a._restoreFromQuery({ silent: true });
    } catch (_) {}
  }

  function kick() {
    if (ready()) return;
    load().then(function () {
      if (!ready()) return;
      refreshSearch();
      if (DEEP.test(location.search)) openDeepLink();
    });
  }

  var inp = document.getElementById('inp-map-search');
  if (inp) {
    inp.addEventListener('focus', kick, { once: true });
    inp.addEventListener('input', kick, { once: true });
  }

  /* 深链接要在 app 初始化之后才有意义：defer 顺序上 app.js 先跑，
   * 它的 _restoreFromQuery 已经走完（那时模块还没到，恢复会落空），
   * 所以这里补一次。 */
  if (DEEP.test(location.search)) {
    if (app()) setTimeout(kick, 0);
    else window.addEventListener('load', kick);
  }
})();
