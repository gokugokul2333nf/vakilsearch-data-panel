// Funnel board definitions live in one JSON file on the dashboard's own disk (never in Elasticsearch).
// Writes are serialised in this process and replace the file atomically. Each board carries a version, and a
// save based on an older version is refused, so two people editing one board cannot silently overwrite each other.
import { promises as fs } from 'fs';
import path from 'path';
import crypto from 'crypto';
import { cleanBoard } from './boards.js';

const FILE = process.env.BOARDS_FILE || path.join(process.cwd(), 'data', 'boards.json');
const g = globalThis;
g.__boardWrites ||= Promise.resolve();

const fail = (status, message) => Object.assign(new Error(message), { status });

export async function readBoards() {
  try {
    const j = JSON.parse(await fs.readFile(FILE, 'utf8'));
    return Array.isArray(j.boards) ? j.boards : [];
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
}

async function writeBoards(boards) {
  await fs.mkdir(path.dirname(FILE), { recursive: true });
  const tmp = `${FILE}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, `${JSON.stringify({ boards }, null, 2)}\n`);
  await fs.rename(tmp, FILE);
}

function mutate(fn) {
  const p = g.__boardWrites.then(async () => {
    const boards = await readBoards();
    const { boards: next, result } = fn(boards);
    await writeBoards(next);
    return result;
  });
  g.__boardWrites = p.catch(() => {});
  return p;
}

export async function getBoard(id) {
  const b = (await readBoards()).find((x) => x.id === id);
  if (!b) throw fail(404, 'Board not found');
  return b;
}

export const createBoard = (input) => mutate((boards) => {
  const b = { id: crypto.randomBytes(5).toString('hex'), ...cleanBoard(input), version: 1, createdAt: Date.now(), updatedAt: Date.now() };
  return { boards: [...boards, b], result: b };
});

export const updateBoard = (id, input, baseVersion) => mutate((boards) => {
  const i = boards.findIndex((x) => x.id === id);
  if (i < 0) throw fail(404, 'Board not found');
  const cur = boards[i];
  if (baseVersion != null && Number(baseVersion) !== cur.version) throw fail(409, 'Someone else changed this board. It has been reloaded: make your change again.');
  const b = { ...cur, ...cleanBoard(input), version: cur.version + 1, updatedAt: Date.now() };
  const next = [...boards]; next[i] = b;
  return { boards: next, result: b };
});

export const deleteBoard = (id) => mutate((boards) => {
  if (!boards.some((x) => x.id === id)) throw fail(404, 'Board not found');
  return { boards: boards.filter((x) => x.id !== id), result: { ok: true } };
});
