import { routes } from '../../../lib/api.js';
import { deleteBoard, getBoard, updateBoard } from '../../../lib/board-store.js';
import { boardData, builderOptions, runBoard } from '../../../lib/board-run.js';

export default routes({
  GET: async (q) => {
    const board = await getBoard(String(q.id));
    const d = await boardData(q);
    return { board, funnels: runBoard(board, d), options: builderOptions(board.page, d), from: d.p.from, to: d.p.to };
  },
  // body: the whole board ({ title, page, service, description, funnels }) and the version it was based on
  PUT: async (q, body) => updateBoard(String(q.id), body, body.version),
  DELETE: async (q) => deleteBoard(String(q.id)),
});
