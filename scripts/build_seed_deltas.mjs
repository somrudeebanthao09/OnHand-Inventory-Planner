// สร้างไฟล์ "เฉพาะส่วนที่เปลี่ยน" (delta) ของ Seed ข้อมูล Kingdee ให้แอพโหลดแทนไฟล์เต็ม
//
// ใช้:  node scripts/build_seed_deltas.mjs --seed-dir <repo-main> --out-dir <โฟลเดอร์ branch seed-deltas> --commit <sha ของ seed-dir>
//
// - อ่าน Seed ปัจจุบันจาก --seed-dir
// - อ่าน manifest เดิมจาก --out-dir/seed-manifest.json เพื่อรู้ว่าเวอร์ชันก่อนหน้าอยู่ commit ไหน
// - ดึง Seed เวอร์ชันก่อนหน้าด้วย `git show <commit>:<file>` (fetch commit นั้นมาเองถ้าไม่มีในเครื่อง)
// - คำนวณ delta แล้วทดลอง apply ด้วยฟังก์ชันเดียวกับในแอพ (ตัดมาจาก index.html) ต้องได้ผลตรงกับไฟล์ใหม่ทุกไบต์
// - เขียน delta + manifest ลง --out-dir และลบ delta ที่เก่าเกินกว่าที่ manifest เก็บไว้
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const DATASETS = [
  { id: 'onhand', file: 'OnHandSeed.js', global: 'ONHAND_SEED' },
  { id: 'orders', file: 'ProductionOrdersSeed.js', global: 'PRODUCTION_ORDERS_SEED' },
  { id: 'materialIssue', file: 'ProductionMaterialIssueSeed.js', global: 'PRODUCTION_MATERIAL_ISSUE_SEED' },
  { id: 'execution', file: 'ProductionExecutionSeed.js', global: 'PRODUCTION_EXECUTION_SEED' }
];
const MAX_CHAIN = 72;          // เก็บ delta ย้อนหลังกี่รอบต่อชุดข้อมูล (ประมาณ 12 ชม. ถ้าซิงค์ทุก 10 นาที)
const MAX_DELTA_RATIO = 0.4;   // delta ใหญ่เกิน 40% ของไฟล์เต็ม → ไม่ทำ delta ให้แอพโหลดไฟล์เต็มแทน
const MAP_MIN_KEYS = 50;       // object ที่มี key มากกว่านี้ถือเป็น "ตาราง" ให้ส่งเฉพาะ key ที่เปลี่ยน

const HERE = path.dirname(fileURLToPath(import.meta.url));

export function loadApplySeedDelta(indexHtmlPath = path.join(HERE, '..', 'index.html')) {
  const html = fs.readFileSync(indexHtmlPath, 'utf8');
  const m = html.match(/\/\* SEED_DELTA_APPLY_BEGIN[^\n]*\n([\s\S]*?)\/\* SEED_DELTA_APPLY_END \*\//);
  if (!m) throw new Error('applySeedDelta not found in index.html');
  return new Function(`${m[1]}\nreturn applySeedDelta;`)();
}

export function parseSeed(code, globalName) {
  const win = {};
  new Function('window', code)(win);
  const seed = win[globalName];
  if (!seed || typeof seed !== 'object') throw new Error(`seed ${globalName} not found`);
  return seed;
}

const isPlainObject = v => v && typeof v === 'object' && !Array.isArray(v);
const sizeOf = v => Array.isArray(v) ? v.length : (isPlainObject(v) ? Object.keys(v).length : -1);

// คืนตำแหน่งใน seq ที่เป็น longest increasing subsequence (แถวที่ลำดับไม่เปลี่ยน)
function lisIndices(seq) {
  const tails = [], tailIdx = [], prev = new Array(seq.length).fill(-1);
  for (let i = 0; i < seq.length; i++) {
    let lo = 0, hi = tails.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (tails[mid] < seq[i]) lo = mid + 1; else hi = mid; }
    tails[lo] = seq[i]; tailIdx[lo] = i;
    prev[i] = lo > 0 ? tailIdx[lo - 1] : -1;
  }
  const out = new Set();
  let k = tails.length ? tailIdx[tails.length - 1] : -1;
  while (k >= 0) { out.add(k); k = prev[k]; }
  return out;
}

export function diffArray(oldArr, newArr) {
  const oldKeys = oldArr.map(r => JSON.stringify(r));
  const pool = new Map();
  oldKeys.forEach((k, i) => { if (!pool.has(k)) pool.set(k, []); pool.get(k).push(i); });
  const matchNew = [], matchOld = [];
  newArr.forEach((r, ni) => {
    const q = pool.get(JSON.stringify(r));
    if (q && q.length) { matchNew.push(ni); matchOld.push(q.shift()); }
  });
  const keep = lisIndices(matchOld);
  const keptOld = new Set(), keptNew = new Set();
  matchOld.forEach((oi, j) => { if (keep.has(j)) { keptOld.add(oi); keptNew.add(matchNew[j]); } });
  const del = [];
  for (let i = 0; i < oldArr.length; i++) if (!keptOld.has(i)) del.push(i);
  const ins = [];
  for (let i = 0; i < newArr.length; i++) if (!keptNew.has(i)) ins.push([i, newArr[i]]);
  return { del, ins };
}

// แบบที่ 2: ส่งลำดับแถวเป็นช่วง (run) ของตำแหน่งเดิม เหมาะกับกรณีที่ Kingdee export แถวเดิมแต่สลับลำดับ
export function diffArrayPerm(oldArr, newArr) {
  const pool = new Map();
  oldArr.forEach((r, i) => { const k = JSON.stringify(r); if (!pool.has(k)) pool.set(k, []); pool.get(k).push(i); });
  const runs = [], rows = [];
  for (const r of newArr) {
    const q = pool.get(JSON.stringify(r));
    const src = q && q.length ? q.shift() : -1;
    const last = runs[runs.length - 1];
    if (src < 0) {
      rows.push(r);
      if (last && last[0] < 0) last[1]++; else runs.push([-1, 1]);
    } else if (last && last[0] >= 0 && last[0] + last[1] === src) last[1]++;
    else runs.push([src, 1]);
  }
  return { runs, rows };
}

export function diffSeed(oldSeed, newSeed) {
  const fields = {}, fromCounts = {}, toCounts = {};
  const drop = Object.keys(oldSeed).filter(k => !(k in newSeed) && k !== 'snapshotAt');
  for (const [key, nv] of Object.entries(newSeed)) {
    if (key === 'snapshotAt') continue;
    const ov = oldSeed[key];
    if (Array.isArray(nv) && Array.isArray(ov)) {
      fromCounts[key] = ov.length; toCounts[key] = nv.length;
      const { del, ins } = diffArray(ov, nv);
      if (del.length || ins.length) {
        const arrOp = { t: 'arr', del, ins };
        const permOp = { t: 'perm', ...diffArrayPerm(ov, nv) };
        fields[key] = JSON.stringify(permOp).length < JSON.stringify(arrOp).length ? permOp : arrOp;
      }
    } else if (isPlainObject(nv) && isPlainObject(ov) && (sizeOf(nv) >= MAP_MIN_KEYS || sizeOf(ov) >= MAP_MIN_KEYS)) {
      fromCounts[key] = sizeOf(ov); toCounts[key] = sizeOf(nv);
      const del = Object.keys(ov).filter(k => !(k in nv));
      const set = {};
      for (const [k, v] of Object.entries(nv)) if (!(k in ov) || JSON.stringify(ov[k]) !== JSON.stringify(v)) set[k] = v;
      if (del.length || Object.keys(set).length) fields[key] = { t: 'map', del, set };
    } else if (JSON.stringify(ov) !== JSON.stringify(nv)) {
      fields[key] = { t: 'set', value: nv };
    }
  }
  return { v: 1, from: String(oldSeed.snapshotAt || ''), to: String(newSeed.snapshotAt || ''), fromCounts, toCounts, drop, fields };
}

// เทียบผล apply กับ seed ใหม่: ลำดับ key ของ object อาจต่างกันได้ จึงเทียบแบบ canonical
function canonical(v) {
  if (Array.isArray(v)) return v.map(canonical);
  if (isPlainObject(v)) return Object.fromEntries(Object.keys(v).sort().map(k => [k, canonical(v[k])]));
  return v;
}
export function sameSeed(a, b) {
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

function safeName(stamp) {
  return String(stamp).replace(/[^0-9A-Za-z]/g, '');
}

function gitShow(repoDir, commit, file) {
  const run = args => execFileSync('git', ['-C', repoDir, ...args], { encoding: 'utf8', maxBuffer: 512 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  try { return run(['show', `${commit}:${file}`]); } catch (_) {}
  try {
    execFileSync('git', ['-C', repoDir, 'fetch', '--depth=1', 'origin', commit], { stdio: 'ignore' });
    return run(['show', `${commit}:${file}`]);
  } catch (_) { return null; }
}

export function buildDeltas({ seedDir, outDir, commit, readOld, log = console.log }) {
  const applySeedDelta = loadApplySeedDelta(path.join(seedDir, 'index.html'));
  const manifestPath = path.join(outDir, 'seed-manifest.json');
  let manifest = { v: 1, datasets: {} };
  try { manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); } catch (_) {}
  if (!manifest.datasets) manifest.datasets = {};
  const getOld = readOld || ((c, file) => gitShow(seedDir, c, file));
  let changed = false;

  for (const ds of DATASETS) {
    const filePath = path.join(seedDir, ds.file);
    if (!fs.existsSync(filePath)) continue;
    const code = fs.readFileSync(filePath, 'utf8');
    const seed = parseSeed(code, ds.global);
    const stamp = String(seed.snapshotAt || '');
    const prev = manifest.datasets[ds.id] || null;
    if (prev && prev.snapshotAt === stamp) { log(`[${ds.id}] unchanged (${stamp})`); continue; }

    let chain = Array.isArray(prev?.chain) ? prev.chain.slice() : [];
    let note = '';
    const oldCode = prev?.commit ? getOld(prev.commit, ds.file) : null;
    if (!prev) note = 'first version';
    else if (!oldCode) { note = 'previous version unavailable → chain reset'; chain = []; }
    else {
      const oldSeed = parseSeed(oldCode, ds.global);
      if (String(oldSeed.snapshotAt || '') !== prev.snapshotAt) { note = 'previous stamp mismatch → chain reset'; chain = []; }
      else {
        const delta = { ...diffSeed(oldSeed, seed), dataset: ds.id };
        const body = JSON.stringify(delta);
        let ok = body.length <= code.length * MAX_DELTA_RATIO;
        if (!ok) note = `delta too large (${body.length} of ${code.length} bytes) → chain reset`;
        if (ok) {
          try { ok = sameSeed(applySeedDelta(oldSeed, JSON.parse(body)), seed); } catch (e) { ok = false; }
          if (!ok) note = 'delta verification failed → chain reset';
        }
        if (ok) {
          const rel = `seed-deltas/${ds.id}/${safeName(delta.from)}-${safeName(delta.to)}.json`;
          fs.mkdirSync(path.dirname(path.join(outDir, rel)), { recursive: true });
          fs.writeFileSync(path.join(outDir, rel), body);
          chain.push({ from: delta.from, to: delta.to, path: rel, bytes: body.length });
          note = `delta ${body.length} bytes (full ${code.length})`;
        } else chain = [];
      }
    }
    chain = chain.slice(-MAX_CHAIN);
    manifest.datasets[ds.id] = { file: ds.file, global: ds.global, snapshotAt: stamp, commit, fullBytes: code.length, chain };
    changed = true;
    log(`[${ds.id}] ${stamp}: ${note}`);
  }

  // ลบ delta ที่ไม่มีใน chain แล้ว
  const live = new Set(Object.values(manifest.datasets).flatMap(d => (d.chain || []).map(c => c.path)));
  const deltaRoot = path.join(outDir, 'seed-deltas');
  if (fs.existsSync(deltaRoot)) {
    for (const dir of fs.readdirSync(deltaRoot)) {
      const full = path.join(deltaRoot, dir);
      if (!fs.statSync(full).isDirectory()) continue;
      for (const f of fs.readdirSync(full)) {
        const rel = `seed-deltas/${dir}/${f}`;
        if (!live.has(rel)) { fs.rmSync(path.join(full, f)); changed = true; }
      }
    }
  }
  if (changed) {
    manifest.generatedAt = new Date().toISOString();
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 1) + '\n');
  }
  return { changed, manifest };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = name => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : ''; };
  const seedDir = path.resolve(arg('--seed-dir') || '.');
  const outDir = path.resolve(arg('--out-dir') || 'seed-deltas-out');
  const commit = arg('--commit') || execFileSync('git', ['-C', seedDir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const { changed } = buildDeltas({ seedDir, outDir, commit });
  console.log(changed ? 'manifest updated' : 'no changes');
}
