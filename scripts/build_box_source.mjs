// สร้าง box-source.json: บอกว่าแต่ละ Order (MO) ใช้ Box / Cover ของใคร (JR ทำเอง หรือ ของลูกค้า)
// ใช้โดยหน้า Job Monitor (repo Job-order-tracking) เพราะบางรุ่นชื่อเหมือนกันแต่ใช้ Box / Cover คนละแหล่ง
//
// ใช้:  node scripts/build_box_source.mjs --seed-dir <repo-main> --out-dir <โฟลเดอร์ branch seed-deltas>
//
// ที่มา: รายการ Part จริงของแต่ละ Order (PPBOM) ใน ProductionMaterialIssueSeed.js
// กติกาแยกแหล่ง (ดูจากรหัส Part):
//   1xxxxx           = Part รับเข้าจากภายนอก (Box / Cover กลุ่มนี้เป็นของลูกค้า) → "cust"
//   5xxxxx / 6xxxxx  = งานกึ่งสำเร็จ / Sub-assembly ที่ JR ผลิตเอง            → "jr"
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SEED_FILE = 'ProductionMaterialIssueSeed.js';
const SEED_GLOBAL = 'PRODUCTION_MATERIAL_ISSUE_SEED';
const OUT_FILE = 'box-source.json';

// กล่องกระดาษ ฉลาก และชิ้นส่วนพลาสติกย่อย ไม่ใช่ตัวตู้ / ฝาครอบ
const NOT_ENCLOSURE = /carton|label|sticker|screw|dolly|busway|neutral|ip2|center cover|outgoing|hinge|way label|\bbox s\d/i;

export function partKind(name) {
  const s = String(name || '');
  if (NOT_ENCLOSURE.test(s)) return '';
  if (/\bbox/i.test(s)) return 'box';
  if (/\bcover\b/i.test(s)) return 'cover';
  return '';
}

export function partSource(code) {
  const c = String(code || '').trim();
  if (/^1/.test(c)) return 'cust';
  if (/^[56]/.test(c)) return 'jr';
  return '';
}

export function buildBoxSource(seed) {
  const col = Object.fromEntries(seed.fields.map((f, i) => [f, i]));
  for (const f of ['moNumber', 'department', 'productCode', 'materialCode', 'materialName', 'specification']) {
    if (col[f] === undefined) throw new Error(`column ${f} not found in ${SEED_FILE}`);
  }
  const parts = {}, orders = {};
  for (const row of seed.rows) {
    if (!/^H9 Assembly/i.test(row[col.department] || '')) continue;
    const mo = String(row[col.moNumber] || '').trim().toUpperCase();
    const code = String(row[col.materialCode] || '').trim();
    const kind = partKind(row[col.materialName]), source = partSource(code);
    if (!mo || !kind || !source) continue;
    parts[code] ??= { kind, source, name: String(row[col.materialName] || '').trim(), spec: String(row[col.specification] || '').trim() };
    const o = orders[mo] ??= { product: String(row[col.productCode] || '').trim(), parts: [] };
    if (!o.parts.includes(code)) o.parts.push(code);
  }
  // Order ที่ไม่มีตัว Box (เช่น อะไหล่ฝา / ประตู) ไม่ต้องแจ้ง
  for (const mo of Object.keys(orders)) {
    if (!orders[mo].parts.some(c => parts[c].kind === 'box')) delete orders[mo];
  }
  const used = new Set(Object.values(orders).flatMap(o => o.parts));
  for (const c of Object.keys(parts)) if (!used.has(c)) delete parts[c];
  return { snapshotAt: seed.snapshotAt || '', parts, orders };
}

function main() {
  const arg = n => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : ''; };
  const seedDir = arg('--seed-dir') || '.', outDir = arg('--out-dir');
  if (!outDir) throw new Error('--out-dir is required');
  const win = {};
  new Function('window', fs.readFileSync(path.join(seedDir, SEED_FILE), 'utf8'))(win);
  const out = buildBoxSource(win[SEED_GLOBAL]);
  const count = Object.keys(out.orders).length;
  // กันข้อมูลต้นทางเสีย: ไม่เขียนทับไฟล์เดิมด้วยรายการว่าง
  if (!count) throw new Error('no orders with box parts found; keeping the previous file');
  fs.writeFileSync(path.join(outDir, OUT_FILE), JSON.stringify(out));
  console.log(`${OUT_FILE}: ${count} orders, ${Object.keys(out.parts).length} parts`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
