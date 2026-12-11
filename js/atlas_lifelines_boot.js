/**
 * Lifelines lazy entry（生卒对照：按需加载）
 *
 * 与 atlas_chronicle_boot.js 同一套路，理由也一样：生卒对照只有点开才需要，
 * 常驻首屏等于每个访客都为它付 gzip。这里只做三件事：
 *   1. 点 #act-lifelines 时先取模块再开；
 *   2. ?view=lifelines[&dyn=tang] 深链接在 load 后补开；
 *   3. 模块就绪后让位——它的 toggle 自己绑 click，否则一次点击 toggle 两次。
 */
(function () {
  'use strict';

  var SRC = 'js/atlas_lifelines.js';
  var KEY = 'vLifelines';
  var DEEP = /[?&]view=lifelines\b/;

  function app() {
    return window.atlasApp;
  }
  function ready() {
    var a = app();
    return !!(a && typeof a.openLifelines === 'function');
  }
  function load() {
    var a = app();
    if (!a || typeof a._loadScriptOnce !== 'function') return Promise.resolve();
    if (a.__lifelinePromise) return a.__lifelinePromise;
    var url = typeof a._lazyAssetUrl === 'function' ? a._lazyAssetUrl(SRC, KEY) : SRC;
    a.__lifelinePromise = Promise.resolve(a._loadScriptOnce(url));
    return a.__lifelinePromise;
  }
  function openFromQuery() {
    var a = app();
    if (!a || typeof a.openLifelines !== 'function') return;
    var q;
    try {
      q = new URLSearchParams(location.search);
    } catch (_) {
      return;
    }
    if (q.get('view') !== 'lifelines') return;
    a.openLifelines({ dynastyKey: q.get('dyn') || null });
  }
  function open() {
    load().then(function () {
      if (DEEP.test(location.search)) openFromQuery();
      else if (ready()) app().openLifelines();
    });
  }
  function whenReady(fn) {
    if (app()) return fn();
    window.addEventListener('load', function () {
      fn();
    });
  }

  var btn = document.getElementById('act-lifelines');
  if (btn) {
    btn.addEventListener('click', function (e) {
      if (ready()) return; /* 模块已在：交给它的 toggle，别抢 */
      e.preventDefault();
      whenReady(open);
    });
  }

  if (DEEP.test(location.search)) whenReady(open);
})();
