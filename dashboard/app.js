// Launch Signal Radar's dashboard. It reads window.RADAR (written beside dashboard/ by main.ts)
// and renders three views: the ranked pre-token board (sortable, filterable, with a detail
// drawer per protocol), the already-trading set at the market's own values, and the model panel
// that states the calibration the board's implied values come from. No network: every byte it
// shows is in data.js. URL parameters set the opening view (?tab=live, ?watch=1, ?q=text,
// ?slug=<protocol> opens its detail), which is how the entry's screenshots are taken.
(function () {
  'use strict';
  var D = window.RADAR;
  if (!D) return;
  var params = new URLSearchParams(location.search);
  var state = {
    tab: params.get('tab') || 'board',
    q: params.get('q') || '',
    category: 'all',
    chain: 'all',
    watch: params.get('watch') === '1',
    sort: 'implied_value_usd',
    dir: -1,
    selected: params.get('slug') || null,
  };
  var app = document.getElementById('app');

  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + Math.round(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + ' yrs';
    return days + ' days';
  }
  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
    }
    return node;
  }

  // Masthead figures.
  var stats = document.getElementById('mastStats');
  [
    [String(D.board_size), 'ranked pre-token'],
    [String(D.watchlist_size), 'watchlist covered'],
    [String(D.early_size), 'early finds below the floor'],
    ['x' + D.global_multiple.toFixed(2), 'median live mcap / TVL'],
  ].forEach(function (s) {
    stats.appendChild(el('div', { class: 'stat' }, el('b', { text: s[0] }), el('span', { text: s[1] })));
  });
  document.getElementById('foot').textContent =
    'Snapshot: ' + D.source + ' (as of ' + D.as_of + '). Implied value is this radar\'s own model claim about a token that does not exist yet, not a prediction that one will be issued. Model: ' + D.model_version + '.';

  var tabs = document.getElementById('tabs');
  tabs.addEventListener('click', function (ev) {
    var b = ev.target.closest('button');
    if (!b) return;
    state.tab = b.getAttribute('data-tab');
    render();
  });

  function categories() {
    var set = {};
    D.rows.forEach(function (r) { if (r.category) set[r.category] = 1; });
    return Object.keys(set).sort();
  }
  function chains() {
    var set = {};
    D.rows.forEach(function (r) { r.chains.forEach(function (c) { set[c] = 1; }); });
    return Object.keys(set).sort();
  }
  function visibleRows() {
    var q = state.q.trim().toLowerCase();
    var rows = D.rows.filter(function (r) {
      if (state.watch && !r.watchlist) return false;
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.chain !== 'all' && r.chains.indexOf(state.chain) < 0) return false;
      if (q && (r.name + ' ' + r.slug + ' ' + (r.category || '')).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    var key = state.sort;
    rows.sort(function (a, b) {
      var va = a[key] === null ? -Infinity : a[key];
      var vb = b[key] === null ? -Infinity : b[key];
      if (va !== vb) return (va < vb ? -1 : 1) * state.dir;
      return a.rank - b.rank;
    });
    return rows;
  }

  function sortHead(label, key) {
    var mark = state.sort === key ? (state.dir === -1 ? ' \u25bc' : ' \u25b2') : '';
    return el('th', {
      text: label + mark,
      onclick: function () {
        if (state.sort === key) state.dir = -state.dir;
        else { state.sort = key; state.dir = -1; }
        render();
      },
    });
  }

  function renderBoard(panel) {
    var controls = el('div', { class: 'controls' });
    var search = el('input', { type: 'search', placeholder: 'Search name, slug or category', value: state.q });
    search.addEventListener('input', function () { state.q = search.value; renderTable(); });
    controls.appendChild(search);
    var catSel = el('select', {});
    catSel.appendChild(el('option', { value: 'all', text: 'All categories' }));
    categories().forEach(function (c) { catSel.appendChild(el('option', { value: c, text: c })); });
    catSel.value = state.category;
    catSel.addEventListener('change', function () { state.category = catSel.value; renderTable(); });
    controls.appendChild(catSel);
    var chainSel = el('select', {});
    chainSel.appendChild(el('option', { value: 'all', text: 'All chains' }));
    chains().forEach(function (c) { chainSel.appendChild(el('option', { value: c, text: c })); });
    chainSel.value = state.chain;
    chainSel.addEventListener('change', function () { state.chain = chainSel.value; renderTable(); });
    controls.appendChild(chainSel);
    var chk = el('input', { type: 'checkbox' });
    chk.checked = state.watch;
    chk.addEventListener('change', function () { state.watch = chk.checked; renderTable(); });
    controls.appendChild(el('label', { class: 'chk' }, chk, 'Watchlist only (the floor: ' + D.watchlist_size + ' protocols)'));
    panel.appendChild(controls);
    var holder = el('div', {});
    panel.appendChild(holder);

    function renderTable() {
      holder.textContent = '';
      var rows = visibleRows();
      var table = el('table', {});
      var head = el('tr', {},
        sortHead('#', 'rank'),
        sortHead('Protocol', 'name'),
        sortHead('TVL', 'tvl_usd'),
        sortHead('7d', 'change_7d'),
        sortHead('Age', 'age_days'),
        sortHead('Signal', 'signal'),
        sortHead('Implied value', 'implied_value_usd'));
      table.appendChild(el('thead', {}, head));
      var body = el('tbody', {});
      rows.forEach(function (r) {
        var nameCell = el('td', { class: 'name' },
          el('b', { text: r.name }),
          r.watchlist ? el('span', { class: 'badge', text: 'watchlist' }) : null,
          el('small', { text: (r.category || 'Uncategorised') + ' \u00b7 ' + r.chains.slice(0, 3).join(', ') + (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '') }));
        var sig = el('td', {},
          el('span', { class: 'sig' }, el('i', {})),
          el('span', { class: 'num', text: String(r.signal) }));
        sig.querySelector('i').style.width = r.signal + '%';
        body.appendChild(el('tr', { onclick: function () { openDetail(r.slug); } },
          el('td', { class: 'num', text: String(r.rank) }),
          nameCell,
          el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
          el('td', { class: 'num ' + (r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
          el('td', { class: 'num', text: fmtAge(r.age_days) }),
          sig,
          el('td', { class: 'num imp', text: fmtUsd(r.implied_value_usd) })));
      });
      table.appendChild(body);
      holder.appendChild(table);
      holder.appendChild(el('p', { class: 'count', text: rows.length + ' of ' + D.board_size + ' ranked protocols shown. Click a row for its model breakdown and farm plan.' }));
    }
    renderTable();
  }

  function renderLive(panel) {
    panel.appendChild(el('p', { class: 'sub', text: 'These protocols already have a token: the radar does not rank them. Their market values are the calibration the pre-token board is priced from (median market cap to TVL, per category).' }));
    var table = el('table', {});
    table.appendChild(el('thead', {}, el('tr', {},
      el('th', { text: 'Protocol' }), el('th', { text: 'Market cap' }), el('th', { text: 'TVL' }), el('th', { text: 'mcap / TVL' }), el('th', { text: '7d' }))));
    var body = el('tbody', {});
    D.live.forEach(function (r) {
      body.appendChild(el('tr', {},
        el('td', { class: 'name' }, el('b', { text: r.name }), el('small', { text: (r.category || 'Uncategorised') + ' \u00b7 ' + r.chains.slice(0, 3).join(', ') })),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num', text: r.ratio === null ? 'n/a' : 'x' + r.ratio.toFixed(2) }),
        el('td', { class: 'num ' + (r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) })));
    });
    table.appendChild(body);
    panel.appendChild(table);
  }

  function renderModel(panel) {
    var grid = el('div', { class: 'model-grid' });
    var c1 = el('div', { class: 'model-card' },
      el('h3', { text: 'How an implied value is made' }),
      el('p', { text: 'implied = TVL x category multiple x growth multiplier x tenure multiplier x reach multiplier' }),
      el('ul', {},
        el('li', { text: 'Category multiple: the median market-cap-to-TVL ratio of this snapshot\'s live-token protocols in the same category (winsorised to x0.05..x20, at least 3 samples, else the global median x' + D.global_multiple.toFixed(2) + '). A pre-token lending market is priced like a lending market, not like a game.' }),
        el('li', { text: 'Growth multiplier: 1 + clamp(7-day TVL change, -50%, +100%) x 0.6, floored at 0.55. Momentum counts, a one-week spike cannot dominate.' }),
        el('li', { text: 'Tenure multiplier: 0.7 to 1.2 over four years tracked with no token. Time in market without a launch is evidence of a real product.' }),
        el('li', { text: 'Reach multiplier: +3% per extra chain, up to five. Distribution is worth something, not much.' })));
    var c2 = el('div', { class: 'model-card' },
      el('h3', { text: 'Who is on the board, and who is not' }),
      el('ul', {},
        el('li', { text: 'Every one of the ' + D.watchlist_size + ' watchlist protocols is ranked: the watchlist is the floor, never the ceiling.' }),
        el('li', { text: D.early_size + ' further pre-token protocols below the $' + (D.floor_usd / 1e6) + 'M floor are ranked too: the early finds are the point of a radar.' }),
        el('li', { text: 'Wrapped, staked and bridged products of tokens that already trade, versioned pools and exchanges are left off: they are claims on an existing token, not a launch to come.' }),
        el('li', { text: 'Protocols whose token already trades are never ranked; the Already trading view shows them at market values.' }),
        el('li', { text: 'The signal score (0-100) summarises TVL, growth, tenure, watchlist membership and reach. It orders nothing: implied value does.' })));
    var c3 = el('div', { class: 'model-card' },
      el('h3', { text: 'Category multiples from this snapshot' }));
    var mt = el('table', { class: 'mult' });
    mt.appendChild(el('thead', {}, el('tr', {}, el('th', { text: 'Category' }), el('th', { text: 'Median mcap/TVL' }), el('th', { text: 'Live samples' }))));
    var mb = el('tbody', {});
    D.category_multiples.forEach(function (m) {
      mb.appendChild(el('tr', {}, el('td', { text: m.category }), el('td', { class: 'num', text: 'x' + m.multiple.toFixed(2) }), el('td', { class: 'num', text: String(m.samples) })));
    });
    mt.appendChild(mb);
    c3.appendChild(mt);
    grid.appendChild(c1); grid.appendChild(c2); grid.appendChild(c3);
    panel.appendChild(grid);
  }

  function openDetail(slug) {
    state.selected = slug;
    var r = null;
    D.rows.forEach(function (x) { if (x.slug === slug) r = x; });
    if (!r) return;
    closeDetail();
    var wrap = el('div', { class: 'drawer-wrap', id: 'drawerWrap' });
    var drawer = el('div', { class: 'drawer' });
    drawer.appendChild(el('button', { class: 'close', text: '\u00d7', onclick: closeDetail }));
    drawer.appendChild(el('h2', { text: r.name }));
    drawer.appendChild(el('p', { class: 'sub', text: 'Rank #' + r.rank + ' \u00b7 ' + (r.category || 'Uncategorised') + ' \u00b7 ' + r.chains.join(', ') + (r.watchlist ? ' \u00b7 on the house watchlist' : ' \u00b7 early find below the watchlist floor') }));
    var kv = el('div', { class: 'kv' });
    [
      [fmtUsd(r.implied_value_usd), 'Implied value (model)'],
      [fmtUsd(r.tvl_usd), 'TVL'],
      [fmtPct(r.change_7d), 'TVL change, 7 days'],
      [fmtAge(r.age_days), 'Tracked with no token'],
      [String(r.signal) + ' / 100', 'Signal score'],
      ['x' + r.mult.toFixed(2), 'Category multiple'],
    ].forEach(function (s) { kv.appendChild(el('div', {}, el('b', { text: s[0] }), el('span', { text: s[1] }))); });
    drawer.appendChild(kv);
    drawer.appendChild(el('h3', { text: 'How this value is made' }));
    var f = el('p', { class: 'formula' });
    f.appendChild(document.createTextNode(fmtUsd(r.tvl_usd) + ' TVL x '));
    f.appendChild(el('b', { text: 'x' + r.mult.toFixed(2) + ' category' }));
    f.appendChild(document.createTextNode(' x '));
    f.appendChild(el('b', { text: 'x' + r.growth_mult.toFixed(2) + ' growth' }));
    f.appendChild(document.createTextNode(' x '));
    f.appendChild(el('b', { text: 'x' + r.tenure_mult.toFixed(2) + ' tenure' }));
    f.appendChild(document.createTextNode(' x '));
    f.appendChild(el('b', { text: 'x' + r.reach_mult.toFixed(2) + ' reach' }));
    f.appendChild(document.createTextNode(' = '));
    f.appendChild(el('b', { text: fmtUsd(r.implied_value_usd) }));
    drawer.appendChild(f);
    drawer.appendChild(el('h3', { text: 'Farm plan' }));
    var ol = el('ol', { class: 'steps' });
    r.steps.forEach(function (s) { ol.appendChild(el('li', { text: s })); });
    drawer.appendChild(ol);
    wrap.appendChild(drawer);
    wrap.addEventListener('click', function (ev) { if (ev.target === wrap) closeDetail(); });
    document.body.appendChild(wrap);
  }
  function closeDetail() {
    var w = document.getElementById('drawerWrap');
    if (w) w.remove();
  }

  function render() {
    Array.prototype.forEach.call(tabs.querySelectorAll('button'), function (b) {
      b.className = b.getAttribute('data-tab') === state.tab ? 'on' : '';
    });
    app.textContent = '';
    var panel = el('section', { class: 'panel' });
    if (state.tab === 'live') renderLive(panel);
    else if (state.tab === 'model') renderModel(panel);
    else renderBoard(panel);
    app.appendChild(panel);
    if (state.selected && state.tab === 'board') openDetail(state.selected);
  }
  render();
})();
