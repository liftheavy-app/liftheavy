import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

const SUPABASE_JS = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.2/+esm';

/* ---------- helpers ---------- */
const $ = id => document.getElementById(id);
const main = $('main');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const today = () => ymd(new Date());
const fmtDate = s => { const p = String(s).split('-').map(Number); if (p.length < 3) return s; return new Date(p[0], p[1] - 1, p[2]).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }); };
const num = v => { const s = String(v ?? '').trim().replace(',', '.'); if (!s) return null; const n = Number(s); return Number.isFinite(n) ? n : null; };
const norm = s => String(s || '').trim().toLowerCase();
const initials = s => String(s || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();
const ytId = u => { const m = String(u || '').match(/(?:youtu\.be\/|[?&]v=|\/shorts\/|\/embed\/|\/live\/)([\w-]{11})/); return m ? m[1] : ''; };
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }));
const ls = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* storage full or blocked */ } },
};
let stT = 0;
const status = t => { $('st').textContent = t; clearTimeout(stT); if (t === 'Saved') stT = setTimeout(() => { $('st').textContent = ''; }, 2000); };

/* ---------- state ---------- */
let sb = null, user = null, ready = false, editing = false, dirty = false;
let tab = ls.get('lh-tab');
const S = { days: [], exercises: [], sessions: [], set_logs: [], exercise_notes: [] };
const openHist = {};
const dayList = () => [...S.days].sort((a, b) => (a.position - b.position) || String(a.created_at).localeCompare(String(b.created_at)));
const exOf = dayId => S.exercises.filter(e => e.day_id === dayId).sort((a, b) => a.position - b.position);
const curDay = () => { const ds = dayList(); return ds.find(d => d.id === tab) || ds[0]; };
const put = (arr, row) => { const i = arr.findIndex(x => x.id === row.id); if (i < 0) arr.push(row); else arr[i] = row; };

/* ---------- outbox: every change is queued locally, then synced ---------- */
const ORDER = ['days', 'exercises', 'sessions', 'set_logs', 'exercise_notes'];
let outbox = {}, flushing = false, flushT = 0, cacheT = 0;
const obKey = () => 'lh-outbox-' + user.id;
const cacheKey = () => 'lh-cache-' + user.id;
function persist() {
  ls.set(obKey(), JSON.stringify(outbox));
  clearTimeout(cacheT); cacheT = setTimeout(() => ls.set(cacheKey(), JSON.stringify(S)), 400);
}
function queue(t, op, data) { const id = op === 'del' ? data : data.id; outbox[t + ':' + id] = { t, op, data }; persist(); schedule(); }
function upsertLocal(t, row) { put(S[t], row); queue(t, 'up', row); }
function deleteLocal(t, id) { S[t] = S[t].filter(x => x.id !== id); queue(t, 'del', id); }
function schedule(ms = 700) { clearTimeout(flushT); flushT = setTimeout(flush, ms); }
const permanent = e => e && e.code && /^(23|42|22|PGRST)/.test(String(e.code));
async function flush() {
  if (flushing || !user || !sb) return;
  const items = Object.entries(outbox);
  if (!items.length) return;
  flushing = true; status('Saving…');
  let failed = false;
  const drop = batch => { for (const [k, v] of batch) if (outbox[k] === v) delete outbox[k]; };
  try {
    for (const t of ORDER) {
      const batch = items.filter(([, v]) => v.op === 'up' && v.t === t);
      if (!batch.length) continue;
      const { error } = await sb.from(t).upsert(batch.map(([, v]) => v.data));
      if (error && !permanent(error)) { failed = true; break; }
      if (error) console.warn('Dropped change that the server refused', t, error);
      drop(batch);
    }
    if (!failed) for (const t of [...ORDER].reverse()) {
      const batch = items.filter(([, v]) => v.op === 'del' && v.t === t);
      if (!batch.length) continue;
      const { error } = await sb.from(t).delete().in('id', batch.map(([, v]) => v.data));
      if (error && !permanent(error)) { failed = true; break; }
      drop(batch);
    }
  } catch (e) { failed = true; }
  persist(); flushing = false;
  if (failed) { status(navigator.onLine ? 'Not saved yet, retrying' : 'Offline, will save when back online'); schedule(15000); }
  else if (Object.keys(outbox).length) schedule(300);
  else status('Saved');
}
function saveNow() { const a = document.activeElement; if (a && a.blur) a.blur(); clearTimeout(flushT); if (Object.keys(outbox).length) flush(); else status('Saved'); }

/* ---------- loading ---------- */
async function fetchAll(t, col) {
  let out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from(t).select('*').order(col, { ascending: true }).range(from, from + 999);
    if (error) throw error;
    out = out.concat(data || []);
    if (!data || data.length < 1000) break;
  }
  return out;
}
function applyOutbox() { for (const v of Object.values(outbox)) { if (v.op === 'up') put(S[v.t], v.data); else S[v.t] = S[v.t].filter(x => x.id !== v.data); } }
async function load() {
  try {
    const [d, e, s, l, n] = await Promise.all([fetchAll('days', 'position'), fetchAll('exercises', 'position'), fetchAll('sessions', 'performed_on'), fetchAll('set_logs', 'created_at'), fetchAll('exercise_notes', 'created_at').catch(() => null)]);
    S.days = d; S.exercises = e; S.sessions = s; S.set_logs = l; S.exercise_notes = n || S.exercise_notes || [];
    ls.set(cacheKey(), JSON.stringify(S));
  } catch (err) {
    const c = ls.get(cacheKey());
    if (!c) throw err;
    Object.assign(S, JSON.parse(c));
    S.exercise_notes = S.exercise_notes || [];
    status('Offline, showing your saved copy');
  }
  applyOutbox();
  ready = true;
}

/* ---------- workout data helpers ---------- */
// The active session is today's unfinished one. Once finished, the day starts fresh.
function todaySession(day, create) {
  let s = S.sessions.find(x => x.day_id === day.id && x.performed_on === today() && !x.finished_at);
  if (!s && create) { s = { id: uuid(), user_id: user.id, day_id: day.id, day_name: day.name, performed_on: today(), started_at: null, finished_at: null, created_at: new Date().toISOString() }; upsertLocal('sessions', s); }
  return s;
}
const logsOf = (sid, exId) => S.set_logs.filter(l => l.session_id === sid && l.exercise_id === exId);
const logFor = (sid, exId, n) => S.set_logs.find(l => l.session_id === sid && l.exercise_id === exId && l.set_number === n);
function setEntry(day, ex, n, patch) {
  let s = todaySession(day, true);
  if (!s.started_at) { s = { ...s, started_at: new Date().toISOString() }; upsertLocal('sessions', s); renderWorkoutBar(day); }
  const cur = logFor(s.id, ex.id, n) || { id: uuid(), user_id: user.id, session_id: s.id, exercise_id: ex.id, exercise_name: ex.name, set_number: n, weight: null, reps: null, done: false };
  const row = { ...cur, ...patch, exercise_name: ex.name, updated_at: new Date().toISOString() };
  upsertLocal('set_logs', row);
  return row;
}
const noteFor = (sid, exId) => S.exercise_notes.find(n => n.session_id === sid && n.exercise_id === exId);
function setNote(day, ex, text) {
  const s = todaySession(day, true);
  const cur = noteFor(s.id, ex.id) || { id: uuid(), user_id: user.id, session_id: s.id, exercise_id: ex.id, exercise_name: ex.name, note: '' };
  upsertLocal('exercise_notes', { ...cur, note: text, exercise_name: ex.name, updated_at: new Date().toISOString() });
}
const hasNote = n => String(n.note || '').trim() !== '';
const hasData = l => l.weight != null || l.reps != null;
function pastFor(ex, skipSid) {
  const sess = new Map(S.sessions.map(s => [s.id, s])), by = new Map();
  for (const l of S.set_logs) {
    if (l.session_id === skipSid || !hasData(l)) continue;
    if (!(l.exercise_id === ex.id || norm(l.exercise_name) === norm(ex.name))) continue;
    const s = sess.get(l.session_id); if (!s) continue;
    if (!by.has(s.id)) by.set(s.id, { date: s.performed_on, at: s.created_at || '', sets: [] });
    by.get(s.id).sets.push(l);
  }
  for (const n of S.exercise_notes) {
    if (n.session_id === skipSid || !hasNote(n)) continue;
    if (!(n.exercise_id === ex.id || norm(n.exercise_name) === norm(ex.name))) continue;
    const s = sess.get(n.session_id); if (!s) continue;
    if (!by.has(s.id)) by.set(s.id, { date: s.performed_on, at: s.created_at || '', sets: [] });
    by.get(s.id).note = n.note.trim();
  }
  return [...by.values()].map(p => (p.sets.sort((a, b) => a.set_number - b.set_number), p))
    .sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : String(b.at).localeCompare(String(a.at)));
}
const setTxt = l => l.weight == null ? `${l.reps} reps` : `${l.reps ?? '?'} × ${l.weight} lb`;

/* ---------- workout start, finish and accomplishments ---------- */
const fmtNum = n => Number(n).toLocaleString(undefined, { maximumFractionDigits: 1 });
const fmtDur = ms => { const m = Math.max(1, Math.round(ms / 60000)); return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + (m % 60) + ' min'; };
const clock = ms => { const t = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60); return (h ? h + ':' + pad(m) : m) + ':' + pad(t % 60); };
const volume = L => L.reduce((t, l) => t + (Number(l.weight) || 0) * (Number(l.reps) || 0), 0);
function startWorkout(day) {
  const s = todaySession(day, true);
  if (!s.started_at) upsertLocal('sessions', { ...s, started_at: new Date().toISOString() });
  renderWorkoutBar(day);
}
function finishWorkout(day, b) {
  const s = todaySession(day, false), now = new Date().toISOString();
  if (!s || !S.set_logs.some(l => l.session_id === s.id && hasData(l))) { if (b) { b.textContent = 'Log at least one set first'; setTimeout(() => { if (b.isConnected) b.textContent = 'Finish workout'; }, 2500); } return; }
  const first = S.set_logs.filter(l => l.session_id === s.id).map(l => l.created_at || l.updated_at).filter(Boolean).sort()[0];
  const done = { ...s, started_at: s.started_at || first || now, finished_at: now };
  upsertLocal('sessions', done); saveNow();
  clearInterval(timerInt); clearTimeout(timerHide); $('timer').hidden = true;
  render(); showSummary(day, done);
}
function summarize(day, s) {
  const exs = exOf(day.id), mine = l => l.session_id === s.id && hasData(l);
  const todayLogs = S.set_logs.filter(mine);
  const prevS = S.sessions.filter(x => x.day_id === day.id && x.id !== s.id && x.performed_on <= s.performed_on && S.set_logs.some(l => l.session_id === x.id && hasData(l)))
    .sort((a, b) => a.performed_on < b.performed_on ? 1 : a.performed_on > b.performed_on ? -1 : String(b.created_at).localeCompare(String(a.created_at)))[0];
  const prevLogs = prevS ? S.set_logs.filter(l => l.session_id === prevS.id && hasData(l)) : [];
  const items = [];
  let shareT = 0, shareP = 0;
  for (const e of exs) {
    const match = l => l.exercise_id === e.id || norm(l.exercise_name) === norm(e.name);
    const T = todayLogs.filter(match), P = prevLogs.filter(match);
    if (!T.length || !P.length) continue;
    const ws = L => L.map(l => l.weight).filter(w => w != null).map(Number);
    const tw = ws(T).length ? Math.max(...ws(T)) : null, pw = ws(P).length ? Math.max(...ws(P)) : null;
    const reps = L => L.reduce((t, l) => t + (Number(l.reps) || 0), 0), tr = reps(T), pr = reps(P);
    const tv = volume(T), pv = volume(P), lines = [];
    shareT += tv; shareP += pv;
    let pb = false;
    if (tw != null && pw != null && tw > pw) {
      lines.push(`Heaviest set ${fmtNum(tw)} lb, up from ${fmtNum(pw)} lb`);
      const older = ws(S.set_logs.filter(l => l.session_id !== s.id && hasData(l) && match(l)));
      pb = !older.length || tw > Math.max(...older);
    }
    if (pr > 0 && tr > pr) lines.push(`${tr} total reps, up from ${pr}`);
    if (!lines.length && pv > 0 && tv > pv) lines.push(`${fmtNum(tv)} lb moved, up from ${fmtNum(pv)} lb`);
    if (lines.length) items.push({ name: e.name, lines, pb });
  }
  const start = s.started_at ? Date.parse(s.started_at) : null, end = s.finished_at ? Date.parse(s.finished_at) : Date.now();
  return { prevS, items, sets: todayLogs.length, vol: volume(todayLogs), shareT, shareP, dur: start ? end - start : null };
}
function showSummary(day, s) {
  const r = summarize(day, s);
  let acc = '';
  if (r.prevS) {
    const pct = r.shareP > 0 ? Math.round((r.shareT / r.shareP - 1) * 100) : 0;
    const overall = pct >= 1 ? `<li><b>Overall</b><span>${pct}% more weight moved on the exercises you also did last time</span></li>` : '';
    acc = `<h3>Accomplishments</h3><p class="meta">Compared with ${esc(fmtDate(r.prevS.performed_on))}</p>`
      + ((r.items.length || overall) ? `<ul class="acc">${r.items.map(i => `<li><b>${esc(i.name)}${i.pb ? '<span class="pb">New personal best</span>' : ''}</b>${i.lines.map(t => `<span>${esc(t)}</span>`).join('')}</li>`).join('')}${overall}</ul>`
        : '<p class="hint">No new highs this time. Showing up and getting the work in still counts.</p>');
  }
  $('sbody').innerHTML = `<h2>Workout complete</h2><p class="meta">${esc(day.name)} · ${esc(fmtDate(s.performed_on))}</p>
<div class="stats"><div class="stat"><b>${r.dur != null ? esc(fmtDur(r.dur)) : 'n/a'}</b>time</div><div class="stat"><b>${r.sets}</b>sets</div><div class="stat"><b>${esc(fmtNum(r.vol))}</b>lb moved</div></div>${acc}`;
  $('sum').hidden = false; $('sclose').focus();
}
function renderWorkoutBar(day) {
  const w = $('wbar');
  if (!day || editing || tab === 'history') { w.hidden = true; w.innerHTML = ''; return; }
  const s = todaySession(day, false);
  const left = !s || !s.started_at ? '<button type="button" class="wbtn" data-act="start">Start workout</button>'
    : `<span class="live" id="wel" data-start="${esc(s.started_at)}">${esc(clock(Date.now() - Date.parse(s.started_at)))}</span>`;
  w.innerHTML = left + '<button type="button" class="wbtn alt" data-act="rest90">90s rest</button>';
  w.hidden = false;
}
setInterval(() => { const el = $('wel'); if (el) el.textContent = clock(Date.now() - Date.parse(el.dataset.start)); }, 1000);

/* ---------- rendering ---------- */
function soon() { const a = document.activeElement; if (a && a.matches && a.matches('input,textarea')) { dirty = true; return; } render(); }
function render() {
  const ds = dayList();
  if (tab !== 'history' && !ds.some(d => d.id === tab)) tab = ds[0] ? ds[0].id : null;
  if (editing && tab === 'history') tab = ds[0] ? ds[0].id : null;
  $('tabs').innerHTML = ds.map(d => `<button type="button" data-tab="${esc(d.id)}" aria-current="${d.id === tab}">${esc(d.name || 'Untitled')}</button>`).join('')
    + (editing ? '<button type="button" data-act="addday">+ Day</button>' : (ds.length ? `<button type="button" data-tab="history" aria-current="${tab === 'history'}">History</button>` : ''));
  $('edit').hidden = false;
  $('bar').hidden = true;
  renderWorkoutBar(tab === 'history' ? null : curDay());
  if (tab === 'history') return renderHistory();
  const day = curDay();
  if (!day) {
    $('title').textContent = 'No workouts yet';
    $('sub').textContent = editing ? 'Add your first training day.' : 'Tap Edit to build your first training day.';
    main.innerHTML = editing ? '<div class="acts"><button type="button" class="btn pri" data-act="addday">Add a day</button></div>' : '';
    return;
  }
  tab = day.id;
  editing ? renderEdit(day) : renderDay(day);
}
function progress(day) {
  const s = todaySession(day, false), ex = exOf(day.id);
  let total = 0, done = 0;
  for (const e of ex) { const L = s ? logsOf(s.id, e.id) : []; total += Math.max(e.sets || 0, ...L.map(l => l.set_number)); done += L.filter(l => l.done).length; }
  $('sub').textContent = `${fmtDate(today())} · ${done} of ${total} sets done`;
  $('bar').hidden = false; $('bari').style.width = (total ? Math.round(done / total * 100) : 0) + '%';
}
function thumb(e) {
  const id = ytId(e.video_url);
  if (id) return `<button type="button" class="th play" data-act="video" data-yt="${esc(id)}" data-url="${esc(e.video_url)}" aria-label="Play ${esc(e.name)} form video"><img src="https://i.ytimg.com/vi/${encodeURIComponent(id)}/mqdefault.jpg" alt="" loading="lazy" onerror="this.remove()"></button>`;
  return `<div class="th" aria-hidden="true">${esc(initials(e.name))}</div>`;
}
function card(day, e) {
  const s = todaySession(day, false), past = pastFor(e, s && s.id), prev = past.find(p => p.sets.length), lastNote = past.find(p => p.note);
  const todayNote = (s && noteFor(s.id, e.id) || {}).note || '';
  let best = null; for (const p of past) for (const x of p.sets) if (x.weight != null && (best === null || x.weight > best)) best = x.weight;
  const L = s ? logsOf(s.id, e.id) : [];
  const n = Math.max(e.sets || 0, ...L.map(l => l.set_number), 1);
  let rows = '<div class="set hd"><span>Set</span><span>Reps</span><span></span><span>lb</span><span></span></div>';
  for (let i = 1; i <= n; i++) {
    const l = s && logFor(s.id, e.id, i), p = past.map(q => q.sets.find(x => x.set_number === i)).find(Boolean);
    const pw = p && p.weight != null ? p.weight : (e.target_weight || ''), pr = p && p.reps != null ? p.reps : (num(e.reps) ?? '');
    rows += `<div class="set${l && l.done ? ' done' : ''}" data-ex="${esc(e.id)}" data-n="${i}"><span>${i}</span>`
      + `<input inputmode="numeric" data-f="r" value="${esc(l && l.reps != null ? l.reps : '')}" placeholder="${esc(pr)}" aria-label="Set ${i} reps">`
      + `<span>×</span><input inputmode="decimal" data-f="w" value="${esc(l && l.weight != null ? l.weight : '')}" placeholder="${esc(pw)}" aria-label="Set ${i} pounds">`
      + `<button type="button" class="ok" data-act="tick" aria-pressed="${!!(l && l.done)}" aria-label="Set ${i} done">✓</button></div>`;
  }
  const hist = past.length ? `<button type="button" class="chip" data-act="hist" aria-expanded="${!!openHist[e.id]}">${openHist[e.id] ? 'Hide history' : 'History (' + past.length + ')'}</button>` : '';
  const vid = /^https:\/\//i.test(e.video_url || '') && !ytId(e.video_url) ? `<a class="chip" href="${esc(e.video_url)}" target="_blank" rel="noopener">Form video ↗</a>` : '';
  const histList = openHist[e.id] && past.length ? `<div class="hist">${past.slice(0, 30).map(p => `<p><b>${esc(fmtDate(p.date))}</b><span>${p.sets.map(x => esc(setTxt(x))).join(' · ')}</span>${p.note ? `<span class="hnote">“${esc(p.note)}”</span>` : ''}</p>`).join('')}</div>` : '';
  return `<section class="ex" data-card="${esc(e.id)}"><div class="top">${thumb(e)}<div><h2>${esc(e.name)}</h2><p class="meta">${esc(e.sets)} sets × ${esc(e.reps)}${e.rest_seconds ? ' · ' + esc(e.rest_seconds) + 's rest' : ''}${e.target_weight ? ' · ' + esc(e.target_weight) + ' lb' : ''}</p></div></div>`
    + (e.note ? `<p class="note">${esc(e.note)}</p>` : '')
    + (prev ? `<p class="last">Last time (${esc(fmtDate(prev.date))}): <b>${prev.sets.map(x => esc(setTxt(x))).join(' · ')}</b>${best !== null ? ' · Best ' + esc(best) + ' lb' : ''}</p>` : '')
    + (lastNote ? `<p class="lnote">Last note (${esc(fmtDate(lastNote.date))}): “${esc(lastNote.note)}”</p>` : '')
    + ((vid || hist) ? `<div class="links">${vid}${hist}</div>` : '') + histList
    + `<div class="sets">${rows}</div><button type="button" class="addset" data-act="addset" data-ex="${esc(e.id)}">+ Add set</button>`
    + `<label class="dn">Notes for today<textarea data-f="dnote" data-ex="${esc(e.id)}" rows="2" placeholder="How it felt, seat settings, form cues…">${esc(todayNote)}</textarea></label></section>`;
}
function renderDay(day) {
  $('title').textContent = day.name || 'Untitled';
  progress(day);
  const s = todaySession(day, false), ex = exOf(day.id);
  main.innerHTML = (ex.map(e => card(day, e)).join('') || '<p class="empty">No exercises yet. Tap Edit to add some.</p>')
    + (ex.length ? '<div class="acts"><button type="button" class="btn pri wide" data-act="finish">Finish workout</button></div>' : '');
}
function renderEdit(day) {
  $('title').textContent = 'Edit ' + (day.name || 'day');
  $('sub').textContent = 'Changes save as you type.';
  const ex = exOf(day.id);
  const ds = dayList(), di = ds.findIndex(d => d.id === day.id);
  main.innerHTML = `<div class="ex ed"><label>Day name<input class="nm" data-day="name" value="${esc(day.name)}"></label>`
    + (ds.length > 1 ? `<div class="acts">${di > 0 ? '<button type="button" class="btn" data-act="dayl">Move tab left</button>' : ''}${di < ds.length - 1 ? '<button type="button" class="btn" data-act="dayr">Move tab right</button>' : ''}</div>` : '') + '</div>'
    + ex.map((e, i) => `<section class="ex ed" data-card="${esc(e.id)}">
<div class="top">${thumb(e)}<label style="flex:1;margin:0">Exercise<input class="nm" data-k="name" value="${esc(e.name)}"></label></div>
<div class="row4"><label>Sets<input data-k="sets" inputmode="numeric" value="${esc(e.sets)}"></label><label>Reps<input data-k="reps" value="${esc(e.reps)}"></label><label>Rest (s)<input data-k="rest_seconds" inputmode="numeric" value="${esc(e.rest_seconds)}"></label><label>Weight (lb)<input data-k="target_weight" inputmode="decimal" value="${esc(e.target_weight)}"></label></div>
<label>Form video link<input data-k="video_url" type="url" inputmode="url" placeholder="Paste a YouTube link" value="${esc(e.video_url)}"></label>
<label>Notes<textarea data-k="note">${esc(e.note)}</textarea></label>
<div class="acts">${i ? '<button type="button" class="btn" data-act="up">Move up</button>' : ''}${i < ex.length - 1 ? '<button type="button" class="btn" data-act="down">Move down</button>' : ''}<button type="button" class="btn warn" data-act="delex">Delete</button></div>
</section>`).join('')
    + '<div class="acts"><button type="button" class="btn" data-act="addex">Add exercise</button><button type="button" class="btn warn" data-act="delday">Delete this day</button></div>'
    + '<div class="acts"><button type="button" class="btn pri wide" data-act="save">Save changes</button></div>';
}
function renderHistory() {
  $('title').textContent = 'History';
  const list = S.sessions.filter(s => S.set_logs.some(l => l.session_id === s.id && hasData(l)) || S.exercise_notes.some(n => n.session_id === s.id && hasNote(n)))
    .sort((a, b) => a.performed_on < b.performed_on ? 1 : a.performed_on > b.performed_on ? -1 : String(b.created_at).localeCompare(String(a.created_at)));
  $('sub').textContent = list.length ? `${list.length} workout${list.length > 1 ? 's' : ''} logged` : 'Your logged workouts will show up here.';
  main.innerHTML = list.map(s => {
    const order = exOf(s.day_id).map(e => e.id), groups = new Map();
    for (const l of S.set_logs) if (l.session_id === s.id && hasData(l)) { const k = l.exercise_id || 'n:' + norm(l.exercise_name); if (!groups.has(k)) groups.set(k, { name: l.exercise_name, id: l.exercise_id, sets: [] }); groups.get(k).sets.push(l); }
    for (const n of S.exercise_notes) if (n.session_id === s.id && hasNote(n)) { const k = n.exercise_id || 'n:' + norm(n.exercise_name); if (!groups.has(k)) groups.set(k, { name: n.exercise_name, id: n.exercise_id, sets: [] }); groups.get(k).note = n.note.trim(); }
    const items = [...groups.values()].sort((a, b) => { const x = order.indexOf(a.id), y = order.indexOf(b.id); return (x < 0 ? 99 : x) - (y < 0 ? 99 : y); });
    const dur = s.started_at && s.finished_at ? ' · ' + fmtDur(Date.parse(s.finished_at) - Date.parse(s.started_at)) : '';
    return `<section class="ex"><p class="meta">${esc(fmtDate(s.performed_on) + dur)}</p><h2>${esc(s.day_name || 'Workout')}</h2>`
      + items.map(g => `<p class="hl"><b>${esc(g.name)}</b>${g.sets.sort((a, b) => a.set_number - b.set_number).map(x => esc(setTxt(x))).join(' · ')}${g.note ? `<span class="hnote">“${esc(g.note)}”</span>` : ''}</p>`).join('')
      + `<div class="acts"><button type="button" class="btn" data-act="sumsess" data-id="${esc(s.id)}">Summary</button><button type="button" class="btn warn" data-act="delsess" data-id="${esc(s.id)}">Delete</button></div></section>`;
  }).join('') + `<div class="acts"><button type="button" class="btn link" data-act="signout">Sign out${user && user.email ? ' (' + esc(user.email) + ')' : ''}</button></div>`;
}

/* ---------- sign in ---------- */
function renderAuth(msg, isErr) {
  ready = false; editing = false;
  $('edit').hidden = true; $('tabs').innerHTML = ''; $('bar').hidden = true; $('wbar').hidden = true;
  $('title').textContent = 'Sign in';
  $('sub').textContent = 'Your workouts are saved to your own private account.';
  main.innerHTML = `<form id="authf" class="ex ed" novalidate>
<label>Email<input id="em" type="email" autocomplete="email" inputmode="email" required></label>
<label>Password<input id="pw" type="password" autocomplete="current-password" minlength="6" required></label>
<p id="amsg" class="hint${isErr ? ' err' : ''}"></p>
<div class="acts"><button class="btn pri wide" type="submit">Sign in</button></div>
<div class="acts"><button class="btn" type="button" data-act="signup">Create account</button></div></form>`;
  $('amsg').textContent = msg || '';
}
async function authAction(kind) {
  const em = $('em').value.trim(), pw = $('pw').value, msg = $('amsg');
  if (!em || pw.length < 6) { msg.className = 'hint err'; msg.textContent = 'Enter your email and a password of at least 6 characters.'; return; }
  msg.className = 'hint'; msg.textContent = kind === 'up' ? 'Creating your account…' : 'Signing in…';
  const res = kind === 'up'
    ? await sb.auth.signUp({ email: em, password: pw, options: { emailRedirectTo: location.origin + location.pathname } })
    : await sb.auth.signInWithPassword({ email: em, password: pw });
  if (res.error) { msg.className = 'hint err'; msg.textContent = res.error.message; return; }
  if (kind === 'up' && !res.data.session) { msg.textContent = 'Check your email and tap the confirmation link, then come back here and sign in.'; }
}

/* ---------- events ---------- */
document.addEventListener('focusout', () => setTimeout(() => { const a = document.activeElement; if (dirty && ready && !(a && a.matches && a.matches('input,textarea'))) { dirty = false; render(); } }, 0));
main.addEventListener('submit', ev => { ev.preventDefault(); if (ev.target.id === 'authf') authAction('in'); });
main.addEventListener('input', ev => {
  const t = ev.target, day = curDay();
  if (!ready || !day) return;
  if (!editing) {
    if (t.dataset.f === 'dnote') { const ex = S.exercises.find(x => x.id === t.dataset.ex); if (ex) setNote(day, ex, t.value); return; }
    const row = t.closest('.set'); if (!row || !t.dataset.f) return;
    const ex = S.exercises.find(x => x.id === row.dataset.ex); if (!ex) return;
    const v = num(t.value);
    setEntry(day, ex, +row.dataset.n, t.dataset.f === 'w' ? { weight: v } : { reps: v == null ? null : Math.round(v) });
    return;
  }
  if (t.dataset.day === 'name') { upsertLocal('days', { ...day, name: t.value }); const b = $('tabs').querySelector('[aria-current="true"]'); if (b) b.textContent = t.value || 'Untitled'; return; }
  const c = t.closest('[data-card]'), k = t.dataset.k; if (!c || !k) return;
  const ex = S.exercises.find(x => x.id === c.dataset.card); if (!ex) return;
  upsertLocal('exercises', { ...ex, [k]: (k === 'sets' || k === 'rest_seconds') ? (parseInt(t.value, 10) || 0) : t.value });
});
function arm(b, label) { if (b.dataset.armed) return true; b.dataset.armed = '1'; const old = b.textContent; b.textContent = label || 'Tap again to confirm'; setTimeout(() => { if (b.isConnected) { delete b.dataset.armed; b.textContent = old; } }, 3000); return false; }
function exRow(e, day, position) { return { id: e && e.id || uuid(), user_id: user.id, day_id: day.id, name: 'New exercise', sets: 3, reps: '10', rest_seconds: 90, target_weight: '', video_url: '', note: '', position, ...(e || {}) }; }
document.addEventListener('click', ev => {
  const b = ev.target.closest('button'); if (!b) return;
  if (b.dataset.tab) { tab = b.dataset.tab; ls.set('lh-tab', tab); render(); return; }
  const a = b.dataset.act; if (!a) return;
  if (a === 'signup') { authAction('up'); return; }
  if (a === 'retry') { start(); return; }
  if (!ready) return;
  if (a === 'signout') { if (!arm(b, 'Tap again to sign out')) return; sb.auth.signOut(); return; }
  if (a === 'video') {
    $('mbody').innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(b.dataset.yt)}?autoplay=1&playsinline=1&rel=0" title="Form video" allow="autoplay; encrypted-media; picture-in-picture; fullscreen"></iframe>`;
    $('mbody').parentElement.classList.toggle('tall', /\/shorts\//.test(b.dataset.url));
    $('mlink').href = b.dataset.url; $('modal').hidden = false; $('mclose').focus(); return;
  }
  const day = curDay();
  if (a === 'save') { setEdit(false); return; }
  if (a === 'addday') { const d = { id: uuid(), user_id: user.id, name: 'Day ' + (S.days.length + 1), position: Math.max(0, ...S.days.map(x => x.position || 0)) + 1 }; upsertLocal('days', d); tab = d.id; render(); return; }
  if (a === 'sumsess') { const s = S.sessions.find(x => x.id === b.dataset.id); if (s) showSummary(S.days.find(d => d.id === s.day_id) || { id: s.day_id, name: s.day_name || 'Workout' }, s); return; }
  if (a === 'delsess') { if (!arm(b, 'Tap again to delete')) return; const id = b.dataset.id; S.set_logs = S.set_logs.filter(l => l.session_id !== id); S.exercise_notes = S.exercise_notes.filter(n => n.session_id !== id); deleteLocal('sessions', id); render(); return; }
  if (!day) return;
  if (a === 'start') { startWorkout(day); return; }
  if (a === 'rest90') { startTimer(90); return; }
  if (a === 'finish') { finishWorkout(day, b); return; }
  if (a === 'tick') {
    const row = b.closest('.set'), ex = S.exercises.find(x => x.id === row.dataset.ex); if (!ex) return;
    const n = +row.dataset.n, wi = row.querySelector('[data-f=w]'), ri = row.querySelector('[data-f=r]'), s = todaySession(day, false), cur = s && logFor(s.id, ex.id, n);
    const done = !(cur && cur.done), patch = { done };
    if (done) {
      if (!wi.value.trim() && wi.placeholder !== '') { wi.value = wi.placeholder; patch.weight = num(wi.placeholder); }
      if (!ri.value.trim() && ri.placeholder !== '') { ri.value = ri.placeholder; const r = num(ri.placeholder); patch.reps = r == null ? null : Math.round(r); }
    }
    setEntry(day, ex, n, patch);
    b.setAttribute('aria-pressed', done); row.classList.toggle('done', done); progress(day);
    if (done) startTimer(ex.rest_seconds);
    return;
  }
  if (a === 'addset') { const ex = S.exercises.find(x => x.id === b.dataset.ex); if (!ex) return; const s = todaySession(day, false), L = s ? logsOf(s.id, ex.id) : []; setEntry(day, ex, Math.max(ex.sets || 0, ...L.map(l => l.set_number), 1) + 1, {}); render(); return; }
  if (a === 'addex') { const ex = exOf(day.id), e = exRow(null, day, Math.max(0, ...ex.map(x => x.position || 0)) + 1); upsertLocal('exercises', e); render(); const inp = main.querySelector(`[data-card="${e.id}"] [data-k="name"]`); if (inp) { inp.focus(); inp.select(); } return; }
  if (a === 'dayl' || a === 'dayr') {
    const ds = dayList(), i = ds.findIndex(d => d.id === day.id), j = a === 'dayl' ? i - 1 : i + 1;
    if (i < 0 || j < 0 || j >= ds.length) return;
    [ds[i], ds[j]] = [ds[j], ds[i]];
    ds.forEach((d, k) => { if (d.position !== k + 1) upsertLocal('days', { ...d, position: k + 1 }); });
    render(); return;
  }
  if (a === 'delday') { if (!arm(b, 'Tap again to delete this day')) return; for (const e of exOf(day.id)) deleteLocal('exercises', e.id); deleteLocal('days', day.id); tab = null; render(); return; }
  const c = b.closest('[data-card]'), ex = c && S.exercises.find(x => x.id === c.dataset.card); if (!ex) return;
  if (a === 'hist') { openHist[ex.id] = !openHist[ex.id]; render(); return; }
  const list = exOf(day.id), i = list.findIndex(x => x.id === ex.id);
  if (a === 'up' || a === 'down') {
    const j = a === 'up' ? i - 1 : i + 1; if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    list.forEach((x, k) => { if (x.position !== k) upsertLocal('exercises', { ...x, position: k }); });
    render(); return;
  }
  if (a === 'delex') { if (!arm(b, 'Tap again to delete')) return; deleteLocal('exercises', ex.id); render(); return; }
});
function setEdit(on) {
  editing = on; $('edit').setAttribute('aria-pressed', on); $('edit').textContent = on ? 'Save' : 'Edit';
  if (!on) saveNow();
  render(); window.scrollTo(0, 0);
}
$('edit').addEventListener('click', () => { if (ready) setEdit(!editing); });
function closeSum() { $('sum').hidden = true; }
$('sclose').addEventListener('click', closeSum);
$('sum').addEventListener('click', e => { if (e.target === $('sum')) closeSum(); });
function closeModal() { $('mbody').innerHTML = ''; $('modal').hidden = true; }
$('mclose').addEventListener('click', closeModal);
$('modal').addEventListener('click', e => { if (e.target === $('modal')) closeModal(); });
document.addEventListener('keydown', e => { if (e.key !== 'Escape') return; if (!$('modal').hidden) closeModal(); if (!$('sum').hidden) closeSum(); });
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState !== 'visible' || !user || !ready) return;
  flush();
  const a = document.activeElement;
  if (editing || Object.keys(outbox).length || (a && a.matches && a.matches('input,textarea'))) return;
  try { await load(); soon(); } catch { /* keep what is on screen */ }
});
window.addEventListener('online', () => flush());

/* ---------- rest timer ---------- */
let timerEnd = 0, timerInt = 0, timerHide = 0, actx = null, soundOn = ls.get('lh-sound') !== 'off';
// 'ambient' asks the phone to mix the beep with your music instead of pausing it.
function unlockAudio() {
  if (!soundOn) return;
  try { if (navigator.audioSession) navigator.audioSession.type = 'ambient'; } catch { /* older browsers */ }
  try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); if (actx.state === 'suspended') actx.resume(); } catch { actx = null; }
}
function paintSound() { $('tsound').textContent = soundOn ? 'Sound on' : 'Sound off'; $('tsound').setAttribute('aria-pressed', soundOn); }
function beep() {
  if (!actx || !soundOn) return;
  setTimeout(() => { try { actx.suspend(); } catch { /* ignore */ } }, 1200);
  try { const t = actx.currentTime; [0, 0.25, 0.5].forEach(o => { const g = actx.createGain(), os = actx.createOscillator(); os.frequency.value = 880; os.connect(g); g.connect(actx.destination); g.gain.setValueAtTime(0.0001, t + o); g.gain.exponentialRampToValueAtTime(0.35, t + o + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + o + 0.18); os.start(t + o); os.stop(t + o + 0.2); }); } catch { /* no sound available */ }
}
function startTimer(sec) { sec = parseInt(sec, 10) || 0; if (!sec) return; unlockAudio(); timerEnd = Date.now() + sec * 1000; clearTimeout(timerHide); $('timer').hidden = false; $('timer').classList.remove('go'); clearInterval(timerInt); tick(); timerInt = setInterval(tick, 250); }
function tick() {
  const left = Math.ceil((timerEnd - Date.now()) / 1000);
  if (left <= 0) {
    clearInterval(timerInt); $('tl').textContent = 'Rest is up'; $('tt').textContent = 'Next set'; $('timer').classList.add('go');
    beep(); try { navigator.vibrate && navigator.vibrate([250, 120, 250]); } catch { /* not supported */ }
    timerHide = setTimeout(() => { $('timer').hidden = true; }, 10000); return;
  }
  $('tl').textContent = 'Rest'; $('tt').textContent = Math.floor(left / 60) + ':' + pad(left % 60);
}
$('tplus').addEventListener('click', () => startTimer(Math.ceil(Math.max(0, timerEnd - Date.now()) / 1000) + 15));
$('tsound').addEventListener('click', () => { soundOn = !soundOn; ls.set('lh-sound', soundOn ? 'on' : 'off'); paintSound(); if (soundOn) unlockAudio(); });
paintSound();
$('tskip').addEventListener('click', () => { clearInterval(timerInt); clearTimeout(timerHide); $('timer').hidden = true; });

/* ---------- start ---------- */
async function start() {
  outbox = JSON.parse(ls.get(obKey()) || '{}');
  $('title').textContent = 'Loading your workouts…'; $('sub').textContent = ''; main.innerHTML = '';
  try { await load(); }
  catch (e) {
    $('title').textContent = 'Couldn’t load your workouts';
    $('sub').textContent = 'Check your connection and try again.';
    main.innerHTML = '<div class="acts"><button type="button" class="btn pri" data-act="retry">Try again</button></div>';
    return;
  }
  render(); flush();
}
async function boot() {
  if (window.__LH_MOCK__) sb = window.__LH_MOCK__;
  else {
    if (!SUPABASE_URL || !SUPABASE_ANON_KEY) { $('title').textContent = 'Almost ready'; $('sub').textContent = 'Add your Supabase project URL and key to config.js to start.'; return; }
    try { const { createClient } = await import(SUPABASE_JS); sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } }); }
    catch (e) { $('title').textContent = 'Couldn’t start LiftHeavy'; $('sub').textContent = 'Check your connection and reopen the app.'; return; }
  }
  const { data } = await sb.auth.getSession();
  sb.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_OUT') { user = null; renderAuth('You’re signed out.'); return; }
    if (session && (!user || user.id !== session.user.id)) { user = session.user; start(); }
  });
  if (data && data.session) { if (!user) { user = data.session.user; start(); } }
  else renderAuth();
}
boot();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
