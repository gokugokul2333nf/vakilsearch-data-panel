import test from 'node:test';
import assert from 'node:assert/strict';
import { prepHits, buildUser } from '../lib/journeys.js';
import { BOARD, cleanBoard, cleanFunnel, runFunnel, stepLabel, templates } from '../lib/boards.js';

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/156.0.0.0 Safari/537.36';
const QE = 'https://qe.vakilsearch.com';
const PAY = 'https://qe-pay.vakilsearch.com';
const DAY = 864e5; const MIN = 60e3;
const T0 = Date.parse('2026-12-01T10:00:00+05:30');
const P = '/ad-company-registration-india';
let n = 0;
const hit = (ga, url, t, x = {}) => ({ _id: `h${n += 1}`, _t: t, ga: `GA1.2.${ga}`, url, navigation: 'ingress', userAgent: UA, ...x });
const ev = (name, t, x = {}) => ({ _id: `e${n += 1}`, eventName: name, ts: t, page: '', ...x });
const person = (ga, rows, payments = []) => buildUser(ga, { hits: prepHits(rows), payments, from: T0 - DAY });
const board = { page: P, service: '248' };
const range = { from: T0 - DAY, to: T0 + 3 * DAY };

test('counts unique people in order, % of previous step and overall like Mixpanel', () => {
  const a = person('1.1', [hit('1.1', QE + P, T0), hit('1.1', QE + P, T0 + 2 * MIN, { navigation: 'cart', ticketId: 4540001, serviceId: 248 })]);
  const b = person('1.2', [hit('1.2', QE + P, T0)]);
  const c = person('1.3', [hit('1.3', `${QE}/gst-registration`, T0)]); // other page: not in this funnel
  const f = cleanFunnel({ title: 'x', steps: [{ kind: 'view', page: BOARD }, { kind: 'lead', on: 'board' }] });
  const r = runFunnel([a, b, c], f, { board, ...range });
  assert.deepEqual(r.steps.map((s) => s.users), [2, 1]);
  assert.equal(r.steps[1].ofPrev, 50);
  assert.equal(r.overall, 50);
  assert.deepEqual(r.steps[1].dropped.map((x) => x.id), ['1.2']);
});

test('a later step that happened before the earlier one does not count', () => {
  const u = person('2.1', [hit('2.1', QE + P, T0)]);
  const evs = [ev('payment_redirect_started', T0 - 10 * MIN), ev('page_visit', T0 + 5 * MIN)];
  const f = cleanFunnel({ steps: [{ kind: 'view' }, { kind: 'event', name: 'page_visit' }, { kind: 'event', name: 'payment_redirect_started' }] });
  const r = runFunnel([u], f, { board, ...range, evOf: () => evs });
  assert.deepEqual(r.steps.map((s) => s.users), [1, 1, 0]);
});

test('the conversion window starts at step 1, and step 1 must be in range', () => {
  const u = person('3.1', [hit('3.1', QE + P, T0)]);
  const evs = [ev('payment_success', T0 + 2 * DAY)];
  const one = cleanFunnel({ window: 1, steps: [{ kind: 'view' }, { kind: 'event', name: 'payment_success' }] });
  assert.deepEqual(runFunnel([u], one, { board, ...range, evOf: () => evs }).steps.map((s) => s.users), [1, 0]);
  const seven = { ...one, window: 7 };
  assert.deepEqual(runFunnel([u], seven, { board, ...range, evOf: () => evs }).steps.map((s) => s.users), [1, 1]);
  assert.equal(runFunnel([u], seven, { board, from: T0 + DAY, to: T0 + 3 * DAY, evOf: () => evs }).steps[0].users, 0);
});

test('a person with several attempts is counted once, with the attempt that went furthest', () => {
  const u = person('4.1', [hit('4.1', QE + P, T0), hit('4.1', QE + P, T0 + DAY), hit('4.1', QE + P, T0 + DAY + MIN, { navigation: 'cart', ticketId: 4540002 })]);
  const f = cleanFunnel({ window: 1, steps: [{ kind: 'view' }, { kind: 'lead' }] });
  const r = runFunnel([u], f, { board, ...range });
  assert.deepEqual(r.steps.map((s) => s.users), [1, 1]);
});

test('payment steps use the board service unless the step names its own', () => {
  const PR = '22222222-2222-4222-8222-222222222222';
  const rows = [hit('5.1', QE + P, T0), hit('5.1', `${PAY}/vs/checkout?k=${PR}`, T0 + 5 * MIN, { navigation: 'checkout', serviceId: 248 })];
  const u = person('5.1', rows, [{ prid: PR, status: 'success', ts: T0 + 9 * MIN, serviceId: '248', ticketId: '', amount: 999 }]);
  const steps = [{ kind: 'view' }, { kind: 'checkout', service: BOARD }, { kind: 'paid', service: BOARD }];
  assert.deepEqual(runFunnel([u], cleanFunnel({ steps }), { board, ...range }).steps.map((s) => s.users), [1, 1, 1]);
  assert.deepEqual(runFunnel([u], cleanFunnel({ steps }), { board: { ...board, service: '78' }, ...range }).steps.map((s) => s.users), [1, 0, 0]);
});

test('event steps can be limited to the board page', () => {
  const u = person('6.1', [hit('6.1', QE + P, T0)]);
  const evs = [ev('submit_click', T0 + MIN, { page: '/gst-registration' }), ev('submit_click', T0 + 2 * MIN, { page: P })];
  const f = (on) => cleanFunnel({ steps: [{ kind: 'view' }, { kind: 'event', name: 'submit_click', on }] });
  assert.equal(runFunnel([u], f('board'), { board, ...range, evOf: () => evs }).steps[1].users, 1);
  assert.equal(runFunnel([u], f('board'), { board, ...range, evOf: () => evs.slice(0, 1) }).steps[1].users, 0);
  assert.equal(runFunnel([u], f('any'), { board, ...range, evOf: () => evs.slice(0, 1) }).steps[1].users, 1);
});

test('definitions are validated and templates are valid funnels', () => {
  assert.throws(() => cleanFunnel({ steps: [{ kind: 'view' }] }), /two steps/);
  assert.throws(() => cleanFunnel({ steps: [{ kind: 'view' }, { kind: 'event' }] }), /event/);
  assert.throws(() => cleanBoard({}), /landing page/);
  assert.equal(cleanFunnel({ window: 999, steps: [{ kind: 'view' }, { kind: 'lead' }] }).window, 30);
  const t = templates({ experiments: [{ name: 'ONB', variants: ['v1', 'v2'] }] });
  assert.ok(t.length >= 6 && t.every((f) => f.steps.length >= 2));
  assert.equal(stepLabel({ kind: 'paid', service: BOARD }, board), 'Payment successful · service 248');
});
