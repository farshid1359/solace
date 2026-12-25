/* SOLACE renderer: SOLution-set Analysis & Certified Enumeration */
'use strict';

const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));
const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();

/* ------------------------------------------------------------------ theme */
let themePref = localStorageGet('solace-theme') || 'system';
function localStorageGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
function localStorageSet(k, v) { try { localStorage.setItem(k, v); } catch {} }

async function applyTheme() {
  await window.solace.setTheme(themePref);
  const t = themePref === 'system' ? await window.solace.theme() : themePref;
  document.documentElement.setAttribute('data-theme', t);
  replotAll();
}
window.solace.onThemeChanged(() => { if (themePref === 'system') applyTheme(); });

/* ------------------------------------------------------------------ toasts */
function toast(title, msg, kind = 'error') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.innerHTML = `<b></b><span></span>`;
  el.querySelector('b').textContent = title;
  el.querySelector('span').textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), kind === 'error' ? 9000 : 4500);
}

/* ------------------------------------------------------------------ navigation */
function showPage(name) {
  $$('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.page === name));
  $$('.page').forEach((p) => p.classList.toggle('active', p.id === `page-${name}`));
  setTimeout(() => replotAll(), 30);
  if (name === 'operator') ensureDiagram();
}
$$('.nav-item').forEach((b) => b.addEventListener('click', () => showPage(b.dataset.page)));
$$('[data-goto]').forEach((b) => b.addEventListener('click', () => showPage(b.dataset.goto)));
$$('#op-pivot button').forEach((b) => b.addEventListener('click', () => {
  $$('#op-pivot button').forEach((x) => x.classList.toggle('active', x === b));
  $$('.tabpane').forEach((p) => p.classList.toggle('active', p.id === b.dataset.tab));
  setTimeout(() => replotAll(), 30);
  if (b.dataset.tab === 'op-2d') ensureDiagram();
}));

/* ------------------------------------------------------------------ engine */
let engineReady = false;
let busy = 0;
function setEngine(state, text) {
  const dot = $('#engine-dot');
  dot.className = 'dot ' + state;
  $('#engine-text').textContent = text;
}
window.solace.onBackendStatus((s) => {
  if (s.state === 'ready') { engineReady = true; setEngine('ready', 'Engine ready'); onEngineReady(); }
  else if (s.state === 'starting') { engineReady = false; setEngine('busy', 'Starting engine…'); }
  else if (s.state === 'stopped') { engineReady = false; setEngine('', 'Engine stopped'); }
  else if (s.state === 'error') { setEngine('error', 'Engine error'); toast('Computation engine', s.message); }
});

async function run(cmd, params, onProgress) {
  busy++;
  setEngine('busy', 'Computing…');
  try {
    return await window.solace.run(cmd, params, onProgress);
  } finally {
    busy--;
    if (busy === 0 && engineReady) setEngine('ready', 'Engine ready');
  }
}
async function stopEngine() { await window.solace.restartBackend(); }

let problems = null;
let booted = false;
async function onEngineReady() {
  if (booted) return;
  booted = true;
  try {
    const info = await run('ping', {});
    $('#engine-detail').textContent = `Python ${info.python} · NumPy ${info.numpy} · SciPy ${info.scipy} · trained models ${info.models ? 'found' : 'missing'}`;
    $('#about-env').textContent = `Engine: Python ${info.python}; research folder: ${info.root}`;
    problems = await run('problems', {});
    buildDiscover();
    run('warmup', {}).catch(() => {});
  } catch (e) { toast('Could not initialise', e.message || String(e)); }
}

/* ------------------------------------------------------------------ plotting helpers */
function baseLayout(extra = {}) {
  const axis = { gridcolor: css('--chart-grid'), zerolinecolor: css('--chart-grid'), linecolor: css('--chart-axis'),
    tickfont: { color: css('--chart-axis'), size: 11 }, title: { font: { color: css('--text-2'), size: 12 } } };
  return Object.assign({
    paper_bgcolor: 'rgba(0,0,0,0)', plot_bgcolor: 'rgba(0,0,0,0)',
    font: { family: 'Segoe UI, system-ui, sans-serif', color: css('--text'), size: 12 },
    margin: { l: 52, r: 16, t: 10, b: 42 }, xaxis: { ...axis }, yaxis: { ...axis },
    showlegend: false, hoverlabel: { bgcolor: css('--card'), bordercolor: css('--stroke-strong'), font: { color: css('--text') } },
  }, extra);
}
const plotConfig = { displaylogo: false, responsive: true, modeBarButtonsToRemove: ['lasso2d', 'select2d', 'autoScale2d'] };
const replotters = new Map();
function plot(id, fnTracesLayout) {
  replotters.set(id, fnTracesLayout);
  const el = document.getElementById(id);
  if (!el || el.offsetParent === null) return;
  const [traces, layout] = fnTracesLayout();
  // dispose of any previous chart completely before drawing a new one
  if (el.classList.contains('js-plotly-plot')) Plotly.purge(el);
  el.innerHTML = '';
  Plotly.newPlot(el, traces, layout, plotConfig);
}
function replotAll() { for (const [id, f] of replotters) plot(id, f); redrawThumbs(); }

function morseColor(k, kmax) {
  // sequential single-hue ramp (light -> dark in light mode; dark -> light in dark mode)
  const dark = document.documentElement.getAttribute('data-theme') === 'dark';
  const stops = dark ? ['#1f4f8c', '#3987e5', '#a9cbf0'] : ['#a9cbf0', '#2a78d6', '#0b2f5e'];
  const t = kmax <= 0 ? 0.5 : Math.min(1, Math.max(0, k / kmax));
  return lerpStops(stops, t);
}
function lerpStops(stops, t) {
  const seg = Math.min(stops.length - 2, Math.floor(t * (stops.length - 1)));
  const u = t * (stops.length - 1) - seg;
  const a = hex(stops[seg]), b = hex(stops[seg + 1]);
  return `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * u)).join(',')})`;
}
function hex(h) { h = h.replace('#', ''); return [0, 2, 4].map((i) => parseInt(h.substr(i, 2), 16)); }
function divergingScale() {
  return [[0, css('--series-1')], [0.5, css('--chart-mid')], [1, css('--series-2')]];
}
function divergingRGB(t) { // t in [0,1]
  return lerpStops([css('--series-1'), css('--chart-mid'), css('--series-2')], t);
}
const fmt = (x, d = 2) => (x === null || x === undefined ? '–' : (Math.abs(x) >= 1e4 || (Math.abs(x) < 1e-3 && x !== 0) ? x.toExponential(d) : x.toFixed(d)));
const fmtE = (x) => (x === null || x === undefined ? '–' : x.toExponential(1));

/* ------------------------------------------------------------------ 2D thumbnails */
const thumbs = []; // {canvas, data, N}
function drawThumb(canvas, u, N) {
  canvas.width = N; canvas.height = N;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(N, N);
  const m = Math.max(1e-12, ...u.map(Math.abs));
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const v = u[i * N + j];               // u[i, j] with x = i, y = j
    const rgb = divergingRGB(0.5 + 0.5 * v / m).match(/\d+/g).map(Number);
    const p = ((N - 1 - j) * N + i) * 4;  // y upwards
    img.data[p] = rgb[0]; img.data[p + 1] = rgb[1]; img.data[p + 2] = rgb[2]; img.data[p + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}
function redrawThumbs() { thumbs.forEach((t) => drawThumb(t.canvas, t.data, t.N)); }
function heatmapPlot(id, u, N, title) {
  plot(id, () => {
    const z = [];
    for (let j = 0; j < N; j++) { const row = []; for (let i = 0; i < N; i++) row.push(u[i * N + j]); z.push(row); }
    const m = Math.max(1e-12, ...u.map(Math.abs));
    const t = Array.from({ length: N }, (_, k) => (k + 1) / (N + 1));
    return [[{ type: 'heatmap', z, x: t, y: t, zmin: -m, zmax: m, colorscale: divergingScale(),
      colorbar: { thickness: 10, outlinewidth: 0, tickfont: { color: css('--chart-axis'), size: 10 } },
      hovertemplate: 'x=%{x:.3f}<br>y=%{y:.3f}<br>u=%{z:.3f}<extra></extra>' }],
      baseLayout({ margin: { l: 40, r: 10, t: 28, b: 36 }, title: { text: title, font: { size: 12, color: css('--text-2') }, x: 0.02 },
        xaxis: { ...baseLayout().xaxis, title: { text: 'x' }, constrain: 'domain' }, yaxis: { ...baseLayout().yaxis, title: { text: 'y' }, scaleanchor: 'x' } })];
  });
}
function gallery(hostId, sols, N, onSelect, labelFn) {
  const host = document.getElementById(hostId);
  host.innerHTML = '';
  sols.forEach((s, k) => {
    const d = document.createElement('div');
    d.className = 'thumb' + (k === 0 ? ' sel' : '');
    const c = document.createElement('canvas');
    d.appendChild(c);
    const cap = document.createElement('div'); cap.className = 'cap';
    cap.innerHTML = `<span>#${k + 1}</span><span>${labelFn(s)}</span>`;
    d.appendChild(cap);
    d.addEventListener('click', () => { host.querySelectorAll('.thumb').forEach((t) => t.classList.remove('sel')); d.classList.add('sel'); onSelect(k); });
    host.appendChild(d);
    thumbs.push({ canvas: c, data: s.u, N });
    drawThumb(c, s.u, N);
  });
}

/* ================================================================== CERTIFY & DISCOVER */
let dProblem = 'bratu';
let dValues = {};
let dResult = null;
let dSelected = 0;

function slider(host, p, value, onChange) {
  const wrap = document.createElement('div');
  wrap.className = 'field';
  wrap.innerHTML = `<div class="field-head"><label></label><span class="val"></span></div>
    <div class="slider-row"><input type="range"><input type="number"></div>`;
  wrap.querySelector('label').textContent = p.label;
  const r = wrap.querySelector('input[type=range]'), n = wrap.querySelector('input[type=number]');
  for (const el of [r, n]) { el.min = p.min; el.max = p.max; el.step = p.step; el.value = value; }
  const val = wrap.querySelector('.val');
  const set = (v) => {
    v = Math.min(p.max, Math.max(p.min, Number(v)));
    if (p.integer) v = Math.round(v);
    r.value = v; n.value = v; val.textContent = `${p.min} – ${p.max}`; onChange(v);
  };
  r.addEventListener('input', () => set(r.value));
  n.addEventListener('change', () => set(n.value));
  set(value);
  host.appendChild(wrap);
  return set;
}

function buildDiscover() {
  const list = $('#d-problems');
  list.innerHTML = '';
  for (const [key, p] of Object.entries(problems)) {
    const o = document.createElement('div');
    o.className = 'problem-opt' + (key === dProblem ? ' active' : '');
    o.innerHTML = `<span></span><span class="badge">${p.dim}D</span>`;
    o.querySelector('span').textContent = p.title;
    o.addEventListener('click', () => { dProblem = key; buildDiscover(); });
    list.appendChild(o);
  }
  const p = problems[dProblem];
  $('#d-equation').textContent = p.equation;
  $('#d-about').textContent = p.about;
  const host = $('#d-params');
  host.innerHTML = '';
  dValues = {};
  p.params.forEach((q) => slider(host, q, q.value, (v) => { dValues[q.key] = v; }));
}

$('#d-starts').addEventListener('input', (e) => { $('#d-starts-val').textContent = e.target.value; });

function setProgress(prefix, frac, text) {
  const bar = $(`#${prefix}-progress`);
  bar.classList.toggle('indeterminate', frac === null);
  bar.firstElementChild.style.width = frac === null ? '' : `${Math.round(100 * frac)}%`;
  if (frac === null) bar.firstElementChild.style.width = '';
  $(`#${prefix}-progress-text`).textContent = text;
}

$('#d-run').addEventListener('click', async () => {
  if (!engineReady) { toast('Engine not ready', 'The computation engine is still starting. Please wait a moment.'); return; }
  const starts = Number($('#d-starts').value);
  $('#d-run').disabled = true; $('#d-stop').disabled = false;
  setProgress('d', 0, 'Searching…');
  const t0 = performance.now();
  try {
    const res = await run('discover', { problem: dProblem, values: dValues, starts, deflation: $('#d-deflation').checked, seed: Date.now() % 100000 },
      (pr) => setProgress('d', pr.done / pr.total, `Initial guess ${pr.done} of ${pr.total} · ${pr.found} certified solution${pr.found === 1 ? '' : 's'} so far`));
    dResult = res; dSelected = 0;
    renderDiscover();
    setProgress('d', 1, `Done in ${res.elapsed.toFixed(1)} s. ${res.solutions.length} certified, pairwise distinct solution${res.solutions.length === 1 ? '' : 's'}.`);
    if (res.solutions.length) toast('Search complete', `${res.solutions.length} certified solution(s) found.`, 'success');
  } catch (e) {
    setProgress('d', 0, 'Stopped.');
    if (e && e.message && e.message !== 'Computation stopped.') toast('Computation failed', e.message);
  } finally {
    $('#d-run').disabled = false; $('#d-stop').disabled = true;
  }
});
$('#d-stop').addEventListener('click', stopEngine);

function renderDiscover() {
  const r = dResult;
  const sols = r.solutions;
  $('#t-sols').textContent = sols.length;
  $('#t-conv').textContent = r.converged;
  $('#t-conv-s').textContent = `of ${r.starts} initial guesses`;
  $('#t-sep').textContent = r.min_sep === null ? '–' : fmt(r.min_sep);
  $('#t-time').textContent = `${r.elapsed.toFixed(1)} s`;
  $('#d-export-csv').disabled = $('#d-export-json').disabled = !sols.length;
  const kmax = Math.max(1, ...sols.map((s) => (s.morse ?? 0)));
  // table
  const tb = $('#d-table'); tb.innerHTML = '';
  sols.forEach((s, k) => {
    const tr = document.createElement('tr');
    if (k === dSelected) tr.classList.add('sel');
    const col = s.morse === null ? css('--series-1') : morseColor(s.morse, kmax);
    tr.innerHTML = `<td><span class="swatch" style="background:${col}"></span> ${k + 1}</td><td><span class="chip ok">✓ certified</span></td>
      <td>${s.morse === null ? '–' : s.morse}</td><td>${fmt(s.umax, 3)}</td><td>${fmt(s.umin, 3)}</td><td>${fmtE(s.bound)}</td><td>${fmtE(s.Rmax)}</td><td>${fmtE(s.res)}</td>`;
    tr.addEventListener('click', () => { dSelected = k; renderDiscover(); });
    tb.appendChild(tr);
  });
  thumbs.length = 0;
  if (!sols.length) {
    replotters.delete('d-plot');
    $('#d-plot').innerHTML = '<div class="empty"><div>No certified solution found. Try more initial guesses or other parameters.</div></div>';
    $('#d-gallery').innerHTML = '';
    return;
  }
  if (r.dim === 1) {
    $('#d-gallery').innerHTML = '';
    $('#d-plot-hint').textContent = r.symmetric ? 'Colour = certified Morse index (lighter = more stable). Selected solution highlighted.' : 'Selected solution highlighted.';
    plot('d-plot', () => {
      const x = r.grid.x;
      const traces = sols.map((s, k) => ({
        x, y: s.u, type: 'scatter', mode: 'lines', name: `#${k + 1}`,
        line: { color: s.morse === null ? css('--series-1') : morseColor(s.morse, kmax), width: k === dSelected ? 3.2 : 1.6 },
        opacity: k === dSelected ? 1 : 0.75,
        hovertemplate: `#${k + 1}${s.morse === null ? '' : ' · Morse ' + s.morse}<br>x=%{x:.3f}<br>u=%{y:.4f}<extra></extra>`,
      }));
      return [traces, baseLayout({ xaxis: { ...baseLayout().xaxis, title: { text: 'x' } }, yaxis: { ...baseLayout().yaxis, title: { text: 'u(x)' } } })];
    });
  } else {
    $('#d-plot-hint').textContent = 'Click a thumbnail to enlarge it.';
    const N = r.grid.N;
    const show = (k) => { dSelected = k; heatmapPlot('d-plot', sols[k].u, N, `Solution #${k + 1}${sols[k].morse === null ? '' : ' · Morse index ' + sols[k].morse}`); highlightRow('#d-table', k); };
    gallery('d-gallery', sols, N, show, (s) => (s.morse === null ? '' : `M=${s.morse}`));
    show(Math.min(dSelected, sols.length - 1));
  }
}
function highlightRow(tbodySel, k) { $$(`${tbodySel} tr`).forEach((tr, i) => tr.classList.toggle('sel', i === k)); }

$('#d-export-json').addEventListener('click', async () => {
  if (!dResult) return;
  const p = await window.solace.saveFile(`SOLACE_${dResult.problem}.json`, JSON.stringify({ problem: dProblem, parameters: dValues, ...dResult }, null, 1));
  if (p) toast('Exported', p, 'success');
});
$('#d-export-csv').addEventListener('click', async () => {
  if (!dResult) return;
  const sols = dResult.solutions;
  const lines = ['solution,morse,error_bound,uniqueness_radius,residual,umax,umin'];
  sols.forEach((s, k) => lines.push([k + 1, s.morse ?? '', s.bound, s.Rmax, s.res, s.umax, s.umin].join(',')));
  lines.push('');
  if (dResult.dim === 1) {
    lines.push(['x', ...sols.map((_, k) => `u${k + 1}`)].join(','));
    dResult.grid.x.forEach((x, i) => lines.push([x, ...sols.map((s) => s.u[i])].join(',')));
  } else {
    const N = dResult.grid.N;
    lines.push(['i', 'j', 'x', 'y', ...sols.map((_, k) => `u${k + 1}`)].join(','));
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) lines.push([i, j, (i + 1) / (N + 1), (j + 1) / (N + 1), ...sols.map((s) => s.u[i * N + j])].join(','));
  }
  const p = await window.solace.saveFile(`SOLACE_${dResult.problem}.csv`, lines.join('\n'));
  if (p) toast('Exported', p, 'success');
});

/* ================================================================== OPERATOR 1D */
const RD = { D: 0.01, KAP: 0.7, N: 127 };
RD.H = 2 / (RD.N + 1);
RD.X = Array.from({ length: RD.N }, (_, i) => -1 + RD.H * (i + 1));
const o1 = { A: 1.0, w: 5.0, phi: 0.6 };
const o1set = {};
function rdForcing(A, w, phi) {
  return RD.X.map((x) => {
    const s = Math.sin(w * x + phi), c = Math.cos(w * x + phi);
    const upp = A * (6 * w * w * s * c * c - 3 * w * w * s ** 3);
    return RD.D * upp + RD.KAP * Math.tanh(A * s ** 3);
  });
}
function plotForcing() {
  plot('o1-forcing', () => [[{ x: RD.X, y: rdForcing(o1.A, o1.w, o1.phi), type: 'scatter', mode: 'lines', line: { color: css('--series-1'), width: 2 },
    hovertemplate: 'x=%{x:.3f}<br>f=%{y:.3f}<extra></extra>' }],
  baseLayout({ xaxis: { ...baseLayout().xaxis, title: { text: 'x' } }, yaxis: { ...baseLayout().yaxis, title: { text: 'f(x)' } } })]);
}
(() => {
  const host = $('#o1-params');
  const specs = [
    { key: 'A', label: 'Amplitude A', min: 0.6, max: 1.4, step: 0.01 },
    { key: 'w', label: 'Frequency w', min: 2, max: 7, step: 0.05 },
    { key: 'phi', label: 'Phase φ', min: 0, max: 3.14, step: 0.01 },
  ];
  specs.forEach((p) => { o1set[p.key] = slider(host, p, o1[p.key], (v) => { o1[p.key] = v; plotForcing(); }); });
})();
$('#o1-M').addEventListener('input', (e) => { $('#o1-M-val').textContent = e.target.value; });
$('#o1-random').addEventListener('click', () => {
  o1set.A(0.6 + 0.8 * Math.random()); o1set.w(2 + 5 * Math.random()); o1set.phi(Math.PI * Math.random());
});
$('#o1-stop').addEventListener('click', stopEngine);
$('#o1-run').addEventListener('click', async () => {
  if (!engineReady) { toast('Engine not ready', 'Please wait for the computation engine to start.'); return; }
  $('#o1-run').disabled = true; $('#o1-stop').disabled = false;
  setProgress('o1', null, 'Running…');
  try {
    const compare = $('#o1-compare').checked ? Number($('#o1-M').value) : 0;
    const r = await run('rd_predict', { ...o1, compare }, (p) => setProgress('o1', null, p.stage));
    renderO1(r, compare);
    setProgress('o1', 1, `Done. ${r.operator.solutions.length} certified solutions from ${r.operator.slots.length} network proposals.`);
  } catch (e) {
    setProgress('o1', 0, 'Stopped.');
    if (e && e.message && e.message !== 'Computation stopped.') toast('Computation failed', e.message);
  } finally { $('#o1-run').disabled = false; $('#o1-stop').disabled = true; }
});
function renderO1(r, compare) {
  const op = r.operator, sols = op.solutions;
  $('#o1-t-sols').textContent = sols.length;
  $('#o1-t-its').textContent = op.newton_its;
  $('#o1-t-time').textContent = `${(op.t_total * 1000).toFixed(0)} ms`;
  if (r.baseline) {
    $('#o1-t-base').textContent = r.baseline.found;
    $('#o1-t-base-s').textContent = `M = ${compare} starts · ${r.baseline.newton_its} Newton its · ${(r.baseline.t_total * 1000).toFixed(0)} ms`;
  } else { $('#o1-t-base').textContent = '–'; $('#o1-t-base-s').textContent = 'comparison off'; }
  const kmax = Math.max(1, ...sols.map((s) => s.morse ?? 0));
  const ax = (t) => ({ ...baseLayout().yaxis, title: { text: t } });
  plot('o1-slots', () => [op.slots.map((u, k) => ({ x: r.x, y: u, type: 'scatter', mode: 'lines', line: { color: css('--series-1'), width: 1.4 },
    hovertemplate: `proposal ${k + 1} (p=${op.slot_p[k].toFixed(2)})<extra></extra>` })),
  baseLayout({ xaxis: { ...baseLayout().xaxis, title: { text: 'x' } }, yaxis: ax('u') })]);
  plot('o1-sols', () => [sols.map((s, k) => ({ x: r.x, y: s.u, type: 'scatter', mode: 'lines', line: { color: morseColor(s.morse ?? 0, kmax), width: 1.8 },
    hovertemplate: `#${k + 1} · Morse ${s.morse}<extra></extra>` })),
  baseLayout({ xaxis: { ...baseLayout().xaxis, title: { text: 'x' } }, yaxis: ax('u') })]);
  const tb = $('#o1-table'); tb.innerHTML = '';
  sols.forEach((s, k) => {
    const tr = document.createElement('tr');
    const agree = s.pred_morse === Math.min(s.morse, 5);
    tr.innerHTML = `<td><span class="swatch" style="background:${morseColor(s.morse ?? 0, kmax)}"></span> ${k + 1}</td><td><span class="chip ok">✓ certified</span></td>
      <td>${s.morse ?? '–'}</td><td>${s.pred_morse}${agree ? '' : ' <span class="chip">differs</span>'}</td><td>${fmt(s.umax, 3)}</td><td>${fmtE(s.bound)}</td><td>${fmtE(s.Rmax)}</td>`;
    tb.appendChild(tr);
  });
}

/* ================================================================== OPERATOR 2D */
let diagram = null;
let o2s = 800;
function setS(v) {
  o2s = Math.min(1000, Math.max(0, Math.round(Number(v) / 5) * 5));
  $('#o2-s').value = o2s; $('#o2-s-num').value = o2s; $('#o2-s-val').textContent = o2s;
  if (diagram) drawDiagram();
}
$('#o2-s').addEventListener('input', (e) => setS(e.target.value));
$('#o2-s-num').addEventListener('change', (e) => setS(e.target.value));
$('#o2-M').addEventListener('input', (e) => { $('#o2-M-val').textContent = e.target.value; });
$('#o2-stop').addEventListener('click', stopEngine);

async function ensureDiagram() {
  if (diagram || !engineReady) return;
  try { diagram = await run('sq_diagram', {}); drawDiagram(); } catch {}
}
function drawDiagram() {
  plot('o2-diagram', () => {
    const xs = [], ys = [], cs = [];
    let kmax = 1;
    diagram.sweep.forEach((r) => r.sols.forEach(([, mean, mo]) => { kmax = Math.max(kmax, mo ?? 0); }));
    diagram.sweep.forEach((r) => r.sols.forEach(([, mean, mo]) => { xs.push(r.s); ys.push(mean); cs.push(morseColor(mo ?? 0, kmax)); }));
    const ref = { x: [], y: [] };
    diagram.ref.forEach((r) => r.sols.forEach(([, mean]) => { ref.x.push(r.s); ref.y.push(mean); }));
    return [[
      { x: ref.x, y: ref.y, type: 'scatter', mode: 'markers', marker: { size: 6, color: 'rgba(0,0,0,0)', line: { color: css('--stroke-strong'), width: 1 } }, hoverinfo: 'skip' },
      { x: xs, y: ys, type: 'scatter', mode: 'markers', marker: { size: 4, color: cs }, hovertemplate: 's=%{x}<br>mean u=%{y:.2f}<extra></extra>' },
    ], baseLayout({ margin: { l: 46, r: 10, t: 8, b: 40 }, xaxis: { ...baseLayout().xaxis, title: { text: 's' } }, yaxis: { ...baseLayout().yaxis, title: { text: 'mean of u' } },
      shapes: [{ type: 'line', x0: o2s, x1: o2s, yref: 'paper', y0: 0, y1: 1, line: { color: css('--accent'), width: 2, dash: 'dot' } }] })];
  });
  const el = $('#o2-diagram');
  if (el && el.on) {   // handlers are removed when a chart is redrawn, so attach them each time
    el.removeAllListeners && el.removeAllListeners('plotly_click');
    el.on('plotly_click', (ev) => { if (ev.points && ev.points[0]) setS(ev.points[0].x); });
  }
}
$('#o2-run').addEventListener('click', async () => {
  if (!engineReady) { toast('Engine not ready', 'Please wait for the computation engine to start.'); return; }
  $('#o2-run').disabled = true; $('#o2-stop').disabled = false;
  setProgress('o2', null, 'Running…');
  try {
    const compare = $('#o2-compare').checked ? Number($('#o2-M').value) : 0;
    const r = await run('sq_predict', { s: o2s, compare }, (p) => setProgress('o2', null, p.stage));
    renderO2(r, compare);
    setProgress('o2', 1, `Done. ${r.operator.solutions.length} certified solutions at s = ${r.s}.`);
  } catch (e) {
    setProgress('o2', 0, 'Stopped.');
    if (e && e.message && e.message !== 'Computation stopped.') toast('Computation failed', e.message);
  } finally { $('#o2-run').disabled = false; $('#o2-stop').disabled = true; }
});
function renderO2(r, compare) {
  const op = r.operator, sols = op.solutions;
  $('#o2-t-sols').textContent = sols.length;
  $('#o2-t-its').textContent = op.newton_its;
  $('#o2-t-time').textContent = `${op.t_total.toFixed(2)} s`;
  if (r.baseline) {
    $('#o2-t-base').textContent = r.baseline.found;
    $('#o2-t-base-s').textContent = `M = ${compare} starts · ${r.baseline.newton_its} Newton its · ${r.baseline.t_total.toFixed(2)} s`;
  } else { $('#o2-t-base').textContent = '–'; $('#o2-t-base-s').textContent = 'comparison off'; }
  thumbs.length = 0;
  if (!sols.length) { $('#o2-gallery').innerHTML = ''; return; }
  const ext = (s) => { const mn = Math.min(...s.u), mx = Math.max(...s.u); return Math.abs(mn) > Math.abs(mx) ? `min ${mn.toFixed(1)}` : `max ${mx.toFixed(1)}`; };
  const show = (k) => heatmapPlot('o2-main', sols[k].u, r.N, `Solution #${k + 1} · Morse ${sols[k].morse} · ${ext(sols[k])}`);
  gallery('o2-gallery', sols, r.N, show, (s) => `M=${s.morse}`);
  show(0);
}

/* ================================================================== settings */
$$('input[name=theme]').forEach((r) => {
  r.checked = r.value === themePref;
  r.addEventListener('change', () => { themePref = r.value; localStorageSet('solace-theme', themePref); applyTheme(); });
});
$('#restart-engine').addEventListener('click', async () => { booted = false; await stopEngine(); });

/* ================================================================== start */
applyTheme().then(() => plotForcing());
