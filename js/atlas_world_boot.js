/**
 * 同期世界 lazy entry（约 1KB，首屏只付这一小段）
 *
 * 页面 load 后空闲时再取 js/atlas_world.js；模块自己会挂到
 * app._renderChroniclePane 上，不改变现有渲染顺序。
 */
(function () {
  'use strict';

  var SRC = 'js/atlas_world.js';
  var KEY = 'vWorld';

  function app() {
    return window.atlasApp;
  }

  function load() {
    var a = app();
    if (!a || typeof a._loadScriptOnce !== 'function') return;
    if (a.__worldPromise) return;
    var url = typeof a._lazyAssetUrl === 'function' ? a._lazyAssetUrl(SRC, KEY) : SRC;
    a.__worldPromise = Promise.resolve(a._loadScriptOnce(url));
  }

  function start() {
    if (!app()) return;
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(load, { timeout: 2500 });
    } else {
      window.setTimeout(load, 1200);
    }
  }

  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start, { once: true });
})();
