/**
 * 全球地图引导：只负责「中国 / 全球」切换、懒加载与降级提示。
 * 地图渲染与交互在 js/atlas_world_map.js；本文件保持首屏体积最小。
 */
(function () {
  'use strict';

  var STATE = { scope: 'cn', loading: null, bound: false };

  function shell() {
    return document.getElementById('atlas-shell') || document.body;
  }

  function tr(zh, en) {
    var a = window.atlasApp;
    if (a && a.locale === 'en') return en;
    if (a && a.locale === 'zh-tw' && typeof a._zh === 'function') return a._zh(zh);
    return zh;
  }

  function syncButtons() {
    var group = document.getElementById('map-scope-switch');
    if (!group) return;
    var cn = group.querySelector('[data-scope="cn"]');
    var world = group.querySelector('[data-scope="world"]');
    if (cn) {
      cn.textContent = tr('中国', 'China');
      cn.title = tr('中国历史舆图', 'Chinese historical atlas');
    }
    if (world) {
      world.textContent = tr('全球', 'Global');
      world.title = tr('全球现代国家参照', 'Global modern-country reference');
    }
    var buttons = group.querySelectorAll('[data-scope]');
    for (var i = 0; i < buttons.length; i += 1) {
      var active = buttons[i].dataset.scope === STATE.scope;
      buttons[i].classList.toggle('is-active', active);
      buttons[i].setAttribute('aria-pressed', active ? 'true' : 'false');
    }
  }

  function setStatus(kind, text) {
    var status = document.getElementById('world-map-status');
    if (!status) return;
    var textEl = status.querySelector('.wms-text');
    var retry = status.querySelector('.wms-retry');
    if (textEl) textEl.textContent = text || '';
    status.dataset.kind = kind || '';
    status.classList.toggle('is-hidden', !kind);
    if (retry) retry.hidden = kind !== 'error';
  }

  function setUrl(scope) {
    try {
      var url = new URL(window.location.href);
      if (scope === 'world') url.searchParams.set('map', 'world');
      else url.searchParams.delete('map');
      window.history.replaceState(null, '', url);
    } catch (_) {}
  }

  function clickTab(mode) {
    var tab = document.querySelector(`.pane-mode-tab[data-mode="${mode}"]`);
    if (!tab) return;
    if (tab.classList.contains('is-active') || tab.getAttribute('aria-selected') === 'true') return;
    tab.click();
  }

  function assetUrl(relPath) {
    var el = document.getElementById('atlas-app-script');
    var v = el && el.dataset ? el.dataset.vWorldMap : '';
    return v ? `${relPath}?v=${encodeURIComponent(v)}` : relPath;
  }

  function ensureModule() {
    if (window.AtlasWorldMap) return Promise.resolve(true);
    if (STATE.loading) return STATE.loading;
    STATE.loading = new Promise(function (resolve) {
      var script = document.createElement('script');
      script.src = assetUrl('js/atlas_world_map.js');
      script.defer = true;
      script.onload = function () {
        resolve(Boolean(window.AtlasWorldMap));
      };
      script.onerror = function () {
        resolve(false);
      };
      document.head.appendChild(script);
    }).then(function (ok) {
      STATE.loading = null;
      return ok;
    });
    return STATE.loading;
  }

  function showWorldMap() {
    if (STATE.scope !== 'world') return;
    setStatus('loading', '正在载入全球地图…');
    ensureModule().then(function (ok) {
      if (STATE.scope !== 'world') return;
      if (ok && window.AtlasWorldMap) {
        setStatus('', '');
        window.AtlasWorldMap.show();
      } else {
        setStatus('error', '全球地图模块载入失败，请检查本地服务器或网络后重试。');
      }
    });
  }

  function activate(scope, opts) {
    opts = opts || {};
    scope = scope === 'world' ? 'world' : 'cn';
    if (STATE.scope === scope && !opts.force) {
      syncButtons();
      if (scope === 'world' && !window.AtlasWorldMap) showWorldMap();
      return;
    }

    STATE.scope = scope;
    var root = shell();
    if (root) root.classList.toggle('is-world-mode', scope === 'world');
    syncButtons();
    setUrl(scope);

    if (scope === 'world') {
      showWorldMap();
      if (!opts.fromPane) clickTab('world');
      return;
    }

    if (window.AtlasWorldMap) window.AtlasWorldMap.hide();
    setStatus('', '');
    if (!opts.fromPane) clickTab('cn');
  }

  function bind() {
    if (STATE.bound) return;
    STATE.bound = true;

    var group = document.getElementById('map-scope-switch');
    if (group) {
      group.addEventListener('click', function (e) {
        var button = e.target && e.target.closest ? e.target.closest('[data-scope]') : null;
        if (!button) return;
        activate(button.dataset.scope);
      });
    }

    // The side-pane tabs and the map scope are two views of the same state.
    document.addEventListener(
      'click',
      function (e) {
        var tab = e.target && e.target.closest ? e.target.closest('.pane-mode-tab[data-mode]') : null;
        if (!tab) return;
        activate(tab.dataset.mode === 'world' ? 'world' : 'cn', { fromPane: true });
      },
      true
    );

    document.addEventListener(
      'click',
      function (e) {
        if (e.target && e.target.closest && e.target.closest('.locale-pop-item')) {
          setTimeout(syncButtons, 0);
        }
      },
      true
    );

    var retry = document.querySelector('#world-map-status .wms-retry');
    if (retry) {
      retry.addEventListener('click', function () {
        if (window.AtlasWorldMap) {
          setStatus('', '');
          window.AtlasWorldMap.refresh();
        } else {
          showWorldMap();
        }
      });
    }
  }

  function init() {
    bind();
    hookLocale();
    syncButtons();
    var params = new URLSearchParams(window.location.search);
    if (params.get('map') === 'world' || params.get('view') === 'world') {
      activate('world', { fromBoot: true, force: true });
    }
  }

  function hookLocale() {
    var a = window.atlasApp;
    if (!a || a.__worldScopeLocaleHooked || typeof a.applyLocale !== 'function') return;
    a.__worldScopeLocaleHooked = true;
    var orig = a.applyLocale;
    a.applyLocale = function () {
      var result = orig.apply(this, arguments);
      syncButtons();
      return result;
    };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  window.AtlasMapScope = {
    set: activate,
    get: function () {
      return STATE.scope;
    },
  };
})();
