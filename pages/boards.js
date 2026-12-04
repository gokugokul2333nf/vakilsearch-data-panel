import { useEffect, useRef, useState } from 'react';
import Layout, { rangeText } from '../components/Layout.js';
import { Card, Icon, Link, Load, nf, pc, useApi, useFilters } from '../components/ui.js';
import { FunnelBars } from '../components/charts.js';
import { BOARD, KINDS, MAX_STEPS, WINDOWS, stepLabel } from '../lib/boards.js';

const RANGES = [['today', 'Today'], ['yesterday', 'Yesterday'], ['7d', '7D'], ['30d', '30D'], ['90d', '3M'], ['180d', '6M']];
const letter = (i) => (i < 26 ? String.fromCharCode(65 + i) : `Z${i - 25}`);
const rid = () => Math.random().toString(36).slice(2, 10);

async function send(method, url, body) {
  const r = await fetch(url, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || 'Could not save'), { status: r.status });
  return j;
}

// ---------- small pieces ----------
function useOutside(open, close) {
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const h = (e) => { if (e.key === 'Escape' || (e.type === 'mousedown' && !ref.current?.contains(e.target))) close(); };
    document.addEventListener('mousedown', h); document.addEventListener('keydown', h);
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', h); };
  }, [open, close]);
  return ref;
}

function Dialog({ title, onClose, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const h = (e) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', h);
    ref.current?.querySelector('input,select,textarea')?.focus();
    return () => document.removeEventListener('keydown', h);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return <div className="dlg-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
    <div className="dlg" role="dialog" aria-modal="true" aria-label={title} ref={ref}><h2>{title}</h2>{children}</div>
  </div>;
}

function Menu({ items }) {
  const [open, setOpen] = useState(false);
  const ref = useOutside(open, () => setOpen(false));
  return <div className="pop" ref={ref}><button className="kebab" aria-label="Funnel actions" aria-expanded={open} onClick={() => setOpen(!open)}>⋮</button>
    {open && <div className="menu" style={{ minWidth: 170 }}>{items.filter(Boolean).map(([l, fn, off]) => <button key={l} disabled={off} onClick={() => { setOpen(false); fn(); }}>{l}</button>)}</div>}</div>;
}

// ---------- board editor ----------
function BoardDialog({ board, pages, services, onSave, onClose }) {
  const creating = !board.id;
  const [v, setV] = useState({ title: board.title || '', page: board.page || '', service: board.service || '', description: board.description || '', starter: true });
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const set = (patch) => setV({ ...v, ...patch });
  const save = async (e) => { e.preventDefault(); setBusy(true); setErr(''); try { await onSave(v); } catch (x) { setErr(x.message); setBusy(false); } };
  return <Dialog title={creating ? 'New funnel board' : 'Edit board'} onClose={onClose}>
    <form onSubmit={save}>
      <div className="row one"><label className="f">Landing page<input required list="bd-pages" value={v.page} onChange={(e) => set({ page: e.target.value })} placeholder="/ad-company-registration-india" /></label>
        <datalist id="bd-pages">{(pages || []).map((p) => <option key={p.v} value={p.v}>{`${nf(p.c)} visitors`}</option>)}</datalist></div>
      <div className="row"><label className="f">Title<input value={v.title} onChange={(e) => set({ title: e.target.value })} placeholder={v.page ? `${v.page} — Full Funnel` : 'Board title'} /></label>
        {creating ? <label className="f">Payment service<input value={v.service} onChange={(e) => set({ service: e.target.value.replace(/[^\d,]/g, '') })} placeholder="Detect from payments" /></label>
          : <label className="f">Payment service<select value={v.service} onChange={(e) => set({ service: e.target.value })}><option value="">Any service</option>{(services || []).map((s) => <option key={s.v} value={s.v}>{s.l}</option>)}{v.service && !(services || []).some((s) => s.v === v.service) && <option value={v.service}>Service {v.service}</option>}</select></label>}</div>
      <div className="row one"><label className="f">Description<textarea value={v.description} onChange={(e) => set({ description: e.target.value })} placeholder="e.g. url = ad-company-registration-india; payment = serviceId 1" /></label></div>
      {creating && <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}><input type="checkbox" checked={v.starter} onChange={(e) => set({ starter: e.target.checked })} />Start with suggested funnels (before lead, after lead, direct payment, full funnel, one per experiment variant on this page)</label>}
      <p className="hint">Steps marked “this board's page” and “board service” follow the page and service set here.</p>
      <div className="foot">{err && <span className="err" role="alert">{err}</span>}<button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn" disabled={busy || !v.page.trim()}>{busy ? 'Saving…' : creating ? 'Create board' : 'Save'}</button></div>
    </form>
  </Dialog>;
}

// ---------- funnel editor ----------
const NEW_STEP = { view: { kind: 'view', page: BOARD, match: 'exact' }, event: { kind: 'event', name: '', on: 'any' }, lead: { kind: 'lead', on: 'board' }, onboarding: { kind: 'onboarding' }, checkout: { kind: 'checkout', service: BOARD }, paid: { kind: 'paid', service: BOARD }, assigned: { kind: 'assigned', experiment: '', variant: '' } };

function StepArgs({ s, i, set, o, board }) {
  const svcName = (id) => o.services.find((x) => x.v === id)?.l || (id ? `Service ${id}` : '');
  if (s.kind === 'event') {
    return <div className="args">
      <input list="bd-events" aria-label={`Step ${i + 1} event`} value={s.name} onChange={(e) => set({ name: e.target.value })} placeholder="Event name, e.g. submit_click" />
      <select aria-label={`Step ${i + 1} where`} value={s.on} onChange={(e) => set({ on: e.target.value })} style={{ flex: '0 0 150px' }}><option value="any">on any page</option><option value="board">on this board's page</option></select>
    </div>;
  }
  if (s.kind === 'view') {
    const own = !s.page || s.page === BOARD;
    return <div className="args">
      <select aria-label={`Step ${i + 1} page`} value={own ? 'board' : s.match} onChange={(e) => set(e.target.value === 'board' ? { page: BOARD, match: 'exact' } : { page: own ? '' : s.page, match: e.target.value })} style={{ flex: '0 0 150px' }}>
        <option value="board">this board's page</option><option value="exact">page is</option><option value="contains">page contains</option></select>
      {!own && <input list="bd-pages2" aria-label={`Step ${i + 1} page path`} value={s.page} onChange={(e) => set({ page: e.target.value })} placeholder="/onboarding or qe-pay.vakilsearch.com/vs/checkout" />}
      {own && <input disabled value={board.page} aria-label="Board page" />}
    </div>;
  }
  if (s.kind === 'lead') return <div className="args"><select aria-label={`Step ${i + 1} where`} value={s.on} onChange={(e) => set({ on: e.target.value })}><option value="board">on this board's page</option><option value="any">on any page</option></select></div>;
  if (s.kind === 'checkout' || s.kind === 'paid') {
    return <div className="args"><select aria-label={`Step ${i + 1} service`} value={s.service} onChange={(e) => set({ service: e.target.value })}>
      <option value={BOARD}>Board service{board.service ? ` (${svcName(board.service)})` : ' (any)'}</option><option value="">Any service</option>
      {o.services.map((x) => <option key={x.v} value={x.v}>{x.l}</option>)}</select></div>;
  }
  if (s.kind === 'assigned') {
    const exp = o.experiments.find((x) => x.v === s.experiment);
    return <div className="args">
      <select aria-label={`Step ${i + 1} experiment`} value={s.experiment} onChange={(e) => set({ experiment: e.target.value, variant: '' })}><option value="">Pick an experiment…</option>
        {o.experiments.map((x) => <option key={x.v} value={x.v}>{x.v}{x.onPage ? ' (this page)' : ''}</option>)}{s.experiment && !exp && <option value={s.experiment}>{s.experiment}</option>}</select>
      <select aria-label={`Step ${i + 1} variant`} value={s.variant} onChange={(e) => set({ variant: e.target.value })} style={{ flex: '0 0 130px' }}><option value="">Any variant</option>
        {(exp?.variants || []).map((x) => <option key={x} value={x}>{x}</option>)}{s.variant && !(exp?.variants || []).includes(s.variant) && <option value={s.variant}>{s.variant}</option>}</select>
    </div>;
  }
  return <div className="args"><span className="hint" style={{ alignSelf: 'center' }}>Onboarding page view or onboarding step event, anywhere</span></div>;
}

function FunnelDialog({ funnel, board, options, onSave, onClose }) {
  const [v, setV] = useState(() => ({ id: funnel.id || rid(), title: funnel.title || '', window: funnel.window || 30, steps: (funnel.steps || [NEW_STEP.view, NEW_STEP.lead]).map((s) => ({ ...s, key: rid() })) }));
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const o = options || { events: [], pages: [], services: [], experiments: [] };
  const setStep = (i, patch) => setV({ ...v, steps: v.steps.map((s, k) => (k === i ? { ...s, ...patch } : s)) });
  const move = (i, d) => { const s = [...v.steps]; [s[i], s[i + d]] = [s[i + d], s[i]]; setV({ ...v, steps: s }); };
  const save = async (e) => { e.preventDefault(); setBusy(true); setErr(''); try { await onSave({ ...v, title: v.title.trim() || v.steps.map((s) => stepLabel(s, board)).join(' → ').slice(0, 140), steps: v.steps.map(({ key, ...s }) => s) }); } catch (x) { setErr(x.message); setBusy(false); } };
  return <Dialog title={funnel.id ? 'Edit funnel' : 'New funnel'} onClose={onClose}>
    <form onSubmit={save}>
      <div className="row"><label className="f">Title<input value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} placeholder="e.g. Onboarding v2 Name check" /></label>
        <label className="f">Conversion window<select value={v.window} onChange={(e) => setV({ ...v, window: Number(e.target.value) })}>{WINDOWS.map((w) => <option key={w} value={w}>{w} day{w > 1 ? 's' : ''}</option>)}</select></label></div>
      <div className="steps">
        {v.steps.map((s, i) => <div className="step" key={s.key}>
          <b>{i + 1}</b>
          <select aria-label={`Step ${i + 1} type`} value={s.kind} onChange={(e) => setStep(i, { ...NEW_STEP[e.target.value], on: e.target.value === 'event' && i === 0 ? 'board' : NEW_STEP[e.target.value].on, kind: e.target.value })}>{Object.entries(KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          <StepArgs s={s} i={i} set={(p) => setStep(i, p)} o={o} board={board} />
          <div className="mv"><button type="button" aria-label={`Move step ${i + 1} up`} disabled={!i} onClick={() => move(i, -1)}>↑</button><button type="button" aria-label={`Move step ${i + 1} down`} disabled={i === v.steps.length - 1} onClick={() => move(i, 1)}>↓</button><button type="button" aria-label={`Remove step ${i + 1}`} disabled={v.steps.length <= 2} onClick={() => setV({ ...v, steps: v.steps.filter((_, k) => k !== i) })}><Icon n="x" s={14} /></button></div>
        </div>)}
      </div>
      <datalist id="bd-events">{o.events.map((e) => <option key={e.v} value={e.v}>{`${nf(e.onPage)} of this page's visitors · ${nf(e.c)} people in all`}</option>)}</datalist>
      <datalist id="bd-pages2">{o.pages.map((p) => <option key={p.v} value={p.v}>{`${nf(p.c)} visitors`}</option>)}</datalist>
      <div style={{ marginTop: 10 }}><button type="button" className="btn ghost" disabled={v.steps.length >= MAX_STEPS} onClick={() => setV({ ...v, steps: [...v.steps, { ...NEW_STEP.event, key: rid() }] })}>+ Add step</button></div>
      <p className="hint">Unique users. Step 1 must happen in the selected range; each later step must come after the one before it, within the conversion window counted from step 1. A person who tried several times counts once, with the attempt that got furthest.</p>
      <div className="foot">{err && <span className="err" role="alert">{err}</span>}<button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn" disabled={busy}>{busy ? 'Saving…' : 'Save funnel'}</button></div>
    </form>
  </Dialog>;
}

// ---------- one funnel ----------
function FunnelCard({ i, r, def, f, sub, actions }) {
  const [picked, setPicked] = useState(null);
  const s = picked != null ? r.steps[picked] : null;
  const people = (list) => (list.length ? <ul>{list.map((x) => <li key={x.id}><Link href={f.href(`/users/${encodeURIComponent(x.id)}`)}>{x.label}</Link></li>)}</ul> : <p className="hint">Nobody.</p>);
  return <Card className="fcard" title={<><span className="ix">{letter(i)}.</span>{r.title}</>} sub={`${def.steps.length}-step funnel · ${sub} · ${def.window}-day window`}
    right={<div style={{ display: 'flex', alignItems: 'center', gap: 10 }}><span className="ovr num"><i />Overall · {pc(r.overall)}</span><Menu items={actions} /></div>}>
    {!r.steps[0].users ? <><FunnelBars steps={r.steps} /><p className="note">Nobody did step 1 ({r.steps[0].label}) in this range.</p></>
      : <FunnelBars steps={r.steps} picked={picked} onPick={setPicked} />}
    {s && <div className="drill">
      <div><h3>Reached step {picked + 1}: {s.label} ({nf(s.users)})</h3>{people(s.reached)}</div>
      {picked > 0 ? <div><h3>Dropped after step {picked}: did not reach this step ({nf(s.drop)})</h3>{people(s.dropped)}</div> : <div><h3>Next step</h3><p className="hint">Pick a later step to see who dropped before it.</p></div>}
      {(s.users > s.reached.length || s.drop > s.dropped.length) && <p className="hint" style={{ gridColumn: '1/-1' }}>Showing the first 50 people in each list.</p>}
    </div>}
  </Card>;
}

// ---------- page ----------
export default function Boards() {
  const f = useFilters();
  const [dlg, setDlg] = useState(null); // { type: 'board' | 'funnel', ... }
  const [find, setFind] = useState('');
  const [note, setNote] = useState('');
  const list = useApi(f.ready ? '/api/boards' : null, f.globals);
  const boards = list.data?.boards || [];
  const id = String(f.query.board || boards[0]?.id || '');
  const q = useApi(f.ready && id && list.data ? `/api/boards/${id}` : null, f.globals);
  const qs = new URLSearchParams(f.globals).toString();
  const board = q.data?.board;
  const range = f.globals.range || '30d';
  const when = rangeText(f.globals);

  const reload = () => { list.retry(); q.retry(); };
  const saveBoard = async (next) => {
    try { await send('PUT', `/api/boards/${board.id}`, { ...board, ...next, version: board.version }); setDlg(null); setNote(''); reload(); } catch (e) { if (e.status === 409) { setDlg(null); setNote(e.message); reload(); return; } throw e; }
  };
  const saveFunnels = (funnels) => saveBoard({ funnels });
  const createBoard = async (v) => {
    const b = await send('POST', `/api/boards?${qs}`, v);
    setDlg(null); list.retry(); f.set({ board: b.id });
  };
  const quickCreate = async (page) => { setNote(''); try { await createBoard({ page, starter: true }); } catch (e) { setNote(e.message); } };
  const removeBoard = async () => {
    if (!window.confirm(`Delete the board "${board.title}" and its ${board.funnels.length} funnels? This cannot be undone.`)) return;
    await send('DELETE', `/api/boards/${board.id}`); f.set({ board: '' }); list.retry();
  };

  const shown = boards.filter((b) => !find || `${b.title} ${b.page}`.toLowerCase().includes(find.toLowerCase()));
  const funnelActions = (k) => {
    const fs = board.funnels;
    return [
      ['Edit', () => setDlg({ type: 'funnel', funnel: fs[k], save: (x) => saveFunnels(fs.map((y, j) => (j === k ? x : y))) })],
      ['Duplicate', () => saveFunnels([...fs.slice(0, k + 1), { ...fs[k], id: rid(), title: `${fs[k].title} (copy)` }, ...fs.slice(k + 1)]).catch((e) => setNote(e.message))],
      ['Move up', () => { const n = [...fs]; [n[k - 1], n[k]] = [n[k], n[k - 1]]; saveFunnels(n).catch((e) => setNote(e.message)); }, k === 0],
      ['Move down', () => { const n = [...fs]; [n[k + 1], n[k]] = [n[k], n[k + 1]]; saveFunnels(n).catch((e) => setNote(e.message)); }, k === fs.length - 1],
      ['Delete', () => window.confirm(`Delete the funnel "${fs[k].title}"?`) && saveFunnels(fs.filter((_, j) => j !== k)).catch((e) => setNote(e.message))],
    ];
  };

  const subnav = list.data && { path: '/boards', node: <>
    <button className="sub-new" onClick={() => setDlg({ type: 'board', board: {} })}>+ New board</button>
    {boards.length > 6 && <input className="sub-find" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a board" aria-label="Find a board" />}
    {shown.map((b) => <Link key={b.id} href={`/boards?${new URLSearchParams({ ...f.globals, board: b.id })}`} className={`sub-item ${b.id === id ? 'on' : ''}`} aria-current={b.id === id ? 'page' : undefined} title={b.title}><Icon n="chart" s={14} /><span>{b.title}<small>{b.funnels} funnel{b.funnels === 1 ? '' : 's'}</small></span></Link>)}
  </> };

  return <Layout title="Funnel Boards" sub="One board per landing page, with as many funnels as you need, built from any QE event or stage." filters={false} hideScope subnav={subnav}>
    {note && <div className="err" role="alert" style={{ textAlign: 'left' }}>{note} <button className="pillbtn" onClick={() => setNote('')}>Dismiss</button></div>}
    <Load q={list} h={300}>{() => (!boards.length ? <Card title="Create your first board" sub="Pick a landing page. The board starts with suggested funnels you can edit, and you can add your own.">
      <div style={{ display: 'flex', gap: 8 }}><button className="btn" onClick={() => setDlg({ type: 'board', board: {} })}>+ New board</button></div>
      <div className="sugg">{list.data.pages.slice(0, 24).map((p) => <button key={p.v} onClick={() => quickCreate(p.v)}><span>{p.v}</span><small>{nf(p.c)} visitors</small></button>)}</div>
      <p className="note">Visitors in {when}. Boards are saved on the dashboard server, so everyone using this dashboard sees them.</p>
    </Card>
      : <div className="bd">
        <div className="bd-main">
          <Load q={q} h={420}>{(d) => <>
            <Card className="bd-head">
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'flex-start' }}>
                <div style={{ minWidth: 0 }}><h2>{d.board.title}</h2>
                  <p>Page <b>{d.board.page}</b> · payment service {d.board.service ? <b>{d.options.services.find((s) => s.v === d.board.service)?.l || d.board.service}</b> : 'any'} · {nf(d.options.pageVisitors)} visitors in range{d.board.description ? ` · ${d.board.description}` : ''}</p></div>
                <div style={{ display: 'flex', gap: 6, flex: 'none' }}><button className="btn ghost" onClick={() => setDlg({ type: 'board', board: d.board })}>Edit board</button><button className="btn ghost" onClick={removeBoard}>Delete</button></div>
              </div>
              <div className="bd-tools">
                <div className="seg" role="group" aria-label="Date range">{RANGES.map(([v, l]) => <button key={v} className={range === v ? 'on' : ''} aria-pressed={range === v} onClick={() => f.set({ range: v, from: '', to: '' })}>{l}</button>)}</div>
                <button className="btn" disabled={d.board.funnels.length >= 30} onClick={() => setDlg({ type: 'funnel', funnel: {}, save: (x) => saveFunnels([...d.board.funnels, x]) })}>+ Add funnel</button>
              </div>
            </Card>
            {!d.funnels.length && <Card><div className="empty">No funnels yet. Add one to start.</div></Card>}
            {d.funnels.map((r, k) => <FunnelCard key={r.id} i={k} r={r} def={d.board.funnels[k]} f={f} sub={when} actions={funnelActions(k)} />)}
            <p className="note">Unique users, in order, within each funnel's conversion window. Steps that happen after the end of the range are not counted. Payment steps use verified gateway payments; lead, onboarding and checkout use the same rules as the Funnels page.</p>
          </>}</Load>
        </div>
      </div>)}</Load>
    {dlg?.type === 'board' && <BoardDialog board={dlg.board} pages={list.data?.pages} services={q.data?.options.services} onClose={() => setDlg(null)} onSave={dlg.board.id ? saveBoard : createBoard} />}
    {dlg?.type === 'funnel' && board && <FunnelDialog funnel={dlg.funnel} board={board} options={q.data?.options} onClose={() => setDlg(null)} onSave={async (x) => { await dlg.save(x); }} />}
  </Layout>;
}
