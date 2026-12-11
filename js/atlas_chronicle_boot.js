/**
 * Chronicle lazy entry（编年总览：按需加载）
 *
 * js/atlas_chronicle.js 是首屏同步脚本里唯一「打开才需要」的一块：十八朝梗概、
 * 过滤框、跳年表，全部发生在点「编年」之后。让它常驻，等于每个访客都为一个
 * 可能不点开的面板付 6.4KB gzip——挤掉的正是诗库正文与注释的余量。
 *
 * 这个文件只做三件事，都很短：
 *   1. 点 #act-chronicle 时先取模块再打开（模块未就绪前按钮不能没反应）；
 *   2. ?view=chronicle 深链接：模块到位后补开一次，不影响开屏定位；
 *   3. 模块就绪后让位——它的 toggle 自己会绑 click，这里不再插手，
 *      否则一次点击会 toggle 两次（开完立刻关）。
 */
(function () {
  'use strict';

  var SRC = 'js/atlas_chronicle.js';
  var KEY = 'vChronicle';
  var DEEP = /[?&]view=chronicle\b/;

  function app() {
    return window.atlasApp;
  }

  function ready() {
    var a = app();
    return !!(a && typeof a.openChronicle === 'function');
  }

  function load() {
    var a = app();
    if (!a || typeof a._loadScriptOnce !== 'function') return Promise.resolve();
    if (a.__chroniclePromise) return a.__chroniclePromise;
    var url = typeof a._lazyAssetUrl === 'function' ? a._lazyAssetUrl(SRC, KEY) : SRC;
    a.__chroniclePromise = Promise.resolve(a._loadScriptOnce(url));
    return a.__chroniclePromise;
  }

  function openFromQuery() {
    var a = app();
    if (!a || typeof a.openChronicle !== 'function') return;
    var q;
    try {
      q = new URLSearchParams(location.search);
    } catch (_) {
      return;
    }
    if (q.get('view') !== 'chronicle') return;
    var era = q.get('era');
    a.openChronicle({ silent: true, era: era == null ? null : Number(era) });
  }

  function open() {
    load().then(function () {
      if (DEEP.test(location.search)) openFromQuery();
      else if (ready()) app().openChronicle();
    });
  }

  /* defer 脚本跑在 DOMContentLoaded 之前，atlasApp 还没被创建；
   * 深链接这条路径必须等到 load，否则 load() 拿到的是空壳直接返回。 */
  function whenReady(fn) {
    if (app()) return fn();
    window.addEventListener('load', function () {
      fn();
    });
  }

  var btn = document.getElementById('act-chronicle');
  if (btn) {
    btn.addEventListener('click', function (e) {
      if (ready()) return; /* 模块已在：交给它的 toggle，别抢 */
      e.preventDefault();
      whenReady(open);
    });
  }

  if (DEEP.test(location.search)) whenReady(open);
})();
