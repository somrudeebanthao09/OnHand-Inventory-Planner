// ทดสอบการแยกแหล่ง Box / Cover ต่อ Order — รัน: node test_box_source.mjs
import assert from 'node:assert/strict';
import { buildBoxSource, partKind, partSource } from './scripts/build_box_source.mjs';

assert.equal(partKind('VISI SMART PRE ASSY BOX LC600'), 'box');
assert.equal(partKind('Metal BoxDBS30 Stamping Riveting Bending Coating'), 'box');
assert.equal(partKind('COVER 100EZ 600 RAL9010'), 'cover');
for (const n of ['2 + 6 WAY CARTON BOX CLASSIC +', 'BOX S02', 'CENTER COVER 18', 'OUTGOING COVER 18', 'WAY LABEL 18 (COVER)', 'Cover screw', 'DOLLY COVER 4/6 WAY', 'IP2 COVER 2 + 2']) assert.equal(partKind(n), '', n);
assert.equal(partSource('1005QT00306'), 'cust');
assert.equal(partSource('5004PT00159'), 'jr');
assert.equal(partSource('6001ZZ00374'), 'jr');

const fields = ['moNumber', 'department', 'productCode', 'materialCode', 'materialName', 'specification'];
const H9 = 'H9 Assembly Production Line';
const out = buildBoxSource({ snapshotAt: 'T', fields, rows: [
  ['MO-1', H9, '6001ZZ00306', '1005QT00306', 'Box assembly 600 RAL9010', 'A'],
  ['MO-1', H9, '6001ZZ00306', '1005QT00405', 'COVER 100EZ 600 RAL9010', 'B'],
  ['MO-1', H9, '6001ZZ00306', '1005QT00389', 'CENTER COVER 18', 'C'],
  ['MO-2', H9, '6001ZZ00368', '6001ZZ00374', 'VISI SMART PRE ASSY BOX LC600', 'D'],
  ['MO-2', H9, '6001ZZ00368', '6001ZZ00374', 'VISI SMART PRE ASSY BOX LC600', 'D'],
  ['MO-3', H9, '6001ZZ00174', '1005QT00475', 'DBF30/101/U 30 WAY COVER WH', 'E'],   // อะไหล่ฝา ไม่มี Box
  ['MO-4', 'Other Line', 'X', '5004PT00013', 'BOX Painted 600', 'F']
] });
assert.deepEqual(out.orders, {
  'MO-1': { product: '6001ZZ00306', parts: ['1005QT00306', '1005QT00405'] },
  'MO-2': { product: '6001ZZ00368', parts: ['6001ZZ00374'] }
});
assert.deepEqual(Object.keys(out.parts).sort(), ['1005QT00306', '1005QT00405', '6001ZZ00374']);
console.log('test_box_source: all passed');
