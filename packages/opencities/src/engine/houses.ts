import { stream, type Mounted } from "./tiles.ts";
import type { Rows } from "./squares.ts";

type Batch = {
  expected: number; far: Rows; current: Rows; meshes: Mounted[];
  box: number[]; next?: Rows; near: boolean;
};
const blank = (): Rows => ({ b: [], t: [], p: [] });
type Options = {
  load: (key: string, signal: AbortSignal) => Promise<unknown>;
  draw: (rows: Rows) => Mounted;
  safe: (rows: Rows) => boolean;
  change: () => void;
  wake: () => void;
};

/** An optional layer on whole maps. Several squares can contain parts of one
 * block. Wait for every part before exchanging the entire batch in one frame. */
export function houseLayer(index: number[][], joined: number, options: Options) {
  if (!Array.isArray(index)) return;
  const owner = new Map<number, Batch>(), batches = new Map<string, Batch>();
  for (const [i, ids] of index.entries()) {
    if (!Array.isArray(ids) || !ids.length) return;
    const batch: Batch = { expected: ids.length, far: blank(), current: blank(), box: [Infinity, Infinity, -Infinity, -Infinity], meshes: [], near: false };
    for (const n of ids) {
      if (!Number.isSafeInteger(n) || n < joined || owner.has(n)) return;
      owner.set(n, batch);
    }
    batches.set(String(i), batch);
  }

  // Each piece mounts through the normal renderer. Keep bridges, named
  // buildings and contributed geometry in their original square.
  function divide(rows: Rows, here: Rows[]) {
    const pieces = new Map<Batch, Rows>();
    const part = (batch: Batch, ring: number[]) => {
      const box = batch.box;
      for (let i = 0; i < ring.length; i += 2) {
        box[0] = Math.min(box[0], ring[i]); box[1] = Math.min(box[1], ring[i + 1]);
        box[2] = Math.max(box[2], ring[i]); box[3] = Math.max(box[3], ring[i + 1]);
      }
      if (!pieces.has(batch)) pieces.set(batch, blank());
      return pieces.get(batch)!;
    };
    const b = rows.b.filter((r) => {
      const batch = !r[1] && owner.get(r[0]);
      if (batch) part(batch, r.slice(3) as number[]).b.push(r);
      return !batch;
    });
    const t = rows.t.filter((r) => {
      const batch = !r[9] && owner.get(r[8] - 100_000);
      if (batch) part(batch, r.slice(10) as number[]).t.push(r);
      return !batch;
    });
    const steps = Array.from(pieces, ([batch, piece]) => () => {
      batch.meshes.push(options.draw(piece));
      if (batch.meshes.length === 1) here.push(batch.current);
      batch.far.b.push(...piece.b);
      batch.far.t.push(...piece.t);
      Object.assign(batch.current, batch.far);
    });
    return { rest: { ...rows, b, t }, steps };
  }

  const loader = stream({
    budget: 16_000_000, requests: 3, load: options.load, change: options.wake,
    mount(key, file) {
      const batch = batches.get(key)!;
      const [w, s, e, n] = batch.box;
      if (!Array.isArray(file) || !file.length || file.length > 4096) throw Error("Missing houses");
      const seen = new Set<number>();
      const b = file.map((row): Rows["b"][number] => {
        if (!Array.isArray(row) || row.length < 9 || row.length > 1025 || row.length % 2 !== 1 ||
          !row.every(Number.isSafeInteger) || row[1] !== 0 || row[0] < joined || row[2] <= 0 || row[2] > 500)
          throw Error("Invalid house");
        if (seen.has(row[0])) throw Error("Repeated house");
        seen.add(row[0]);
        let area = 0;
        for (let i = 3, j = row.length - 2; i < row.length; j = i, i += 2) {
          if (row[i] < w - 200 || row[i] > e + 200 || row[i + 1] < s - 200 || row[i + 1] > n + 200) throw Error("House outside block");
          if (row[i] === row[j] && row[i + 1] === row[j + 1]) throw Error("Empty wall");
          area += row[i] * row[j + 1] - row[i + 1] * row[j];
        }
        if (!area) throw Error("Empty footprint");
        return row as Rows["b"][number];
      });
      batch.next = { b, t: [], p: [] };
      return { bytes: b.reduce((sum, r) => sum + r.length * 256, 0), dispose() { batch.next = undefined; } };
    },
  });
  let last = "";
  function step(x: number, z: number, distance: number) {
    const demand: { key: string; bytes: number; d: number }[] = [];
    for (const [key, batch] of batches) {
      if (batch.far.b.length + batch.far.t.length !== batch.expected) continue;
      const [w, s, e, n] = batch.box;
      const d = Math.hypot(Math.max(0, w / 2 - x, x - e / 2), Math.max(0, s / 2 + z, -z - n / 2), distance);
      if (d < (batch.near || batch.next ? 420 : 300)) demand.push({ key, d, bytes: batch.expected * 6000 });
    }
    demand.sort((a, b) => a.d - b.d);
    const keys = demand.map((r) => r.key).join(",");
    if (keys !== last) { last = keys; loader.update(demand, []); }
    let changed = false;
    for (const batch of batches.values()) {
      if (!!batch.next === batch.near) continue;
      const rows = batch.next ?? batch.far;
      if (!options.safe(rows)) continue;
      // Build first. A GPU failure must leave the previous layer usable.
      let mesh: Mounted;
      try { mesh = options.draw(rows); } catch { continue; }
      for (const previous of batch.meshes) previous.dispose();
      batch.meshes = [mesh];
      Object.assign(batch.current, rows);
      batch.near = !!batch.next;
      changed = true;
    }
    if (changed) options.change();
  }
  return { divide, step, retry: loader.retry, dispose() {
    loader.dispose();
    for (const batch of batches.values()) for (const mesh of batch.meshes) mesh.dispose();
    batches.clear();
  } };
}
