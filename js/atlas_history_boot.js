/**
 * History Extra boot（历史增补层的早取）
 *
 * 为什么要有这个文件：atlas_history.js 必须在地图启动后才能混入，
 * 但它占 4KB、增补数据 23KB，任何一份都不该进首屏同步预算。
 * 这里只做一件事——页面 load 之后趁空闲把模块取回来，
 * 这样用户点第一个事件时，正文已经在内存里。
 */
(function () {
  'use strict';
  var SRC = 'js/atlas_history.js';
  var KEY = 'vHistory';

  function load() {
    var a = window.atlasApp;
    if (!a || typeof a._loadScriptOnce !== 'function') return;
    if (a.__hxModulePromise) return;
    var url = typeof a._lazyAssetUrl === 'function' ? a._lazyAssetUrl(SRC, KEY) : SRC;
    a.__hxModulePromise = Promise.resolve(a._loadScriptOnce(url));
  }

  function start() {
    if ('requestIdleCallback' in window) {
      window.requestIdleCallback(load, { timeout: 4000 });
    } else {
      setTimeout(load, 2200);
    }
  }

  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start);
})();
