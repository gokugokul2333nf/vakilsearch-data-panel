import { load } from './api.js';
import * as store from './store.js';
import { eventTs } from './journeys.js';
import { gaKey, hostScope } from './taxonomy.js';
import { eventPage, runFunnel } from './boards.js';
import { experiments } from './metrics.js';

// Boards ignore the dimension filters: a funnel's steps are its filters. Only range and host scope apply.
const globalsOf = (q) => ({ range: q.range, from: q.from, to: q.to, env: q.env, bots: q.bots });

// Every event in range, given to the person who owns its browser. Cached per dataset (the dataset lives 60 s).
const g = globalThis;
g.__boardEv ||= new WeakMap();
function eventsByPerson(ds, p) {
  if (g.__boardEv.has(ds)) return g.__boardEv.get(ds);
  const job = store.loadAllEvents(p.from, p.to).then((raw) => {
    const owner = new Map();
    for (const u of ds.users) for (const ga of u.gas) owner.set(ga, u.id);
    const by = new Map();
    for (const e of raw) {
      const pp = e.eventProperties || {};
      const url = e.url || pp.pageUrl || (pp.label === 'URL' && typeof pp.value === 'string' ? pp.value : '');
      if (p.env !== 'all' && hostScope(url) === 'other') continue;
      const id = owner.get(gaKey(e._ga));
      if (!id) continue;
      if (!by.has(id)) by.set(id, []);
      by.get(id).push({ ...e, ts: eventTs(e), page: eventPage(e) });
    }
    for (const l of by.values()) l.sort((a, b) => a.ts - b.ts);
    return by;
  });
  g.__boardEv.set(ds, job);
  job.catch(() => g.__boardEv.delete(ds));
  return job;
}

export async function boardData(q) {
  const { p, ds } = await load(globalsOf(q));
  const evs = await eventsByPerson(ds, p);
  return { p, ds, evs, evOf: (u) => evs.get(u.id) || [] };
}

export const runBoard = (board, { p, ds, evOf }) => board.funnels.map((f) => runFunnel(ds.users, f, { board, from: p.from, to: p.to, evOf }));

const count = (pairs) => { const m = new Map(); for (const [k, id] of pairs) { if (!k) continue; if (!m.has(k)) m.set(k, new Set()); m.get(k).add(id); } return m; };

// What a step can be built from, ranked by how many of this page's visitors did it.
export function builderOptions(page, { ds, evs }) {
  const onPage = new Set(ds.users.filter((u) => u.landingViews.some((h) => h.page.key === page)).map((u) => u.id));
  const all = []; for (const [id, l] of evs) for (const e of l) all.push([e.eventName, id]);
  const evCount = count(all);
  const events = [...evCount].map(([v, ids]) => ({ v, c: ids.size, onPage: [...ids].filter((id) => onPage.has(id)).length }))
    .sort((a, b) => b.onPage - a.onPage || b.c - a.c).slice(0, 400);
  const pageCount = count(ds.users.flatMap((u) => u.landingViews.map((h) => [h.page.key, u.id])));
  const pages = [...pageCount].map(([v, ids]) => ({ v, c: ids.size })).sort((a, b) => b.c - a.c).slice(0, 200);
  const names = new Map(); for (const x of ds.payments) if (x.serviceId && x.service) names.set(x.serviceId, x.service);
  const svcCount = count(ds.users.flatMap((u) => u.services.map((s) => [s, u.id])));
  const services = [...svcCount].map(([v, ids]) => ({ v, c: ids.size, l: names.get(v) ? `${names.get(v)} (${v})` : `Service ${v}` })).sort((a, b) => b.c - a.c).slice(0, 80);
  const here = new Set(experiments(ds.users, { landing: page }).map((e) => e.name));
  const exps = experiments(ds.users).map((e) => ({ v: e.name, c: e.assigned, onPage: here.has(e.name), variants: e.variants.map((x) => x.variant) }))
    .sort((a, b) => Number(b.onPage) - Number(a.onPage) || b.c - a.c);
  return { events, pages, services, experiments: exps, pageVisitors: onPage.size };
}

// For a new board: experiments that ran on the page, and the service most often paid for from it.
export function boardDefaults(page, { ds }) {
  const exps = experiments(ds.users, { landing: page }).map((e) => ({ name: e.name, variants: e.variants.map((v) => v.variant) }));
  const svc = new Map();
  for (const x of ds.payments) if (x.status === 'success' && x.landing?.key === page && x.serviceId) svc.set(x.serviceId, (svc.get(x.serviceId) || 0) + 1);
  const service = [...svc].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
  return { experiments: exps, service };
}
