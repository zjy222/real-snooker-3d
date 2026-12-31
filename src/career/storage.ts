import { complete, wins } from '../match/competition';
import { readRecovery, type Recovery } from '../match/recovery';
import { calendar, school } from './calendar';
import {
  countries,
  currentRound,
  difficulty,
  playResult,
  playerMatch,
  styles,
  title,
  type Career,
} from './engine';

export type Snapshot = Exclude<Recovery, { mode: 'practice' }> & { pausedAt?: number };
export interface Save {
  id: string;
  rev: string;
  updated: number;
  career: Career;
}
export interface Backup {
  career: Career;
  table?: Snapshot;
}
const dbName = 'fangcun.career.v1',
  store = 'slots';
const key = (s: Save) => dbName + '.' + s.id + '.' + s.rev;
const conflict = '存档已在其他页面更新，请刷新后继续';
export function table(s: Save): Snapshot | undefined {
  const raw = localStorage.getItem(key(s));
  return raw ? JSON.parse(raw).table : undefined;
}
// Seat progress is small enough to write synchronously, including while the
// tab is closing. A new fixture always receives a fresh revision key.
export function tableSession(s: Save) {
  const token = crypto.randomUUID(),
    k = key(s);
  let problem = '';
  const write = (snapshot: Snapshot) => {
    try {
      const old = JSON.parse(localStorage.getItem(k) ?? 'null');
      if (old?.token !== token) throw Error(conflict);
      if (old.table && complete(old.table.saved)) return;
      localStorage.setItem(k, JSON.stringify({ token, table: { ...snapshot, pausedAt: Date.now() } }));
      problem = '';
    } catch (err) {
      problem = err instanceof Error ? err.message : '请检查浏览器存储空间';
    }
    if (problem) throw Error(problem);
  };
  const existing = table(s);
  localStorage.setItem(k, JSON.stringify({ token, table: existing }));
  return write;
}
function database() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open(dbName, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(store, { keyPath: 'id' });
    r.onerror = () => reject(r.error);
    r.onsuccess = () => resolve(r.result);
  });
}
export async function saves(): Promise<Save[]> {
  const db = await database();
  try {
    return await new Promise<Save[]>((resolve, reject) => {
      const req = db.transaction(store).objectStore(store).getAll();
      req.onerror = () => reject(req.error);
      req.onsuccess = () => resolve((req.result as Save[]).sort((a, b) => b.updated - a.updated));
    });
  } finally {
    db.close();
  }
}
// The tournament, ledger and draw advance together in one compare-and-swap.
// A stale tab can never award a completed match twice or resurrect a deletion.
async function replace(old: Save | undefined, next: Save | undefined) {
  const db = await database();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(store, 'readwrite'),
        data = tx.objectStore(store),
        id = (old ?? next)!.id;
      const r = data.get(id);
      r.onsuccess = () => {
        if (r.result?.rev !== old?.rev) {
          tx.abort();
          return;
        }
        if (next) data.put(next);
        else data.delete(id);
      };
      tx.onabort = () => reject(tx.error ?? Error(conflict));
      tx.oncomplete = () => resolve();
    });
  } finally {
    db.close();
  }
  if (old) localStorage.removeItem(key(old));
}
export async function save(career: Career, old?: Save, snapshot?: Snapshot) {
  const next = { id: old?.id ?? crypto.randomUUID(), rev: crypto.randomUUID(), updated: Date.now(), career };
  if (snapshot) localStorage.setItem(key(next), JSON.stringify({ table: snapshot }));
  try {
    await replace(old, next);
  } catch (e) {
    if (snapshot) localStorage.removeItem(key(next));
    throw e;
  }
  return next;
}
export const remove = (s: Save) => replace(s, undefined);
export function resume(snapshot: Snapshot) {
  const t = snapshot.saved.tour!,
    now = Date.now();
  // During playback the stored ruling may be for a future turn. Otherwise
  // keep the time already spent on this visit, excluding only the absence.
  const offset = now - Math.max(t.ready, snapshot.pausedAt ?? t.ready);
  const slide = (n: number) => (n ? n + offset : 0);
  t.due = slide(t.due);
  t.end = slide(t.end);
  t.ready += offset;
  t.started += offset;
  return snapshot;
}
export function forfeit(c: Career, snapshot: Snapshot) {
  const t = snapshot.saved.tour!,
    m = playerMatch(c);
  if (!m || complete(snapshot.saved) || t.format !== currentRound(c)?.format) throw Error('无法放弃本场比赛');
  m.forfeit = true;
  if (t.simulatedFrames) m.simulatedFrames = t.simulatedFrames;
  playResult(c, [wins(snapshot.saved)[0], Math.floor(t.format / 2) + 1], t.stats[0].high, t.stats[0].hundred);
}
export function settle(c: Career, snapshot: Snapshot) {
  const s = snapshot.saved;
  if (!complete(s) || s.tour?.format !== currentRound(c)?.format) throw Error('比赛尚未结束或存档不符');
  const t = s.tour!, stats = t.stats[0], score = wins(s);
  if (t.simulatedFrames) playerMatch(c)!.simulatedFrames = t.simulatedFrames;
  const auto = t.simulatedFrames === score[0] + score[1] && !stats.shots;
  playResult(c, score, Math.max(stats.high, s.highestBreak[0]), stats.hundred, auto);
}
export function backup(s: Save): Backup {
  return { career: s.career, table: table(s) };
}
const integer = (x: number) => Number.isSafeInteger(x) && x >= 0;
const name = (x: string) =>
  typeof x === 'string' && /^[\p{L}\p{M}\p{N} .·'’_-]{1,32}$/u.test(x) && x.trim().length > 0;
export function decodeBackup(text: string): Backup {
  try {
    const { career: c, table: s } = JSON.parse(text) as Backup;
    const real = c.profile.field === 'tour26';
    const size = real ? 129 : 128;
    const pid = (x: number) => integer(x) && x < size;
    const cash = [...c.previous, ...c.expiring, ...c.current];
    if (
      c.version !== 1 ||
      !integer(c.index) ||
      c.index > calendar.length ||
      !integer(c.year) ||
      c.year < 2026 ||
      !integer(c.seed) ||
      !integer(c.cardUntil) ||
      typeof c.qualifying !== 'boolean' ||
      !integer(c.won) ||
      !integer(c.lost) ||
      !integer(c.high) ||
      !integer(c.centuries) ||
      !['easy', 'standard', 'elite'].includes(c.profile.level) ||
      typeof c.profile.short !== 'boolean' ||
      c.profile.name !== c.roster[0].name ||
      (c.profile.field !== undefined && !real && c.profile.field !== 'fictional') ||
      c.roster.length !== size ||
      !c.roster.every(
        (p, i) =>
          name(p.name) &&
          (real && i > 0
            ? !!p.english && name(p.english) && !!p.traits &&
              [p.traits.long, p.traits.position, p.traits.safety, p.traits.speed].every(v => integer(v) && v >= 1 && v <= 9)
            : p.english === undefined && p.traits === undefined) &&
          countries.includes(p.country) &&
          Number.isFinite(p.skill) &&
          Object.hasOwn(styles, p.style),
      ) ||
      !c.masters.every(pid) ||
      !c.champions.every(pid) ||
      c.previous.length !== calendar.length ||
      c.expiring.length !== calendar.length ||
      c.current.length !== c.index ||
      !cash.every((row) => row.length === size && row.every(integer))
    )
      throw Error();
    for (const a of [...c.history, ...(c.active ? [c.active] : [])]) {
      if (
        ![school, ...calendar].some((e) => e.id === a.id) ||
        !(a.placing === '1/4 决赛' || name(a.placing)) ||
        ![a.year, a.cash, a.points, a.bonus, a.before, a.after].every(integer) ||
        (a === c.active ? a.id !== title(c).id : !pid(a.champion)) ||
        !a.rounds.length
      )
        throw Error();
      for (const r of a.rounds) {
        if (
          !name(r.name.replace('/', '')) ||
          !r.field.every(pid) ||
          new Set(r.field).size !== r.field.length ||
          !integer(r.groupDay) ||
          !integer(r.hold) ||
          ![0, 3, 5, 7, 9, 11, 17, 19, 21, 25, 33, 35].includes(r.format) ||
          r.matches.length * 2 !== r.field.length
        )
          throw Error();
        for (const m of r.matches)
          if (
            !pid(m.a) ||
            !pid(m.b) ||
            m.a === m.b ||
            (m.simulatedFrames !== undefined &&
              (!integer(m.simulatedFrames) || !m.score || m.simulatedFrames > m.score[0] + m.score[1])) ||
            (m.score ? m.score.length !== 2 || !m.score.every(integer) : r !== currentRound(c))
          )
            throw Error();
      }
    }
    if (c.active && !playerMatch(c)) throw Error();
    if (s) {
      const m = playerMatch(c);
      if (
        !m ||
        s.mode !== 'ai' ||
        !readRecovery({ fcTableV1: s }, 'snooker') ||
        !s.saved.tour ||
        s.saved.tour.format !== currentRound(c)?.format ||
        (s.pausedAt !== undefined && !integer(s.pausedAt)) ||
        ![s.saved.tour.ready, s.saved.tour.end, s.saved.tour.due, s.saved.tour.started].every(
          Number.isFinite,
        ) ||
        s.saved.tour.frames.length !== 2 ||
        !s.saved.tour.frames.every(integer) ||
        (s.saved.tour.simulatedFrames !== undefined &&
          (!integer(s.saved.tour.simulatedFrames) || s.saved.tour.simulatedFrames > wins(s.saved).reduce((a, b) => a + b))) ||
        s.saved.tour.stats.length !== 2 ||
        !s.saved.tour.stats.every((stats) => integer(stats.high) && integer(stats.hundred)) ||
        s.style !== c.roster[m.b].style ||
        s.difficulty !== difficulty(c, m.b) ||
        !s.saved.scores.every(integer) ||
        JSON.stringify(s).match(/[<>]/)
      )
        throw Error();
    }
    return { career: c, table: s };
  } catch {
    throw Error('无法读取这份生涯存档，请检查文件和版本。原存档未改动。');
  }
}
