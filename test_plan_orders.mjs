// ทดสอบ scripts/build_plan_orders.mjs:  node test_plan_orders.mjs
import assert from 'node:assert/strict';
import { buildPlanOrders, isEndedStatus } from './scripts/build_plan_orders.mjs';

const fields = ['moNumber', 'docStatus', 'department', 'productCode', 'productName', 'taskStatus', 'materialCode', 'materialName', 'orderQty'];
const H9 = 'H9 Assembly Production Line';
const row = (mo, code, task, mat, matName, { dept = H9, doc = 'Approved', qty = 10 } = {}) => [mo, doc, dept, code, 'P ' + code, task, mat, matName, qty];
const out = buildPlanOrders({
  snapshotAt: 'T', fields, rows: [
    row('MO-20261201-000001', '6001ZZ00001', 'Start', '100500001', 'BOX 600'),
    row('MO-20261201-000001', '6001ZZ00001', 'Start', '600100001', 'COVER'),
    row('MO-20261202-000002', '6001ZZ00002', 'Not Started', '600100002', 'PRE ASSY BOX', { doc: 'Draft', qty: '' }),
    row('MO-20261203-000003', '6001ZZ00003', 'Complete', '600100002', 'PRE ASSY BOX'),
    row('MO-20261204-000004', '5001ZZ00004', 'Start', '600100002', 'PRE ASSY BOX'),
    row('MO-20261205-000005', '6001ZZ00005', 'Start', '600100002', 'PRE ASSY BOX', { dept: 'Stamping' }),
    row('MO-20261206-000006', '6001ZZ00006', 'Start', '100100002', 'Screw')
  ]
}, { executionByMo: { 'MO-20261201-000001': { specification: 'A-S', reportQty: 4 }, 'MO-20261202-000002': { orderQty: 7 } } },
{ models: [{ code: '6001ZZ00002', specification: 'B-S-J' }] });

assert.deepEqual(out.orders.map(o => o.mo.slice(-1)), ['6', '2', '1'], 'เฉพาะงานประกอบ H9 ที่ยังไม่จบ ใหม่สุดก่อน');
const [spare, draft, first] = out.orders;
assert.deepEqual(first, { mo: 'MO-20261201-000001', code: '6001ZZ00001', name: 'P 6001ZZ00001', spec: 'A-S', qty: 10, reported: 4, doc: 'Approved', task: 'Start', box: 'cust' });
assert.deepEqual([draft.spec, draft.qty, draft.doc, draft.box], ['B-S-J', 7, 'Draft', 'jr'], 'ใช้สเปกจาก BOM / จำนวนจาก Execution เมื่อไม่มี');
assert.deepEqual([spare.box, spare.spec], ['', '']);

for (const s of ['Complete', 'Completed', 'Closed', 'Close', 'Cancelled', 'Canceled', 'Voided', 'Terminated']) assert.equal(isEndedStatus(s), true, s);
for (const s of ['Partially Completed', 'Start', 'Not Started', 'Approved', 'Draft', '', undefined]) assert.equal(isEndedStatus(s), false, String(s));
const ended = buildPlanOrders({ fields, rows: [
  row('MO-20261201-000001', '6001ZZ00001', 'Start', '1', 'Screw'),
  row('MO-20261201-000002', '6001ZZ00001', 'Start', '1', 'Screw', { doc: 'Cancelled' }),
  row('MO-20261201-000003', '6001ZZ00001', 'Partially Completed', '1', 'Screw')
] }, { executionByMo: { 'MO-20261201-000001': { taskStatus: 'Complete' } } }, { models: [] });
assert.deepEqual(ended.orders.map(o => o.mo.slice(-1)), ['3'], 'จบหรือยกเลิกในไฟล์ใดไฟล์หนึ่งก็ไม่ดึง');
console.log('plan-orders tests passed');
