// ==UserScript==
// @name         Keenetic Portal — поиск по меню обедов
// @namespace    https://portal.keenetic.net/
// @version      1.0
// @description  Поиск прямо внутри выпадающего списка выбора блюда на странице обедов
// @author       akorshun
// @match        https://portal.keenetic.net/lunch*
// @run-at       document-idle
// @grant        none
// @license      MIT
// ==/UserScript==

(function () {
  'use strict';
  if (window.__keeneticLunchSearch) return;
  window.__keeneticLunchSearch = true;

  var STYLE_ID = 'kls-style';

  var combos = new Map(); // select -> state
  var openState = null;

  /* ================= стили ================= */
  function ensureStyle() {
    var old = document.getElementById(STYLE_ID);
    if (old) old.remove(); // на случай обновления скрипта без полной перезагрузки страницы
    var st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = [
      /* комбобокс вместо родного select */
      'select.kls-native-hidden{display:none !important;}',
      /* прогноз баланса: текст по правому краю (отступ блока ставит alignBalance по карточкам) */
      '.menu-list__itog_summa{text-align:right !important;}',
      /* кнопка Save по правому краю, под текстом прогноза */
      '.menu-list__itog_wrapper .d-flex.justify-content-center{justify-content:flex-end !important;}',
      /* строка слота — во всю ширину, как родной select (иначе flex-обёртка сжимается по тексту кнопки) */
      '.menu-list__items__select.kls-with-combo{flex:1 1 auto;min-width:0;}',
      '.kls-combo{position:relative;width:100%;}',
      '.kls-btn{width:100%;display:flex;justify-content:space-between;align-items:center;gap:8px;min-height:38px;padding:6px 10px;background:#fff;border:1px solid #ced4da;border-radius:.25rem;font:inherit;font-size:14px;color:#495057;cursor:pointer;text-align:left;}',
      '.kls-btn:hover{border-color:#8a97a3;}',
      '.kls-btn:focus{outline:2px solid #2a9fd8;outline-offset:0;border-color:#2a9fd8;}',
      '.kls-btn .kls-btn-text{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
      '.kls-btn.kls-empty{color:#98a2ab;}',
      '.kls-btn .kls-caret{flex:0 0 auto;color:#777;}',
      '.kls-btn.kls-flash{outline:3px solid #f60 !important;outline-offset:1px;}',
      /* выпадайка с поиском внутри */
      '.kls-panel{position:fixed;z-index:3000;background:#fff;background-color:#fff !important;opacity:1;border:1px solid #9db8c6;border-radius:8px;box-shadow:0 8px 28px rgba(0,0,0,.28);display:flex;flex-direction:column;max-height:min(430px,58vh);}',
      '.kls-panel[hidden]{display:none;}',
      '.kls-search{flex:0 0 auto;margin:8px;padding:8px 10px;font-size:15px;border:1px solid #2a9fd8;border-radius:6px;outline:none;box-shadow:0 0 0 2px rgba(42,159,216,.25);}',
      '.kls-list{flex:1 1 auto;min-height:0;overflow-y:auto;padding:0 4px 6px;background:#fff;background-color:#fff;}',
      '.kls-group{padding:6px 10px 2px;font-size:12px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:#2a7ca8;background:#fff;}',
      '.kls-opt{display:block;width:100%;text-align:left;background-color:#fff;border:0;padding:6px 10px;font-size:13.5px;line-height:1.35;color:#222;cursor:pointer;border-radius:4px;}',
      '.kls-opt:hover{background:#eef6fb;}',
      '.kls-opt.kls-active{background:#2a9fd8;color:#fff;}',
      '.kls-opt.kls-selected{font-weight:700;}',
      '.kls-opt.kls-selected:not(.kls-active){background:#e3f0f8;}',
      '.kls-none{padding:10px;color:#a00;font-size:13px;}',
      '.kls-count{flex:0 0 auto;padding:6px 10px;border-top:1px solid #eee;color:#888;font-size:12px;background:#fff;}'
    ].join('\n');
    (document.head || document.documentElement).appendChild(st);
  }

  /* ================= helpers ================= */
  function normalize(s) {
    return String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
  }
  function tokenize(q) {
    var n = normalize(q);
    return n ? n.split(' ').filter(Boolean) : [];
  }
  function matchesText(text, toks) {
    if (!toks.length) return true;
    var t = normalize(text);
    for (var i = 0; i < toks.length; i++) if (t.indexOf(toks[i]) === -1) return false;
    return true;
  }
  function enabledSelects() {
    return Array.prototype.filter.call(
      document.querySelectorAll('select.custom-select'),
      function (s) { return !s.disabled; }
    );
  }
  function cleanText(opt) {
    return opt.textContent.replace(/\s+/g, ' ').trim();
  }
  // опцию прячет сам портал (Vue v-show: блюдо уже выбрано в этот день в другом слоте) — не показываем и мы,
  // кроме текущего значения этого слота
  function isUsableOption(opt) {
    return opt.selected || opt.style.display !== 'none';
  }
  function setSelectValue(sel, value) {
    if (sel.disabled) return;
    sel.value = value;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  }

  /* ================= комбобокс с поиском внутри ================= */
  function syncButton(state) {
    var sel = state.select;
    var opt = sel.options[sel.selectedIndex];
    var empty = !opt || opt.value === '0';
    state.btnText.textContent = empty ? '— выберите блюдо —' : cleanText(opt);
    state.btn.title = empty ? '' : cleanText(opt);
    state.btn.classList.toggle('kls-empty', empty);
  }

  function buildCombo(sel) {
    if (combos.has(sel) || sel.disabled || !sel.parentNode) return;

    var root = document.createElement('div');
    root.className = 'kls-combo';

    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'kls-btn';
    btn.innerHTML = '<span class="kls-btn-text"></span><span class="kls-caret">▾</span>';

    var panel = document.createElement('div');
    panel.className = 'kls-panel';
    panel.hidden = true;

    var search = document.createElement('input');
    search.type = 'search';
    search.className = 'kls-search';
    search.placeholder = 'Поиск блюда: напр. котлета гречка…';
    search.setAttribute('autocomplete', 'off');
    search.setAttribute('spellcheck', 'false');

    var list = document.createElement('div');
    list.className = 'kls-list';
    list.setAttribute('role', 'listbox');

    var count = document.createElement('div');
    count.className = 'kls-count';

    panel.appendChild(search);
    panel.appendChild(list);
    panel.appendChild(count);
    root.appendChild(btn);
    // панель живёт в body: вложенную fixed-панель предок карточки (overflow/transform) обрежет по границе карточки
    (document.body || root).appendChild(panel);

    sel.parentNode.insertBefore(root, sel);
    if (sel.parentNode.classList) sel.parentNode.classList.add('kls-with-combo');
    sel.classList.add('kls-native-hidden');
    sel.setAttribute('aria-hidden', 'true');
    sel.tabIndex = -1;

    var state = {
      select: sel, root: root, btn: btn,
      btnText: btn.querySelector('.kls-btn-text'),
      panel: panel, search: search, list: list, count: count,
      items: [], activeIdx: -1, mo: null
    };
    combos.set(sel, state);
    syncButton(state);

    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      if (panel.hidden) openCombo(state, '');
      else closeCombo(state);
    });
    search.addEventListener('input', function () { rebuildList(state); });
    search.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        e.preventDefault(); e.stopPropagation();
        closeCombo(state); state.btn.focus();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        var el = state.items[state.activeIdx] || state.items[0];
        if (el) choose(state, el.getAttribute('data-value'));
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActive(state, Math.min(state.activeIdx + 1, state.items.length - 1), true);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActive(state, Math.max(state.activeIdx - 1, 0), true);
      }
    });
    list.addEventListener('click', function (e) {
      var el = e.target.closest ? e.target.closest('.kls-opt') : null;
      if (el) choose(state, el.getAttribute('data-value'));
    });
    list.addEventListener('mouseover', function (e) {
      var el = e.target.closest ? e.target.closest('.kls-opt') : null;
      if (!el) return;
      var i = state.items.indexOf(el);
      if (i !== -1 && i !== state.activeIdx) setActive(state, i, false);
    });

    // Vue перерендерит опции (выбор в других слотах, «Add more» и т.д.) — синхронизируем кнопку и открытый список
    var mo = new MutationObserver(function () {
      if (!sel.isConnected) return;
      syncButton(state);
      if (!panel.hidden) rebuildList(state);
    });
    mo.observe(sel, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class', 'disabled'] });
    state.mo = mo;
  }

  function removeCombo(state) {
    if (state.mo) state.mo.disconnect();
    state.root.remove();
    state.panel.remove();
    if (state.select.parentNode && state.select.parentNode.classList) state.select.parentNode.classList.remove('kls-with-combo');
    state.select.classList.remove('kls-native-hidden');
    state.select.removeAttribute('aria-hidden');
    state.select.tabIndex = 0;
    combos.delete(state.select);
    if (openState === state) openState = null;
  }

  function ensureCombos() {
    // чистка осиротевших (Vue заменил узел select) и отключённых
    Array.from(combos.values()).forEach(function (state) {
      if (!state.select.isConnected || state.select.disabled) removeCombo(state);
    });
    enabledSelects().forEach(buildCombo);
  }

  function positionPanel(state) {
    var r = state.btn.getBoundingClientRect();
    var w = Math.min(560, window.innerWidth - 24);
    state.panel.style.width = w + 'px';
    var left = Math.max(12, Math.min(r.left, window.innerWidth - w - 12));
    var estH = Math.min(430, window.innerHeight * 0.58);
    var top = r.bottom + 4;
    if (top + estH > window.innerHeight - 8 && r.top - estH - 4 > 8) {
      state.panel.style.top = Math.max(8, r.top - estH - 4) + 'px';
    } else {
      state.panel.style.top = top + 'px';
    }
    state.panel.style.left = left + 'px';
  }

  function openCombo(state, prefill) {
    if (state.select.disabled) return;
    closeAllCombos(state);
    state.search.value = prefill || '';
    state.panel.hidden = false;
    openState = state;
    positionPanel(state);
    rebuildList(state);
    requestAnimationFrame(function () {
      state.search.focus(); // панель fixed — скролл страницы не прыгает
      var active = state.items[state.activeIdx];
      if (active) scrollItemIntoList(state, active);
    });
  }

  function closeCombo(state) {
    state.panel.hidden = true;
    if (openState === state) openState = null;
  }
  function closeAllCombos(except) {
    Array.from(combos.values()).forEach(function (st) {
      if (st !== except && !st.panel.hidden) st.panel.hidden = true;
    });
    if (openState && openState !== except) openState = null;
  }

  // скроллим только контейнер списка, не окно: scrollIntoView дёргал бы всю страницу и закрывал панель
  function scrollItemIntoList(state, el) {
    if (!el) return;
    var rt = state.list.getBoundingClientRect();
    var re = el.getBoundingClientRect();
    if (re.bottom > rt.bottom) state.list.scrollTop += (re.bottom - rt.bottom);
    else if (re.top < rt.top) state.list.scrollTop -= (rt.top - re.top);
  }

  function setActive(state, idx, scroll) {
    state.activeIdx = idx;
    state.items.forEach(function (el, i) {
      el.classList.toggle('kls-active', i === idx);
    });
    if (scroll && state.items[idx]) scrollItemIntoList(state, state.items[idx]);
  }

  function rebuildList(state) {
    var sel = state.select;
    var toks = tokenize(state.search.value);
    var frag = document.createDocumentFragment();
    state.items = [];
    var selectedIdx = -1;
    var total = 0;

    function addItem(opt) {
      var el = document.createElement('button');
      el.type = 'button';
      el.className = 'kls-opt' + (opt.selected ? ' kls-selected' : '');
      el.setAttribute('role', 'option');
      el.setAttribute('data-value', opt.value);
      if (opt.selected) el.setAttribute('aria-selected', 'true');
      el.textContent = opt.value === '0' ? '(пусто)' : cleanText(opt);
      if (opt.selected) selectedIdx = state.items.length;
      state.items.push(el);
      frag.appendChild(el);
    }

    Array.prototype.forEach.call(sel.children, function (node) {
      if (node.tagName === 'OPTGROUP') {
        var groupItems = Array.prototype.filter.call(node.querySelectorAll('option'), function (opt) {
          return isUsableOption(opt) && matchesText(opt.textContent, toks);
        });
        if (!groupItems.length) return;
        total += groupItems.length;
        var gh = document.createElement('div');
        gh.className = 'kls-group';
        gh.textContent = node.label || '';
        frag.appendChild(gh);
        groupItems.forEach(addItem);
      } else if (node.tagName === 'OPTION') {
        if (node.value === '0') {
          if (!toks.length) { total++; addItem(node); }
        } else if (isUsableOption(node) && matchesText(node.textContent, toks)) {
          total++; addItem(node);
        }
      }
    });

    // сколько всего доступно опций (без учёта запроса) — для счётчика
    var allCount = 0;
    Array.prototype.forEach.call(sel.options, function (opt) {
      if (opt.value !== '0' && isUsableOption(opt)) allCount++;
    });

    state.list.innerHTML = '';
    if (!state.items.length) {
      var none = document.createElement('div');
      none.className = 'kls-none';
      none.textContent = 'Ничего не подходит под запрос. Esc — закрыть список.';
      state.list.appendChild(none);
    } else {
      state.list.appendChild(frag);
    }
    state.count.textContent = toks.length
      ? 'Показано: ' + state.items.length + ' из ' + allCount + ' · Enter — выбрать подсвеченное · Esc — закрыть'
      : 'Всего блюд: ' + allCount + ' · печатайте в поиске, чтобы отфильтровать, · Enter — выбрать подсвеченное';

    if (state.items.length) {
      setActive(state, selectedIdx !== -1 && !toks.length ? selectedIdx : 0, false);
    } else {
      state.activeIdx = -1;
    }
  }

  function choose(state, value) {
    if (value === null || value === undefined) return;
    setSelectValue(state.select, String(value));
    closeCombo(state);
    syncButton(state);
    try { state.btn.focus({ preventScroll: true }); } catch (e) { state.btn.focus(); }
    schedule(function () { syncButton(state); });
  }

  /* ================= глобальные обработчики ================= */
  document.addEventListener('mousedown', function (e) {
    if (openState && !openState.root.contains(e.target) && !openState.panel.contains(e.target)) closeAllCombos(null);
  }, true);

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && openState && !openState.panel.contains(document.activeElement)) {
      closeAllCombos(null);
    }
  });

  /* блок прогноза баланса: правый край по правому краю карточек, сами карточки не трогаем */
  function alignBalance() {
    var menu = document.querySelector('.menu-list');
    var itog = menu ? menu.querySelector('.menu-list__itog') : null;
    if (!menu || !itog) return;
    var items = menu.querySelectorAll(':scope > .menu-list__items');
    if (!items.length) return;
    var cardsRight = 0;
    Array.prototype.forEach.call(items, function (el) {
      var r = el.getBoundingClientRect().right;
      if (r > cardsRight) cardsRight = r;
    });
    var ml = cardsRight - menu.getBoundingClientRect().left - itog.getBoundingClientRect().width;
    itog.style.marginLeft = Math.max(0, ml) + 'px';
  }

  window.addEventListener('resize', function () { alignBalance(); if (openState) positionPanel(openState); });
  // панель fixed: при скролле страницы не закрываем, а едем за кнопкой
  document.addEventListener('scroll', function (e) {
    if (!openState) return;
    if (e.target === openState.list || openState.list.contains(e.target)) return;
    positionPanel(openState);
  }, true);

  /* ================= инициализация и наблюдение за Vue ================= */
  var scheduled = false;
  function schedule(extra) {
    if (scheduled) { if (extra) setTimeout(extra, 60); return; }
    scheduled = true;
    requestAnimationFrame(function () {
      scheduled = false;
      ensureStyle();
      ensureCombos();
      alignBalance();
      if (extra) extra();
    });
  }
  ensureCombos();
  alignBalance();

  var mo = new MutationObserver(function () { schedule(); });
  mo.observe(document.documentElement, { childList: true, subtree: true });

  document.addEventListener('change', function (e) {
    if (e.target && e.target.tagName === 'SELECT' && e.target.classList.contains('custom-select')) {
      var st = combos.get(e.target);
      schedule(function () { if (st && st.select.isConnected) syncButton(st); });
    }
  }, true);
})();
