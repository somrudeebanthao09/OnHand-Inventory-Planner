// ทดสอบ delta ของ Seed: สร้าง delta ด้วย scripts/build_seed_deltas.mjs แล้ว apply ด้วยฟังก์ชันใน index.html ต้องได้ผลตรงกัน
// รัน: node test_seed_deltas.mjs
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { diffSeed, loadApplySeedDelta, sameSeed } from './scripts/build_seed_deltas.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const applyIndex = loadApplySeedDelta(path.join(here, 'index.html'));
const apply404 = loadApplySeedDelta(path.join(here, '404.html'));

const row = i => ({ partCode: `P${i}`, warehouse: 'WH', onHand: i, lot: i % 3 ? `L${i}` : '' });
const bigMap = (n, bump = -1) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`MO-${i}`, { qty: i === bump ? 999 : i }]));

function roundTrip(name, oldSeed, newSeed) {
  const delta = JSON.parse(JSON.stringify(diffSeed(oldSeed, newSeed)));
  for (const apply of [applyIndex, apply404]) {
    const out = apply(oldSeed, delta);
    assert.ok(sameSeed(out, newSeed), `${name}: result differs`);
  }
  return delta;
}

const base = { snapshotAt: '2026-12-10T01:00:00.000Z', filename: 'a.xlsx', inventory: Array.from({ length: 200 }, (_, i) => row(i)), byMo: bigMap(80), fields: ['a', 'b'] };

// 1) ค่าเปลี่ยนไม่กี่แถว + เพิ่ม/ลบแถว
{
  const inv = base.inventory.slice(); inv[5] = { ...inv[5], onHand: -1 }; inv.splice(10, 2); inv.push(row(1000));
  const d = roundTrip('edit rows', base, { ...base, snapshotAt: 'T2', inventory: inv });
  assert.ok(JSON.stringify(d).length < JSON.stringify(base).length / 10, 'delta should be small');
}
// 2) ลำดับแถวสลับ (Kingdee export ไม่คงลำดับ)
{
  const inv = base.inventory.slice().reverse();
  const d = roundTrip('reorder', base, { ...base, snapshotAt: 'T2', inventory: inv });
  assert.equal(d.fields.inventory.t, 'perm');
}
// 3) แถวซ้ำกันทุกฟิลด์
{
  const dup = { ...base, inventory: [row(1), row(1), row(2), row(1)] };
  roundTrip('duplicates', dup, { ...dup, snapshotAt: 'T2', inventory: [row(1), row(2), row(1)] });
}
// 4) map: แก้ / ลบ / เพิ่ม key, ฟิลด์เล็กเปลี่ยน, ฟิลด์หายไป
{
  const byMo = bigMap(80, 7); delete byMo['MO-3']; byMo['MO-NEW'] = { qty: 1 };
  const { fields, ...rest } = base;
  const d = roundTrip('map + set + drop', base, { ...rest, snapshotAt: 'T2', filename: 'b.xlsx', byMo });
  assert.equal(d.fields.byMo.t, 'map');
  assert.deepEqual(d.drop, ['fields']);
}
// 5) ไม่มีอะไรเปลี่ยนนอกจากเวลา
{
  const d = roundTrip('stamp only', base, { ...base, snapshotAt: 'T2' });
  assert.deepEqual(d.fields, {});
}
// 6) ฐานข้อมูลในเครื่องไม่ตรงกับ delta ต้องปฏิเสธ (แอพจะโหลดไฟล์เต็มแทน)
{
  const d = diffSeed(base, { ...base, snapshotAt: 'T2', inventory: base.inventory.slice(1) });
  assert.throws(() => applyIndex({ ...base, snapshotAt: 'other' }, d), /base mismatch/);
  assert.throws(() => applyIndex({ ...base, inventory: base.inventory.slice(3) }, d), /count mismatch/);
}
console.log('test_seed_deltas: all passed');
