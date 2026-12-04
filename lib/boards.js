// Funnel boards: Mixpanel-style funnels defined per landing page. Pure rules, no I/O, unit-tested.
// A funnel counts unique people. Step 1 must happen in the range; every later step must follow the previous one
// within the conversion window that starts at step 1. A person with several attempts counts once, with the
// attempt that got furthest (Mixpanel's rule).
import { DAY_MS } from './config.js';
import { classifyPage, eventMeaning } from './taxonomy.js';

export const SLACK = 60e3; // UTS, events and the gateway log on different clocks
export const MAX_STEPS = 10;
export const MAX_FUNNELS = 30;
export const WINDOWS = [1, 7, 14, 30, 60, 90];

export const KINDS = {
  view: 'Page view',
  event: 'Event',
  lead: 'Lead created',
  onboarding: 'Onboarding started',
  checkout: 'Checkout opened',
  paid: 'Payment successful',
  assigned: 'Experiment assigned',
};
export const BOARD = '$board';

const str = (v, n = 200) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, n) : '');
const pct2 = (a, b) => (b ? Math.round((a / b) * 10000) / 100 : null);
const rid = () => Math.random().toString(36).slice(2, 10);

// ---------- definitions ----------
export function cleanStep(s = {}) {
  const kind = KINDS[s.kind] ? s.kind : 'event';
  const out = { kind };
  if (kind === 'view') { out.page = str(s.page, 300) || BOARD; out.match = s.match === 'contains' ? 'contains' : 'exact'; }
  if (kind === 'event') { out.name = str(s.name, 120); out.on = s.on === 'board' ? 'board' : 'any'; }
  if (kind === 'lead') out.on = s.on === 'any' ? 'any' : 'board';
  if (kind === 'checkout' || kind === 'paid') out.service = s.service === BOARD ? BOARD : str(s.service, 120).replace(/[^\d,]/g, '');
  if (kind === 'assigned') { out.experiment = str(s.experiment, 160); out.variant = str(s.variant, 80); }
  const label = str(s.label, 80);
  if (label) out.label = label;
  return out;
}

export function cleanFunnel(f = {}) {
  const steps = (Array.isArray(f.steps) ? f.steps : []).slice(0, MAX_STEPS).map(cleanStep);
  if (steps.length < 2) throw Object.assign(new Error('A funnel needs at least two steps'), { status: 400 });
  if (steps.some((s) => s.kind === 'event' && !s.name)) throw Object.assign(new Error('Pick an event for every event step'), { status: 400 });
  if (steps.some((s) => s.kind === 'assigned' && !s.experiment)) throw Object.assign(new Error('Pick an experiment for every assignment step'), { status: 400 });
  const window = WINDOWS.includes(Number(f.window)) ? Number(f.window) : 30;
  return { id: /^[\w-]{4,24}$/.test(f.id || '') ? f.id : rid(), title: str(f.title, 140) || 'Untitled funnel', window, steps };
}

export function cleanBoard(b = {}) {
  const page = str(b.page, 300);
  if (!page) throw Object.assign(new Error('A board needs a landing page'), { status: 400 });
  const funnels = (Array.isArray(b.funnels) ? b.funnels : []).slice(0, MAX_FUNNELS).map(cleanFunnel);
  return {
    title: str(b.title, 160) || `${page} — Full Funnel`, page, service: str(b.service, 120).replace(/[^\d,]/g, ''),
    description: str(b.description, 400), funnels,
  };
}

export const serviceOf = (s, board) => (s.service === BOARD ? board.service || '' : s.service || '');
export const pageOf = (s, board) => (!s.page || s.page === BOARD ? board.page : s.page);

export function stepLabel(s, board = {}) {
  if (s.label) return s.label;
  const svc = (s.kind === 'checkout' || s.kind === 'paid') && serviceOf(s, board) ? ` · service ${serviceOf(s, board)}` : '';
  if (s.kind === 'event') return s.name || 'Event';
  if (s.kind === 'view') return s.page && s.page !== BOARD ? `${s.match === 'contains' ? 'Page contains ' : 'Page view '}${s.page}` : 'Landing page view';
  if (s.kind === 'assigned') return `Assigned ${s.experiment}${s.variant ? ` · ${s.variant}` : ''}`;
  if (s.kind === 'lead') return s.on === 'any' ? 'Lead created (any page)' : 'Lead created';
  return `${KINDS[s.kind]}${svc}`;
}

// Starting funnels for a new board, in the spirit of the Mixpanel boards: before the lead, after the lead,
// the whole way, and one per experiment variant that ran on the page.
export function templates({ experiments = [] } = {}) {
  const f = (title, steps) => cleanFunnel({ title, steps });
  const view = { kind: 'view', page: BOARD }; const lead = { kind: 'lead', on: 'board' };
  const checkout = { kind: 'checkout', service: BOARD }; const paid = { kind: 'paid', service: BOARD };
  return [
    f('Landing → Lead (before lead)', [view, lead]),
    f('After lead: Onboarding → Checkout → Payment', [lead, { kind: 'onboarding' }, checkout, paid]),
    f('Direct payment: Landing → Checkout → Payment', [view, checkout, paid]),
    f('Full funnel: Landing → Lead → Onboarding → Checkout → Payment', [view, lead, { kind: 'onboarding' }, checkout, paid]),
    ...experiments.flatMap((e) => e.variants.map((v) => f(`${e.name} · ${v}`, [{ kind: 'assigned', experiment: e.name, variant: v }, { kind: 'onboarding' }, checkout, paid]))).slice(0, 8),
  ];
}

// ---------- matching ----------
const svcOk = (want, got) => !want || want.split(',').includes(String(got ?? ''));
const pageOk = (key, target, match) => (match === 'contains' ? key.includes(target) : key === target);
// the landing pages' page_visit events carry the URL in eventProperties.value
export const eventPage = (e) => {
  const p = e.eventProperties || {};
  const raw = e.url || p.pageUrl || (p.label === 'URL' && typeof p.value === 'string' ? p.value : '');
  return raw ? classifyPage(raw).key : '';
};
const isLeadRow = (h) => h.navigation === 'cart' || Boolean(h.ticket && h.page.kind === 'landing');

// Every time this person did this step, oldest first. `ev` = their events, with ts and page already set.
export function occurrences(u, s, board, ev = []) {
  const onBoard = (key) => key === board.page;
  const out = [];
  const add = (t, id) => { if (t != null) out.push({ t, id }); };
  if (s.kind === 'view') { const target = pageOf(s, board); for (const h of u.hits) if (h.isView && pageOk(h.page.key, target, s.match)) add(h._t, h._id); }
  if (s.kind === 'event') for (const e of ev) { if (e.eventName === s.name && (s.on !== 'board' || onBoard(e.page))) add(e.ts, e._id); }
  if (s.kind === 'lead') {
    for (const h of u.hits) if (isLeadRow(h) && (s.on === 'any' || onBoard(h.page.key))) add(h._t, h._id);
    for (const e of ev) if (eventMeaning(e)?.lead && (s.on === 'any' || onBoard(e.page))) add(e.ts, e._id);
  }
  if (s.kind === 'onboarding') {
    for (const h of u.hits) if (h.page.kind === 'onboarding' || h.data?.event === 'onboarding_page_visit') add(h._t, h._id);
    for (const e of ev) { const m = eventMeaning(e); if (m?.start || m?.progress) add(e.ts, e._id); }
  }
  if (s.kind === 'checkout') { const want = serviceOf(s, board); for (const h of u.hits) if ((h.page.kind === 'checkout' || h.navigation === 'checkout') && svcOk(want, h.serviceId)) add(h._t, h._id); }
  if (s.kind === 'paid') { const want = serviceOf(s, board); for (const p of u.payments) if (p.status === 'success' && svcOk(want, p.serviceId)) add(p.ts, `pay:${p.prid}`); }
  if (s.kind === 'assigned') for (const a of u.assignments) if (a.experiment === s.experiment && (!s.variant || a.variant === s.variant)) add(a.ts, `as:${a.experiment}`);
  return out.sort((a, b) => a.t - b.t);
}

// The furthest path one person got through the funnel, or null when step 1 never happened in range.
export function bestPath(occ, { from, to, windowMs }) {
  let best = null;
  for (const a of occ[0]) {
    if (a.t < from || a.t >= to) continue;
    const path = [a];
    for (let k = 1; k < occ.length; k += 1) {
      const prev = path[path.length - 1];
      const nx = occ[k].find((o) => o.t >= prev.t - SLACK && o.t <= a.t + windowMs && !path.some((p) => p.id === o.id));
      if (!nx) break;
      path.push(nx);
    }
    if (!best || path.length > best.length) best = path;
    if (best.length === occ.length) break;
  }
  return best;
}

const median = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const LIST = 50;
const who = (u) => ({ id: u.id, label: u.uuids?.length === 1 ? u.uuids[0].slice(0, 13) : `GA ${u.id}` });

// evOf(u) -> that person's events (with ts and page). Returns one row per step, Mixpanel numbers.
export function runFunnel(users, funnel, { board, from, to, evOf = () => [] }) {
  const n = funnel.steps.length;
  const windowMs = funnel.window * DAY_MS;
  const counts = Array(n).fill(0); const gaps = funnel.steps.map(() => []);
  const reachedBy = funnel.steps.map(() => []); const droppedBy = funnel.steps.map(() => []);
  for (const u of users) {
    const ev = evOf(u);
    const occ = funnel.steps.map((s) => occurrences(u, s, board, ev));
    if (!occ[0].length) continue;
    const path = bestPath(occ, { from, to, windowMs });
    if (!path) continue;
    path.forEach((p, k) => { counts[k] += 1; if (reachedBy[k].length < LIST) reachedBy[k].push({ ...who(u), t: p.t }); if (k) gaps[k].push(p.t - path[k - 1].t); });
    if (path.length < n && droppedBy[path.length].length < LIST) droppedBy[path.length].push({ ...who(u), t: path[path.length - 1].t });
  }
  const steps = funnel.steps.map((s, k) => ({
    kind: s.kind, label: stepLabel(s, board), users: counts[k], ofFirst: pct2(counts[k], counts[0]), ofPrev: k ? pct2(counts[k], counts[k - 1]) : (counts[0] ? 100 : null),
    drop: k ? Math.max(0, counts[k - 1] - counts[k]) : 0, medianMs: k ? median(gaps[k]) : null, reached: reachedBy[k], dropped: droppedBy[k],
  }));
  return { id: funnel.id, title: funnel.title, window: funnel.window, steps, overall: pct2(counts[n - 1], counts[0]) };
}
