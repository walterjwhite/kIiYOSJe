/**
 * The shared script every SectionPanel page gets, inside the shell()
 * <script> tag (the nonce is on the tag, not in here). Kept as a string
 * constant so webview-base.ts stays readable; extraScript from each panel
 * is appended after it.
 */

export const SHELL_SCRIPT = `
  const vscode = acquireVsCodeApi();
  function post(msg) { vscode.postMessage(msg); }

  // Live refresh (live-events.ts): the extension says something changed; the page
  // refreshes only when you are not in the middle of something here, so typing,
  // a selection, or an open card is never wiped. Otherwise it offers a link.
  (function () {
    var pending = false;
    function busy() {
      var a = document.activeElement;
      if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || a.isContentEditable)) return true;
      var sel = window.getSelection && window.getSelection();
      if (sel && String(sel).length > 0) return true;
      return !!document.querySelector('.queue-item.selected, .queue-item.open, .editing');
    }
    function offer() {
      if (document.getElementById('mind-live-bar')) return;
      var bar = document.createElement('div');
      bar.id = 'mind-live-bar';
      bar.setAttribute('role', 'status');
      bar.style.cssText = 'position:fixed;right:12px;bottom:12px;z-index:9;padding:4px 10px;border-radius:6px;border:1px solid var(--mind-accent);background:var(--vscode-editor-background);';
      var b = document.createElement('button');
      b.textContent = 'Updated · Refresh';
      b.addEventListener('click', function () { refresh(); });
      bar.appendChild(b);
      document.body.appendChild(bar);
    }
    function refresh() {
      pending = false;
      var bar = document.getElementById('mind-live-bar');
      if (bar) bar.remove();
      vscode.postMessage({ command: 'mind.liveRefresh' });
    }
    function tryRefresh() { if (!pending) return; if (busy()) offer(); else refresh(); }
    window.addEventListener('message', function (ev) {
      if (ev.data && ev.data.type === 'mind.changed') { pending = true; tryRefresh(); }
    });
    // When you finish (leave a field, clear a selection), catch up.
    document.addEventListener('focusout', function () { setTimeout(tryRefresh, 300); }, true);
    document.addEventListener('selectionchange', function () { if (pending) setTimeout(tryRefresh, 300); });
  })();

  // Demo director (demo-director.ts): a drawn cursor glides to an element,
  // highlights it, and performs the real click or drag through the page's own
  // handlers, so the recording shows how each control works. Never clicks
  // anything that approves or sends.
  (function () {
    var cursor = null, pos = { x: window.innerWidth - 60, y: window.innerHeight - 60 };
    var GLIDE_MS = 650;
    function ensureCursor() {
      if (cursor) return;
      var style = document.createElement('style');
      style.textContent =
        '#mind-demo-cursor{position:fixed;left:0;top:0;width:28px;height:28px;z-index:2147483646;pointer-events:none;transform:translate(-4px,-2px);}' +
        '#mind-demo-cursor .halo{position:absolute;left:-14px;top:-14px;width:40px;height:40px;border-radius:50%;background:color-mix(in srgb,var(--mind-accent) 28%,transparent);transition:transform .15s;}' +
        '#mind-demo-cursor.down .halo{transform:scale(.7);background:color-mix(in srgb,var(--mind-accent) 45%,transparent);}' +
        '.mind-demo-ring{position:fixed;z-index:2147483645;pointer-events:none;border:3px solid var(--mind-accent);border-radius:8px;animation:mind-demo-pulse 1s ease-in-out infinite;}' +
        '@keyframes mind-demo-pulse{0%,100%{box-shadow:0 0 0 0 color-mix(in srgb,var(--mind-accent) 55%,transparent);}50%{box-shadow:0 0 0 8px transparent;}}' +
        '.mind-demo-ghost{position:fixed;z-index:2147483644;pointer-events:none;opacity:.85;box-shadow:0 6px 18px rgba(0,0,0,.35);}' +
        '.mind-demo-hover{filter:brightness(1.18);outline:2px solid var(--mind-accent);outline-offset:2px;}';
      document.head.appendChild(style);
      cursor = document.createElement('div');
      cursor.id = 'mind-demo-cursor';
      var halo = document.createElement('div');
      halo.className = 'halo';
      cursor.appendChild(halo);
      var svgNs = 'http://www.w3.org/2000/svg';
      var svg = document.createElementNS(svgNs, 'svg');
      svg.setAttribute('width', '22'); svg.setAttribute('height', '28'); svg.setAttribute('viewBox', '0 0 22 28');
      var arrow = document.createElementNS(svgNs, 'path');
      arrow.setAttribute('d', 'M1 1 L1 22 L7 16 L11 26 L15 24 L11 15 L19 15 Z');
      arrow.setAttribute('fill', '#ffffff'); arrow.setAttribute('stroke', '#111111'); arrow.setAttribute('stroke-width', '1.5');
      svg.appendChild(arrow);
      svg.style.position = 'absolute';
      cursor.appendChild(svg);
      document.body.appendChild(cursor);
      place(pos, 0);
    }
    function place(p, ms) {
      cursor.style.transition = ms ? ('left ' + ms + 'ms cubic-bezier(.3,.7,.2,1), top ' + ms + 'ms cubic-bezier(.3,.7,.2,1)') : 'none';
      cursor.style.left = p.x + 'px';
      cursor.style.top = p.y + 'px';
      pos = p;
    }
    function visible(el) { var r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; }
    function find(t) {
      if (!t || !t.selector) return null;
      var els;
      try { els = Array.prototype.slice.call(document.querySelectorAll(t.selector)); } catch (e) { return null; }
      els = els.filter(visible);
      if (t.text) els = els.filter(function (e) { return (e.textContent || '').indexOf(t.text) >= 0; });
      return els[t.nth || 0] || null;
    }
    function spot(el) {
      var r = el.getBoundingClientRect();
      return { x: Math.round(r.left + Math.min(r.width / 2, 60)), y: Math.round(r.top + r.height / 2) };
    }
    function bring(el, then) {
      var r = el.getBoundingClientRect();
      if (r.top < 0 || r.bottom > window.innerHeight) {
        el.scrollIntoView({ block: 'center', behavior: 'smooth' });
        setTimeout(then, 450);
      } else then();
    }
    function ring(el, ms) {
      var r = el.getBoundingClientRect();
      var d = document.createElement('div');
      d.className = 'mind-demo-ring';
      d.style.left = (r.left - 4) + 'px'; d.style.top = (r.top - 4) + 'px';
      d.style.width = (r.width + 8) + 'px'; d.style.height = (r.height + 8) + 'px';
      document.body.appendChild(d);
      setTimeout(function () { d.remove(); }, ms);
    }
    function forbidden(el) {
      var a = (el.getAttribute('data-action') || '') + ' ' + (el.getAttribute('data-act') || '');
      return /approve|send/i.test(a);
    }
    function press(then) {
      cursor.classList.add('down');
      setTimeout(function () { cursor.classList.remove('down'); if (then) then(); }, 170);
    }
    function drag(from, to) {
      var dt = new DataTransfer();
      bring(from, function () {
        place(spot(from), GLIDE_MS);
        setTimeout(function () {
          cursor.classList.add('down');
          var r = from.getBoundingClientRect();
          var ghost = from.cloneNode(true);
          ghost.className += ' mind-demo-ghost';
          ghost.style.width = r.width + 'px';
          ghost.style.left = r.left + 'px'; ghost.style.top = r.top + 'px';
          ghost.style.transition = 'left 1100ms cubic-bezier(.3,.7,.2,1), top 1100ms cubic-bezier(.3,.7,.2,1)';
          document.body.appendChild(ghost);
          from.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
          var end = spot(to);
          setTimeout(function () {
            place(end, 1100);
            ghost.style.left = (end.x - 20) + 'px'; ghost.style.top = (end.y - 14) + 'px';
            to.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt }));
          }, 60);
          setTimeout(function () {
            to.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: end.x, clientY: end.y }));
          }, 700);
          setTimeout(function () {
            to.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: end.x, clientY: end.y }));
            from.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true, dataTransfer: dt }));
            ghost.remove();
            cursor.classList.remove('down');
          }, 1300);
        }, GLIDE_MS + 120);
      });
    }
    window.addEventListener('message', function (ev) {
      var m = ev.data;
      if (!m || m.type !== 'mind.demo' || !m.step) return;
      var s = m.step;
      ensureCursor();
      if (s.do === 'drag') {
        var from = find(s.from), to = find(s.to);
        if (from && to) drag(from, to);
        return;
      }
      var el = find(s.target);
      if (!el) return;
      var ms = Math.round((s.seconds || 1.6) * 1000);
      bring(el, function () {
        if (s.do === 'scroll') return;
        place(spot(el), GLIDE_MS);
        setTimeout(function () {
          if (s.do === 'highlight') ring(el, ms);
          else if (s.do === 'hover') {
            el.classList.add('mind-demo-hover');
            el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
            setTimeout(function () { el.classList.remove('mind-demo-hover'); }, ms);
          } else if (s.do === 'click') {
            if (forbidden(el)) { ring(el, ms); return; }
            ring(el, 500);
            press(function () { el.click(); });
          }
        }, GLIDE_MS);
      });
    });
  })();

  // Keyboard accessibility: every clickable row/link gets a tab stop and
  // responds to Enter, without every panel template having to add
  // tabindex by hand.
  function makeClickablesFocusable() {
    document.querySelectorAll('.clickable, tr.clickable').forEach(function(el) {
      if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '0');
    });
  }
  makeClickablesFocusable();
  new MutationObserver(makeClickablesFocusable).observe(document.body, { childList: true, subtree: true });

  document.addEventListener('keydown', function(e) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const el = e.target.closest('.clickable, tr.clickable');
    if (!el || el.isContentEditable) return;
    if (el.tagName === 'BUTTON' || el.tagName === 'A') return; // native activation already handles these
    e.preventDefault();
    el.click();
  });

  document.addEventListener('click', function(e) {
    const switchEl = e.target.closest('.switch');
    if (switchEl && !e.target.closest('.editable')) {
      const action = switchEl.getAttribute('data-action');
      if (action) {
        const msg = { command: action };
        for (const attr of switchEl.attributes) {
          if (attr.name.startsWith('data-') && attr.name !== 'data-action') {
            msg[attr.name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = attr.value;
          }
        }
        post(msg);
      }
      return;
    }
    const el = e.target.closest('[data-action]');
    if (!el || el.classList.contains('editable')) return;
    const action = el.getAttribute('data-action');
    const msg = { command: action };
    for (const attr of el.attributes) {
      if (attr.name.startsWith('data-') && attr.name !== 'data-action' && attr.name !== 'data-value-from') {
        msg[attr.name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = attr.value;
      }
    }
    const valueFromSelector = el.getAttribute('data-value-from');
    if (valueFromSelector) {
      const sourceEl = document.querySelector(valueFromSelector);
      if (sourceEl) {
        msg.text = sourceEl.value;
        sourceEl.value = '';
      }
    }
    post(msg);
  });

  // Inline-editable fields: click to focus and edit in place. Enter or
  // losing focus commits; Escape reverts to the last-known value.
  document.addEventListener('click', function(e) {
    const el = e.target.closest('.editable[data-edit-action]');
    if (!el || el.getAttribute('contenteditable') === 'true') return;
    beginEdit(el);
  });

  function beginEdit(el) {
    el.dataset.originalText = el.textContent;
    el.setAttribute('contenteditable', 'true');
    el.focus();
    document.execCommand('selectAll', false, null);
  }

  function commitEdit(el) {
    el.removeAttribute('contenteditable');
    const action = el.getAttribute('data-edit-action');
    const value = el.textContent.trim();
    if (value === el.dataset.originalText) return;
    const msg = { command: action, value };
    for (const attr of el.attributes) {
      if (attr.name.startsWith('data-') && attr.name !== 'data-edit-action' && attr.name !== 'data-original-text') {
        msg[attr.name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = attr.value;
      }
    }
    post(msg);
  }

  document.addEventListener('focusout', function(e) {
    const el = e.target.closest('.editable[contenteditable="true"]');
    if (el) commitEdit(el);
  });
  document.addEventListener('keydown', function(e) {
    const el = e.target.closest('.editable[contenteditable="true"]');
    if (el) {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        el.blur();
      } else if (e.key === 'Escape') {
        el.textContent = el.dataset.originalText;
        el.blur();
      }
      return;
    }
    const switchEl = e.target.closest('.switch');
    if (switchEl && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      switchEl.click();
    }
  });
  // Data tables (table.sortable). A column sorts on header click; a column
  // opts into Logseq-style value filtering with data-filter="enum|text" on its
  // <th>. enum offers = and != on the exact value; text offers contains and
  // doesn't contain. The match value is td[data-filter-value] when present,
  // else the cell text; the sort key is td[data-sort-value] the same way.
  // Filters AND across columns, show as chips above the table, and mark the
  // column header. A cell that is itself a control (button, link, input,
  // switch, editable, details summary) or carries its own data-action keeps
  // that behavior; a row-level action is offered inside the filter popup.
  (function () {
    var pops = [];

    function closePops() {
      pops.forEach(function (p) { p.remove(); });
      pops = [];
    }
    document.addEventListener('click', function (e) {
      if (pops.length && !e.target.closest('.mind-fpop')) closePops();
    }, true);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closePops();
    });
    // The popup is position:fixed; a scroll would leave it floating over the
    // wrong cell, so any scroll closes it.
    window.addEventListener('scroll', closePops, true);

    function norm(s) { return String(s).replace(/\\s+/g, ' ').trim().toLowerCase(); }

    function cellValue(td) {
      return td.hasAttribute('data-filter-value') ? td.getAttribute('data-filter-value') : td.textContent;
    }

    function filterState(tbody) {
      if (!tbody._mindFilters) tbody._mindFilters = {};
      return tbody._mindFilters;
    }

    function noMatchRow(tbody, colspan) {
      var tr = tbody.querySelector('tr.mind-fnomatch');
      if (!tr) {
        tr = document.createElement('tr');
        tr.className = 'mind-fnomatch';
        var td = document.createElement('td');
        td.colSpan = colspan;
        td.textContent = 'No rows match the filters.';
        tr.appendChild(td);
        tbody.appendChild(tr);
      }
      tr.querySelector('td').colSpan = colspan;
      return tr;
    }

    function applyFilters(table) {
      var thead = table.tHead;
      var tbody = table.tBodies[0];
      if (!thead || !tbody) return;
      var state = filterState(tbody);
      var cols = thead.rows[0] ? thead.rows[0].children : [];
      var active = [];
      for (var k in state) if (Object.prototype.hasOwnProperty.call(state, k)) active.push(parseInt(k, 10));
      // Header dots and the chip bar.
      Array.prototype.forEach.call(cols, function (h, i) { h.classList.toggle('filtered', active.indexOf(i) >= 0); });
      renderChips(table, state);
      var rows = Array.prototype.slice.call(tbody.rows).filter(function (r) { return !r.classList.contains('mind-fnomatch'); });
      var visible = 0;
      rows.forEach(function (row) {
        var show = true;
        for (var n = 0; n < active.length && show; n++) {
          var i = active[n], f = state[i], td = row.children[i];
          if (!td) continue;
          var fmode = cols[i] ? cols[i].getAttribute('data-filter') : null;
          if (fmode === 'num' || fmode === 'date') {
            // Range comparisons read the machine value (data-sort-value), the
            // filter value, then the text — in that order.
            var raw = td.getAttribute('data-sort-value') || td.getAttribute('data-filter-value') || td.textContent;
            var a = fmode === 'num' ? parseFloat(String(raw).replace(/,/g, '')) : Date.parse(raw);
            var b = fmode === 'num' ? parseFloat(String(f.value).replace(/,/g, '')) : Date.parse(f.value);
            if (isNaN(a) || isNaN(b)) show = false;
            else if (f.op === 'eq') show = a === b;
            else if (f.op === 'ne') show = a !== b;
            else if (f.op === 'lt') show = a < b;
            else if (f.op === 'le') show = a <= b;
            else if (f.op === 'gt') show = a > b;
            else if (f.op === 'ge') show = a >= b;
            continue;
          }
          var v = norm(cellValue(td));
          if (f.op === 'eq') show = v === norm(f.value);
          else if (f.op === 'ne') show = v !== norm(f.value);
          else if (f.op === 'contains') show = v.indexOf(norm(f.value)) >= 0;
          else if (f.op === 'ncontains') show = v.indexOf(norm(f.value)) < 0;
        }
        row.style.display = show ? '' : 'none';
        if (show) visible++;
      });
      var placeholder = tbody.querySelector('tr.mind-fnomatch');
      if (active.length && visible === 0) noMatchRow(tbody, cols.length).style.display = '';
      else if (placeholder) placeholder.style.display = 'none';
    }

    function renderChips(table, state) {
      var tbody = table.tBodies[0];
      var bar = table._mindFbar || null;
      var entries = [];
      var cols = table.tHead && table.tHead.rows[0] ? table.tHead.rows[0].children : [];
      for (var i in state) {
        if (!Object.prototype.hasOwnProperty.call(state, i)) continue;
        var f = state[i];
        entries.push({ i: parseInt(i, 10), f: f, label: (cols[f.i] ? cols[f.i].textContent.trim() : 'col ' + f.i) });
      }
      if (entries.length === 0) {
        if (bar) bar.style.display = 'none';
        return;
      }
      if (!bar) {
        bar = document.createElement('div');
        bar.className = 'mind-fbar';
        bar.setAttribute('role', 'toolbar');
        bar.setAttribute('aria-label', 'Active filters');
        table.parentNode.insertBefore(bar, table);
        table._mindFbar = bar;
      }
      bar.innerHTML = '';
      bar.style.display = '';
      entries.forEach(function (en) {
        var chip = document.createElement('button');
        chip.className = 'mind-fchip';
        chip.type = 'button';
        chip.innerHTML = escChip(en.label) + ' <span class="meta">' + escChip(opWord(en.f.op)) + '</span> “' + escChip(en.f.value) + '” <span class="x">×</span>';
        chip.addEventListener('click', function () {
          var st = filterState(tbody);
          delete st[en.i];
          applyFilters(table);
        });
        bar.appendChild(chip);
      });
      if (entries.length > 1) {
        var clear = document.createElement('button');
        clear.className = 'mind-fclear';
        clear.type = 'button';
        clear.textContent = 'Clear all';
        clear.addEventListener('click', function () {
          tbody._mindFilters = {};
          applyFilters(table);
        });
        bar.appendChild(clear);
      }
    }

    function escChip(s) {
      var d = document.createElement('span');
      d.textContent = s;
      return d.innerHTML;
    }

    function opWord(op) {
      return { eq: '=', ne: '≠', contains: 'contains', ncontains: "doesn't contain", lt: '<', le: '≤', gt: '>', ge: '≥' }[op] || op;
    }

    function openPop(td, table, col, mode) {
      closePops();
      var tbody = table.tBodies[0];
      var state = filterState(tbody);
      var th = table.tHead.rows[0].children[col];
      var colLabel = th ? th.textContent.trim() : '';
      var value = (td.getAttribute('data-filter-value') || td.textContent || '').replace(/\\s+/g, ' ').trim();
      var shown = value.length > 60 ? value.slice(0, 57) + '…' : value;
      var isRange = mode === 'num' || mode === 'date';
      var ops = mode === 'enum'
        ? [['eq', '='], ['ne', '≠']]
        : mode === 'text'
          ? [['contains', 'contains'], ['ncontains', "doesn't contain"]]
          : [['eq', '='], ['ne', '≠'], ['lt', '<'], ['le', '≤'], ['gt', '>'], ['ge', '≥']];
      var pop = document.createElement('div');
      pop.className = 'mind-fpop';
      pop.innerHTML = '<div class="fp-col"></div><div class="fp-val"></div>' +
        (isRange ? '<input class="fp-input" type="text">' : '') + '<div class="fp-ops"></div>';
      pop.querySelector('.fp-col').textContent = colLabel;
      pop.querySelector('.fp-val').textContent = shown;
      var input = pop.querySelector('.fp-input');
      var active = state[col];
      if (input) {
        input.placeholder = mode === 'num' ? 'number, e.g. 75 or 0.8' : 'date, e.g. 2026-11-01';
        input.value = active && isRange ? active.value : '';
        input.addEventListener('click', function (e) { e.stopPropagation(); });
      }
      var opsEl = pop.querySelector('.fp-ops');
      function currentValue() { return isRange ? (input ? input.value.trim() : '') : value; }
      function paintOps() {
        var fv = currentValue();
        opsEl.innerHTML = '';
        ops.forEach(function (pair) {
          var b = document.createElement('button');
          b.type = 'button';
          b.textContent = pair[1] + ' “' + (fv || (isRange ? '…' : shown)) + '”';
          b.disabled = isRange && !fv;
          if (active && active.op === pair[0] && norm(active.value) === norm(fv)) b.classList.add('fp-active');
          b.addEventListener('click', function () {
            state[col] = { op: pair[0], value: fv, i: col };
            applyFilters(table);
            closePops();
          });
          opsEl.appendChild(b);
        });
      }
      paintOps();
      if (input) input.addEventListener('input', paintOps);
      var foot = document.createElement('div');
      foot.className = 'fp-foot';
      if (active) {
        var clr = document.createElement('button');
        clr.type = 'button';
        clr.textContent = 'Clear this column';
        clr.addEventListener('click', function () {
          delete state[col];
          applyFilters(table);
          closePops();
        });
        foot.appendChild(clr);
      } else {
        foot.appendChild(document.createElement('span'));
      }
      var tr = td.closest('tr');
      var actionEl = tr && tr.hasAttribute('data-action') ? tr : null;
      if (actionEl) {
        var open = document.createElement('button');
        open.type = 'button';
        open.textContent = 'Open ↗';
        open.addEventListener('click', function () {
          var msg = { command: actionEl.getAttribute('data-action') };
          for (var n = 0; n < actionEl.attributes.length; n++) {
            var at = actionEl.attributes[n];
            if (at.name.indexOf('data-') === 0 && at.name !== 'data-action' && at.name !== 'data-value-from') {
              msg[at.name.slice(5).replace(/-([a-z])/g, function (_, c) { return c.toUpperCase(); })] = at.value;
            }
          }
          closePops();
          post(msg);
        });
        foot.appendChild(open);
      }
      pop.appendChild(foot);
      document.body.appendChild(pop);
      pops.push(pop);
      var r = td.getBoundingClientRect();
      var pw = pop.offsetWidth, ph = pop.offsetHeight;
      var left = Math.min(Math.max(4, r.left), window.innerWidth - pw - 4);
      var top = r.bottom + 4;
      if (top + ph > window.innerHeight - 4) top = Math.max(4, r.top - ph - 4);
      pop.style.left = left + 'px';
      pop.style.top = top + 'px';
    }

    // Capture phase so a filtered cell wins over the row's own click action.
    document.addEventListener('click', function (e) {
      var td = e.target.closest('td');
      if (!td) return;
      var table = td.closest('table.sortable');
      if (!table || !table.tHead || !table.tBodies[0]) return;
      if (e.target.closest('button, a, input, select, textarea, summary, .editable, .switch, [contenteditable="true"], label')) return;
      if (td.hasAttribute('data-action') || td.classList.contains('clickable')) return;
      var col = Array.prototype.indexOf.call(td.parentNode.children, td);
      var th = table.tHead.rows[0] && table.tHead.rows[0].children[col];
      var mode = th && th.getAttribute('data-filter');
      if (!mode) return;
      e.preventDefault();
      e.stopPropagation();
      openPop(td, table, col, mode);
    }, true);

    // Mark filterable cells once the DOM is parsed.
    document.querySelectorAll('table.sortable').forEach(function (table) {
      var ths = table.tHead && table.tHead.rows[0] ? table.tHead.rows[0].children : [];
      Array.prototype.forEach.call(ths, function (th, i) {
        if (!th.getAttribute('data-filter')) return;
        Array.prototype.forEach.call(table.tBodies[0] ? table.tBodies[0].rows : [], function (row) {
          var td = row.children[i];
          if (td && !td.hasAttribute('data-action') && !td.classList.contains('clickable')) td.classList.add('filtercell');
        });
      });
    });

    // Sorting (was a standalone handler; kept identical semantics).
    document.addEventListener('click', function(e) {
      var th = e.target.closest('table.sortable th[data-sort]');
      if (!th) return;
      var table = th.closest('table');
      var body = table.tBodies[0];
      var col = Array.prototype.indexOf.call(th.parentNode.children, th);
      var asc = th.getAttribute('aria-sort') !== 'ascending';
      var numeric = th.getAttribute('data-sort') === 'num';
      function key(row) {
        var cell = row.children[col];
        var v = cell.hasAttribute('data-sort-value') ? cell.getAttribute('data-sort-value') : cell.textContent.trim();
        return numeric ? (parseFloat(v) || 0) : v.toLowerCase();
      }
      var rows = Array.prototype.slice.call(body.rows)
        .filter(function (r) { return !r.classList.contains('mind-fnomatch'); })
        .map(function(r, i) { return { r: r, k: key(r), i: i }; });
      rows.sort(function(a, b) {
        var c = a.k < b.k ? -1 : a.k > b.k ? 1 : 0;
        return (asc ? c : -c) || a.i - b.i;
      });
      rows.forEach(function(x) { body.appendChild(x.r); });
      var placeholder = body.querySelector('tr.mind-fnomatch');
      if (placeholder) body.appendChild(placeholder);
      Array.prototype.forEach.call(th.parentNode.children, function(h) { h.removeAttribute('aria-sort'); });
      th.setAttribute('aria-sort', asc ? 'ascending' : 'descending');
    });
  })();
`;
