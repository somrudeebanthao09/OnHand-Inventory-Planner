// สร้าง plan-orders.json: Order (MO) งานประกอบ H9 ที่ยังไม่จบ ให้หน้า Job Monitor (repo Job-order-tracking)
// แสดงให้คนติ๊กเลือกลงแท็บ Plan แทนการพิมพ์เอง
//
// ใช้:  node scripts/build_plan_orders.mjs --seed-dir <repo-main> --out-dir <โฟลเดอร์ branch seed-deltas>
//
// box = แหล่งของตัว Box ตามรหัส Part ใน PPBOM: "jr" | "cust" | "mix" | "" (ไม่มี Box เช่น อะไหล่)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { partKind, partSource } from './build_box_source.mjs';

const OUT_FILE = 'plan-orders.json';

// ปิด / จบ / ยกเลิกแล้ว ("Partially Completed" ยังไม่จบ จึงต้องขึ้นต้นคำพอดี)
export function isEndedStatus(status) {
  return /^(complete|closed?\b|cancel|void|terminat|ยกเลิก|ปิด)/i.test(String(status ?? '').trim());
}

export function buildPlanOrders(issueSeed, executionSeed, bomSeed) {
  const col = Object.fromEntries(issueSeed.fields.map((f, i) => [f, i]));
  for (const f of ['moNumber', 'docStatus', 'department', 'productCode', 'productName', 'taskStatus', 'materialCode', 'materialName', 'orderQty']) {
    if (col[f] === undefined) throw new Error(`column ${f} not found in ProductionMaterialIssueSeed.js`);
  }
  const text = v => String(v ?? '').trim();
  const execution = executionSeed?.executionByMo || {};
  const specByCode = Object.fromEntries((bomSeed?.models || []).map(m => [text(m.code), text(m.specification)]));
  const byMo = new Map();
  for (const row of issueSeed.rows) {
    const mo = text(row[col.moNumber]).toUpperCase(), code = text(row[col.productCode]);
    // 6001ZZ = สินค้าสำเร็จรูป (งานกึ่งสำเร็จไม่ได้ลง Plan)
    if (!/^MO-\d{8}-\d+$/.test(mo) || !/^6001ZZ/i.test(code) || !/^H9 Assembly/i.test(text(row[col.department]))) continue;
    const e = execution[mo] || {};
    // สองไฟล์อัปเดตไม่พร้อมกัน ไฟล์ใดบอกว่าจบหรือยกเลิกก็ไม่ต้องดึง
    if ([row[col.taskStatus], row[col.docStatus], e.taskStatus, e.docStatus].some(isEndedStatus)) continue;
    if (!byMo.has(mo)) {
      byMo.set(mo, {
        mo, code, name: text(row[col.productName]),
        spec: text(e.specification) || specByCode[code] || '',
        qty: Number(row[col.orderQty]) || Number(e.orderQty) || 0,
        reported: Number(e.reportQty) || 0,
        doc: text(row[col.docStatus]), task: text(row[col.taskStatus]), boxes: new Set()
      });
    }
    const source = partSource(row[col.materialCode]);
    if (source && partKind(row[col.materialName]) === 'box') byMo.get(mo).boxes.add(source);
  }
  const orders = [...byMo.values()]
    .map(({ boxes, ...o }) => ({ ...o, box: boxes.size > 1 ? 'mix' : ([...boxes][0] || '') }))
    .sort((a, b) => (a.mo < b.mo ? 1 : -1));
  return { snapshotAt: issueSeed.snapshotAt || '', orders };
}

function main() {
  const arg = n => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : ''; };
  const seedDir = arg('--seed-dir') || '.', outDir = arg('--out-dir');
  if (!outDir) throw new Error('--out-dir is required');
  const win = {};
  for (const f of ['ProductionMaterialIssueSeed.js', 'ProductionExecutionSeed.js', 'BomSeed.js']) {
    new Function('window', fs.readFileSync(path.join(seedDir, f), 'utf8'))(win);
  }
  const out = buildPlanOrders(win.PRODUCTION_MATERIAL_ISSUE_SEED, win.PRODUCTION_EXECUTION_SEED, win.BOM_SEED);
  // กันข้อมูลต้นทางเสีย: ไม่เขียนทับไฟล์เดิมด้วยรายการว่าง
  if (!out.orders.length) throw new Error('no open orders found; keeping the previous file');
  fs.writeFileSync(path.join(outDir, OUT_FILE), JSON.stringify(out));
  console.log(`${OUT_FILE}: ${out.orders.length} open orders`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
