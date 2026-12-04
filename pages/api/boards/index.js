import { routes } from '../../../lib/api.js';
import { createBoard, readBoards } from '../../../lib/board-store.js';
import { boardData, boardDefaults } from '../../../lib/board-run.js';
import { templates } from '../../../lib/boards.js';

const summary = (b) => ({ id: b.id, title: b.title, page: b.page, funnels: b.funnels.length, updatedAt: b.updatedAt });

export default routes({
  // boards, and the landing pages with traffic in range as suggestions for a new board
  GET: async (q) => {
    const boards = await readBoards();
    const { ds } = await boardData(q);
    const m = new Map();
    for (const u of ds.users) for (const k of new Set(u.landingViews.map((h) => h.page.key))) m.set(k, (m.get(k) || 0) + 1);
    const have = new Set(boards.map((b) => b.page));
    return { boards: boards.map(summary), pages: [...m].sort((a, b) => b[1] - a[1]).slice(0, 200).map(([v, c]) => ({ v, c, board: have.has(v) })) };
  },
  // body: { page, title?, service?, description?, starter: true } — starter funnels are made from the page's data
  POST: async (q, body) => {
    let funnels = [];
    let service = body.service;
    if (body.starter !== false) {
      const d = boardDefaults(String(body.page || ''), await boardData(q));
      service ||= d.service;
      funnels = templates({ experiments: d.experiments });
    }
    return summary(await createBoard({ ...body, service, funnels }));
  },
});
