// Token Launch Radar dashboard. Reads window.RADAR from ../data.js (written by
// main.ts from the same board as board.json), renders the ranked board, and wires
// search, category/chain/confidence filters, watchlist/early toggles, sortable
// columns and a per-protocol detail view with the model breakdown + farm plan.
// No network, no framework: the page must render from disk exactly as screenshotted.
(function () {
  'use strict';
  var R = window.RADAR;
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  var money = function (x) {
    if (x >= 1e9) return '$' + (x / 1e9).toFixed(2) + 'B';
    if (x >= 1e6) return '$' + (x / 1e6).toFixed(1) + 'M';
    if (x >= 1e3) return '$' + Math.round(x / 1e3) + 'k';
    return '$' + Math.round(x);
  };
  var pct = function (x) {
    if (x == null) return '<span class="flat">n/a</span>';
    var cls = x > 0.05 ? 'up' : x < -0.05 ? 'down' : 'flat';
    return '<span class="' + cls + '">' + (x > 0 ? '+' : '') + x.toFixed(1) + '%</span>';
  };
  var age = function (days) {
    if (days == null) return '<span class="flat">unknown</span>';
    if (days >= 730) return (days / 365).toFixed(1) + ' yrs';
    if (days >= 60) return Math.round(days / 30.4) + ' mo';
    return days + ' d';
  };

  // ---------------------------------------------------------- header + stats
  $('meta').innerHTML =
    'Snapshot <b>' + esc(R.as_of) + '</b> · model <b>' + esc(R.model_version) + '</b><br>' +
    esc(R.source.replace(/^DefiLlama\s+/, 'Source: DefiLlama '));
  var top = R.rows[0];
  var earlyCount = R.rows.filter(function (r) { return !r.on_watchlist; }).length;
  var stats = [
    [R.universe, 'protocols in snapshot'],
    [R.watchlist_size, 'watchlist (all covered)'],
    [earlyCount, 'early finds below the floor'],
    [R.calibration.token_peers, 'live tokens calibrating multiples'],
    [money(top.implied_value_usd), 'top implied value: ' + top.name],
  ];
  $('stats').innerHTML = stats.map(function (s) {
    return '<div class="stat"><div class="v">' + esc(s[0]) + '</div><div class="k">' + esc(s[1]) + '</div></div>';
  }).join('');
  $('foot').textContent =
    'Board of ' + R.board_size + ' pre-token protocols from a snapshot of ' + R.universe +
    ' (floor ' + money(R.floor_usd) + ' TVL for the watchlist; the floor is a starting line, not the board). ' +
    'Implied values are this entry\'s claim from the stated model, with bands — not a promise that any token will exist.';

  // --------------------------------------------------------------- filters
  var cats = {}, chains = {};
  R.rows.forEach(function (r) {
    if (r.category) cats[r.category] = (cats[r.category] || 0) + 1;
    r.chains.forEach(function (c) { chains[c] = (chains[c] || 0) + 1; });
  });
  var fill = function (id, bag) {
    var sel = $(id);
    Object.keys(bag).sort().forEach(function (k) {
      var o = document.createElement('option');
      o.value = k; o.textContent = k + ' (' + bag[k] + ')';
      sel.appendChild(o);
    });
  };
  fill('cat', cats); fill('chain', chains);

  var state = { key: 'rank', dir: 1, selected: null };
  var confRank = { high: 3, medium: 2, low: 1 };

  function visible() {
    var q = $('q').value.trim().toLowerCase();
    var cat = $('cat').value, chain = $('chain').value, conf = $('conf').value;
    var watchOnly = $('watch').checked, earlyOnly = $('early').checked;
    var rows = R.rows.filter(function (r) {
      if (q && (r.name + ' ' + r.slug).toLowerCase().indexOf(q) === -1) return false;
      if (cat && r.category !== cat) return false;
      if (chain && r.chains.indexOf(chain) === -1) return false;
      if (conf && r.confidence !== conf) return false;
      if (watchOnly && !r.on_watchlist) return false;
      if (earlyOnly && r.on_watchlist) return false;
      return true;
    });
    var k = state.key;
    rows.sort(function (a, b) {
      var x = k === 'confidence' ? confRank[a.confidence] : a[k];
      var y = k === 'confidence' ? confRank[b.confidence] : b[k];
      if (x == null && y == null) return a.rank - b.rank;
      if (x == null) return 1;
      if (y == null) return -1;
      if (typeof x === 'string') return state.dir * x.localeCompare(y) || a.rank - b.rank;
      return state.dir * (x - y) || a.rank - b.rank;
    });
    return rows;
  }

  // ----------------------------------------------------------------- board
  function render() {
    var rows = visible();
    $('count').textContent = rows.length + ' of ' + R.rows.length + ' protocols shown' +
      (state.key !== 'rank' ? ' · sorted by ' + state.key.replace(/_/g, ' ') : ' · ranked by implied value');
    $('empty').hidden = rows.length > 0;
    $('rows').innerHTML = rows.map(function (r) {
      return '<tr data-slug="' + esc(r.slug) + '"' + (r.slug === state.selected ? ' class="selected"' : '') + '>' +
        '<td class="num rank">' + r.rank + '</td>' +
        '<td><span class="name">' + esc(r.name) + '</span>' +
          (r.on_watchlist ? '<span class="badge watch">WATCHLIST</span>' : '<span class="badge early">EARLY</span>') +
          '<div class="slug">' + esc(r.slug) + ' · ' + r.chains.length + (r.chains.length === 1 ? ' chain' : ' chains') + '</div></td>' +
        '<td>' + esc(r.category || '—') + '</td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td>' +
        '<td class="num">' + pct(r.change_7d) + '</td>' +
        '<td class="num">' + age(r.age_days) + '</td>' +
        '<td class="num value">' + money(r.implied_value_usd) + '</td>' +
        '<td class="band">' + money(r.band_low_usd) + ' – ' + money(r.band_high_usd) + '</td>' +
        '<td class="conf ' + r.confidence + '">' + r.confidence + '</td></tr>';
    }).join('');
    Array.prototype.forEach.call(document.querySelectorAll('#board th.sortable'), function (th) {
      var base = th.getAttribute('data-label') || th.textContent.replace(/[▲▼]/g, '').trim();
      th.setAttribute('data-label', base);
      th.innerHTML = esc(base) + (th.getAttribute('data-key') === state.key
        ? ' <span class="dir">' + (state.dir === 1 ? '▲' : '▼') + '</span>' : '');
    });
  }

  // ---------------------------------------------------------------- detail
  function detail(r) {
    state.selected = r.slug;
    var m = r.model;
    $('detail').innerHTML =
      '<h2>' + esc(r.name) + (r.on_watchlist ? '<span class="badge watch">WATCHLIST</span>' : '<span class="badge early">EARLY FIND</span>') + '</h2>' +
      '<p class="sub">Rank #' + r.rank + ' · ' + esc(r.category || 'Uncategorised') + ' · records no token' +
      (r.listed_at ? ' · tracked since ' + esc(r.listed_at) : '') + '</p>' +
      '<div class="bigvalue">' + money(r.implied_value_usd) + '</div>' +
      '<p class="bandline">implied token value · band ' + money(r.band_low_usd) + ' – ' + money(r.band_high_usd) +
      ' · <span class="conf ' + r.confidence + '">' + r.confidence + ' confidence</span></p>' +
      '<div class="formula">' + money(r.tvl_usd) + ' TVL × ' + m.category_multiple.toFixed(3) +
      ' category multiple (' + m.multiple_peers + ' live peer' + (m.multiple_peers === 1 ? '' : 's') + ') × ' + m.growth_factor.toFixed(3) +
      ' growth × ' + m.age_factor.toFixed(3) + ' tokenless age × ' + m.breadth_factor.toFixed(3) +
      ' chain breadth = <strong>' + money(r.implied_value_usd) + '</strong></div>' +
      '<dl class="kv">' +
      '<dt>TVL</dt><dd>' + money(r.tvl_usd) + '</dd>' +
      '<dt>TVL change, 7 days</dt><dd>' + (r.change_7d == null ? 'not reported' : (r.change_7d > 0 ? '+' : '') + r.change_7d.toFixed(2) + '%') + '</dd>' +
      '<dt>Tokenless for</dt><dd>' + (r.age_days == null ? 'unknown (no listing date)' : age(r.age_days) + ' (' + r.age_days + ' days)') + '</dd>' +
      '<dt>Category multiple</dt><dd>' + m.category_multiple.toFixed(3) + '× TVL, from ' + m.multiple_peers + ' peer' + (m.multiple_peers === 1 ? '' : 's') + '</dd>' +
      '</dl>' +
      '<h3>Chains</h3><div class="chains">' +
      r.chains.map(function (c) { return '<span class="chip">' + esc(c) + '</span>'; }).join('') + '</div>' +
      '<h3>Farm plan</h3><ol class="farm">' +
      r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>';
    render();
  }

  $('rows').addEventListener('click', function (ev) {
    var tr = ev.target.closest('tr[data-slug]');
    if (!tr) return;
    var r = R.rows.filter(function (x) { return x.slug === tr.getAttribute('data-slug'); })[0];
    if (r) detail(r);
  });
  document.querySelectorAll('#board th.sortable').forEach(function (th) {
    th.addEventListener('click', function () {
      var k = th.getAttribute('data-key');
      if (state.key === k) state.dir = -state.dir;
      else { state.key = k; state.dir = (k === 'name' || k === 'category' || k === 'rank') ? 1 : -1; }
      render();
    });
  });
  ['q', 'cat', 'chain', 'conf', 'watch', 'early'].forEach(function (id) {
    $(id).addEventListener('input', render);
    $(id).addEventListener('change', render);
  });
  var reset = function () {
    $('q').value = ''; $('cat').value = ''; $('chain').value = ''; $('conf').value = '';
    $('watch').checked = false; $('early').checked = false;
    state.key = 'rank'; state.dir = 1; render();
  };
  $('reset').addEventListener('click', reset);
  $('emptyReset').addEventListener('click', reset);

  // ------------------------------------------------- calibration + live set
  var cal = R.calibration;
  $('calibration').innerHTML =
    '<p class="fine">Global median mcap/TVL across ' + cal.token_peers + ' live tokens: <strong>' +
    cal.global_median.toFixed(3) + '×</strong> (p25 ' + cal.global_p25.toFixed(3) + '×, p75 ' +
    cal.global_p75.toFixed(3) + '×). Category multiples below are shrunk toward it by peer count.</p>' +
    '<table><thead><tr><th>Category</th><th class="num">Peers</th><th class="num">Median</th><th class="num">Used</th></tr></thead><tbody>' +
    cal.categories.slice(0, 12).map(function (c) {
      return '<tr><td>' + esc(c.category) + '</td><td class="num">' + c.peers + '</td>' +
        '<td class="num">' + c.median.toFixed(3) + '×</td><td class="num"><strong>' + c.used.toFixed(3) + '×</strong></td></tr>';
    }).join('') + '</tbody></table>';

  $('livetable').innerHTML =
    '<table><thead><tr><th>Protocol</th><th>Token</th><th>Category</th><th class="num">TVL</th>' +
    '<th class="num">Market cap</th><th class="num">Mcap / TVL</th></tr></thead><tbody>' +
    R.live.map(function (p) {
      return '<tr><td class="name">' + esc(p.name) + '</td><td>' + esc(p.symbol || '—') + '</td>' +
        '<td>' + esc(p.category || '—') + '</td><td class="num">' + money(p.tvl_usd) + '</td>' +
        '<td class="num">' + money(p.mcap_usd) + '</td><td class="num">' + p.mcap_tvl.toFixed(3) + '×</td></tr>';
    }).join('') + '</tbody></table>';

  // Deep-link hooks for screenshots and sharing: ?detail=<slug>, ?cat=, ?watch=1
  var params = new URLSearchParams(location.search);
  if (params.get('cat')) $('cat').value = params.get('cat');
  if (params.get('chain')) $('chain').value = params.get('chain');
  if (params.get('watch')) $('watch').checked = true;
  if (params.get('early')) $('early').checked = true;
  if (params.get('q')) $('q').value = params.get('q');
  render();
  var wanted = params.get('detail');
  var shown = visible();
  var first = wanted
    ? R.rows.filter(function (r) { return r.slug === wanted; })[0]
    : (shown[0] || R.rows[0]);
  if (first) detail(first);
})();
