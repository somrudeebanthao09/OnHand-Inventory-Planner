// Standalone Apps Script endpoint for the Part requisition module only.
// Deploy as a web app executing as the owner; requests are authenticated with app-user credentials.
const PART_REQ_API_SPREADSHEET_ID = '1at35N5AItBVGiwRmgF74JAB2u6w4ZQ5MZJX1ExgNJHg';
const PART_REQ_API_SHEET_NAME = 'PartRequisitions';
const PART_REQ_API_HEADERS = [
  'reqId','requestDate','moNumber','ppbomNumber','directTransferDocs',
  'materialCode','materialName','specification','requestQty','unit','reason',
  'requesterName','requesterUsername','shift','requesterNote','requestedAt','status',
  'locationsSummary','locationsJson','issuerName','issuerUsername','issuerNote','issuedAt',
  'hasPhoto','photoTakenAt','updatedAt','photoUrl','leadTimeSummary',
  'kingdeeTransferDoc','kingdeeTransferItem','kingdeeTransferFromBin','kingdeeTransferToWh',
  'kingdeeTransferQty','kingdeeTransferredAt','kingdeeTransferStatus'
];
const PART_REQ_API_ITERATIONS = 30000;
const PART_REQ_API_SESSION_TTL_SECONDS = 21600;
const PART_REQ_API_ALLOWED_ORIGIN = '*';
const PART_REQ_NTFY_WH_TOPIC = 'h9_wh_alert_10430e51';
const PART_REQ_NTFY_REQ_TOPIC = 'h9_req_alert_10430e51';
const PART_REQ_PLANNER_URL = 'https://somrudeebanthao09.github.io/OnHand-Inventory-Planner/';

function doGet() {
  return ContentService.createTextOutput('Part requisition API is ready.')
    .setMimeType(ContentService.MimeType.TEXT);
}

function doPost(e) {
  const params = e && e.parameter ? e.parameter : {};
  const requestId = String(params.requestId || '');
  let result;
  try {
    if (params.action === 'challenge') {
      result = partReqApiChallenge_(params.username);
    } else if (params.action === 'login') {
      result = partReqApiLogin_(params.username, params.password, params.verifier);
    } else if (params.action === 'member_login') {
      result = partReqApiMemberLogin_(params.username, params.password);
    } else if (params.action === 'member_register') {
      const regUser = JSON.parse(String(params.user || '{}'));
      result = partReqApiMemberRegister_(regUser);
    } else if (params.action === 'members_list') {
      result = { ok: true, users: partReqApiGetMembers_() };
    } else if (params.action === 'staff_list') {
      result = { ok: true, staffRoster: partReqApiGetStaffRoster_() };
    } else {
      const session = partReqApiGetSession_(params.token);
      if (!session) throw new Error('SESSION_EXPIRED');
      if (params.action === 'list') {
        result = { ok: true, items: partReqApiList_(), staffRoster: partReqApiGetStaffRoster_() };
      } else if (params.action === 'save') {
        const record = JSON.parse(String(params.record || '{}'));
        result = partReqApiSave_(session, record);
      } else if (params.action === 'push_subscribe') {
        const subRecord = JSON.parse(String(params.subscription || '{}'));
        result = partReqApiPushSubscribe_(session, subRecord);
      } else if (params.action === 'push_unsubscribe') {
        result = partReqApiPushUnsubscribe_(String(params.endpoint || ''));
      } else if (params.action === 'push_list') {
        result = { ok: true, subscriptions: partReqApiPushList_() };
      } else if (params.action === 'save_staff') {
        const roster = JSON.parse(String(params.roster || '{}'));
        result = { ok: true, staffRoster: partReqApiSaveStaffRoster_(roster) };
      } else if (params.action === 'save_order_pdf') {
        const doc = JSON.parse(String(params.doc || '{}'));
        result = partReqApiSaveOrderPdfToDrive_(doc);
      } else if (params.action === 'list_order_pdfs') {
        result = { ok: true, items: partReqApiListOrderPdfs_() };
      } else if (params.action === 'members_save') {
        const users = JSON.parse(String(params.users || '[]'));
        result = { ok: true, users: partReqApiSaveMembers_(users) };
      } else if (params.action === 'member_reset_password') {
        result = partReqApiMemberResetPassword_(params.username, params.newPassword);
      } else if (params.action === 'kingdee_log_append') {
        const entry = JSON.parse(String(params.entry || '{}'));
        result = partReqApiAppendKingdeeLog_(entry);
      } else if (params.action === 'pick_list') {
        result = { ok: true, items: partReqApiListPicks_(params.since) };
      } else if (params.action === 'pick_save') {
        if (session.role !== 'warehouse') throw new Error('PICK_ROLE_NOT_ALLOWED');
        const lines = JSON.parse(String(params.lines || '[]'));
        result = partReqApiSavePicks_(session, lines);
      } else if (params.action === 'kingdee_log_list') {
        result = { ok: true, items: partReqApiListKingdeeLogs_() };
      } else if (params.action === 'h9_replenish_list') {
        result = { ok: true, items: h9ReplenishList_() };
      } else if (params.action === 'h9_replenish_photos') {
        const lookup = h9ReplenishPhotoLookup_(String(params.repIds || ''));
        result = { ok: true, photos: lookup.photos, diag: lookup.diag };
      } else if (params.action === 'h9_replenish_save') {
        const record = JSON.parse(String(params.record || '{}'));
        result = h9ReplenishSave_(session, record);
      } else if (params.action === 'h9_part_locations_list') {
        result = { ok: true, items: h9PartLocationsList_() };
      } else if (params.action === 'kingdee_sync_request') {
        result = kingdeeSyncRequest_(String(params.requestedBy || session.username || ''));
      } else if (params.action === 'kingdee_sync_status') {
        result = { ok: true, request: kingdeeSyncGet_() };
      } else if (params.action === 'kingdee_sync_update') {
        result = kingdeeSyncUpdate_(params);
      } else {
        throw new Error('UNKNOWN_ACTION');
      }
    }
  } catch (err) {
    result = { ok: false, error: String(err && err.message || err) };
  }
  result.requestId = requestId;
  return partReqApiMessage_(result);
}

function setupPartReqApiSheet() {
  const sheet = partReqApiGetSheet_();
  return { ok: true, sheetName: sheet.getName(), columns: PART_REQ_API_HEADERS.length };
}

// Run once after setting PART_REQ_API_PASSWORDS in Script Properties as {"req":"…","wh":"…"}.
// This replaces the temporary passwords with salted verifiers and removes the plaintext property.
function setupPartReqApiCredentials() {
  const properties = PropertiesService.getScriptProperties();
  const raw = properties.getProperty('PART_REQ_API_PASSWORDS');
  if (!raw) throw new Error('Set PART_REQ_API_PASSWORDS in Script Properties first.');
  const passwords = JSON.parse(raw);
  const users = {};
  ['req', 'wh'].forEach(username => {
    const password = String(passwords[username] || '');
    if (!password) throw new Error('Both req and wh passwords are required.');
    const salt = Utilities.base64Encode(Utilities.newBlob(Utilities.getUuid() + Utilities.getUuid()).getBytes());
    users[username] = { salt, hash: partReqApiPasswordHash_(password, salt) };
  });
  properties.setProperty('PART_REQ_API_USERS', JSON.stringify(users));
  properties.deleteProperty('PART_REQ_API_PASSWORDS');
  return { ok: true, users: ['req', 'wh'], plaintextRemoved: true };
}

function partReqApiGetAuthUsers_() {
  const properties = PropertiesService.getScriptProperties();
  let users = {};
  try {
    users = JSON.parse(properties.getProperty('PART_REQ_API_USERS') || '{}');
  } catch (_) {}
  if (users.req?.salt && users.req?.hash && users.wh?.salt && users.wh?.hash) {
    return users;
  }
  let changed = false;
  try {
    const members = partReqApiGetMembers_(true);
    ['req', 'wh'].forEach(uname => {
      if (users[uname]?.salt && users[uname]?.hash) return;
      const m = members.find(x => x.username.toLowerCase() === uname && x.status === 'approved' && x.password);
      if (m) {
        const salt = Utilities.base64Encode(Utilities.newBlob(Utilities.getUuid() + Utilities.getUuid()).getBytes());
        users[uname] = { salt, hash: partReqApiPasswordHash_(m.password, salt) };
        changed = true;
      }
    });
    if (changed) {
      properties.setProperty('PART_REQ_API_USERS', JSON.stringify(users));
    }
  } catch (_) {}
  return users;
}

function partReqApiChallenge_(usernameValue) {
  const username = String(usernameValue || '').trim().toLowerCase();
  if (!['req', 'wh'].includes(username)) throw new Error('INVALID_CREDENTIALS');
  const users = partReqApiGetAuthUsers_();
  const verifier = users[username];
  if (!verifier?.salt || !verifier?.hash) throw new Error('INVALID_CREDENTIALS');
  return {
    ok: true,
    username,
    role: username === 'req' ? 'requester' : 'warehouse',
    salt: verifier.salt,
    iterations: PART_REQ_API_ITERATIONS,
    hash: 'SHA-256'
  };
}

function partReqApiLogin_(usernameValue, passwordValue, submittedVerifierValue) {
  const username = String(usernameValue || '').trim().toLowerCase();
  const password = String(passwordValue || '');
  const submittedVerifier = String(submittedVerifierValue || '').trim();
  if (!['req', 'wh'].includes(username) || (!password && !submittedVerifier)) throw new Error('INVALID_CREDENTIALS');

  const cache = CacheService.getScriptCache();
  const failKey = `part_req_login_fail_${username}`;
  const failedAttempts = Number(cache.get(failKey) || 0);
  if (failedAttempts >= 10) throw new Error('LOGIN_TEMPORARILY_LOCKED');

  const users = partReqApiGetAuthUsers_();
  const verifier = users[username];
  const valid = verifier && (submittedVerifier
    ? partReqApiConstantTimeEqual_(submittedVerifier, String(verifier.hash || ''))
    : partReqApiPasswordHash_(password, verifier.salt) === verifier.hash);
  if (!valid) {
    cache.put(failKey, String(failedAttempts + 1), 900);
    throw new Error('INVALID_CREDENTIALS');
  }

  cache.remove(failKey);
  const token = `${Utilities.getUuid()}${Utilities.getUuid().replace(/-/g, '')}`;
  const role = username === 'req' ? 'requester' : 'warehouse';
  cache.put(`part_req_session_${token}`, JSON.stringify({ username, role }), PART_REQ_API_SESSION_TTL_SECONDS);
  return { ok: true, token, username, role, expiresIn: PART_REQ_API_SESSION_TTL_SECONDS };
}

function partReqApiConstantTimeEqual_(leftValue, rightValue) {
  const left = String(leftValue || '');
  const right = String(rightValue || '');
  if (!left || left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i++) diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return diff === 0;
}

function partReqApiPasswordHash_(password, saltBase64) {
  const key = Utilities.newBlob(String(password)).getBytes();
  const salt = Utilities.base64Decode(String(saltBase64 || ''));
  let block = salt.concat([0, 0, 0, 1]);
  let u = Utilities.computeHmacSha256Signature(block, key);
  const derived = u.slice();
  for (let round = 1; round < PART_REQ_API_ITERATIONS; round++) {
    u = Utilities.computeHmacSha256Signature(u, key);
    for (let i = 0; i < derived.length; i++) derived[i] = derived[i] ^ u[i];
  }
  return Utilities.base64Encode(derived);
}

function partReqApiGetSession_(tokenValue) {
  const token = String(tokenValue || '');
  if (!/^[a-f0-9-]{50,80}$/i.test(token)) return null;
  const raw = CacheService.getScriptCache().get(`part_req_session_${token}`);
  if (!raw) return null;
  try {
    const session = JSON.parse(raw);
    return ['requester', 'warehouse'].includes(session.role) ? session : null;
  } catch (_) {
    return null;
  }
}

function partReqApiList_() {
  const sheet = partReqApiGetSheet_();
  const rows = partReqApiReadRows_(sheet);
  return rows.map(row => {
    const { _sheetRow, ...publicRow } = row;
    let locations = [];
    try { locations = JSON.parse(String(row.locationsJson || '[]')); } catch (_) {}
    const isDeleted = String(row.issuerNote || '').includes('[DELETED_BY_ADMIN]');
    return {
      ...publicRow,
      sheetRow: _sheetRow,
      deleted: isDeleted,
      deletedAt: isDeleted ? String(row.updatedAt || row.issuedAt || '') : '',
      requestQty: Number(row.requestQty) || 0,
      locations: Array.isArray(locations) ? locations : [],
      issuePhotoDataUrl: '',
      hasPhoto: !isDeleted && ['yes', 'true', '1'].includes(String(row.hasPhoto || '').trim().toLowerCase()),
      photoAttachmentUrl: isDeleted ? '' : String(row.photoUrl || ''),
      leadTimeSummary: row.status === 'issued'
        ? (String(row.leadTimeSummary || '').trim() || formatPartReqLeadTime_(row.requestedAt || row.requestDate, row.issuedAt))
        : ''
    };
  });
}

function partReqApiSave_(session, record) {
  if (!record || typeof record !== 'object') throw new Error('INVALID_RECORD');
  const reqId = String(record.reqId || '').trim();
  if (!reqId || reqId.length > 100) throw new Error('INVALID_REQUEST_ID');

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sheet = partReqApiGetSheet_();
    const rows = partReqApiReadRows_(sheet);
    const existing = rows.find(row => String(row.reqId || '').trim() === reqId) || null;
    const suppliedAt = Date.parse(String(record.updatedAt || record.issuedAt || record.requestedAt || '')) || Date.now();
    const storedAt = Date.parse(String(existing?.updatedAt || existing?.issuedAt || existing?.requestedAt || '')) || 0;
    let merged;

    if (Boolean(record.deleted) || String(record.issuerNote || '').includes('[DELETED_BY_ADMIN]')) {
      if (existing && existing._sheetRow >= 2) {
        sheet.deleteRow(existing._sheetRow);
        SpreadsheetApp.flush();
      }
      return { ok: true, reqId, status: 'deleted', deleted: true, savedAt: new Date().toISOString() };
    }

    if (session.role === 'requester') {
      if (record.status === 'issued' || (existing && existing.status === 'issued')) throw new Error('REQUEST_ALREADY_ISSUED');
      if (existing && existing.status === 'cancelled' && record.status !== 'cancelled') {
        return { ok: true, reqId, status: 'cancelled', savedAt: existing.updatedAt || '', ignoredStaleUpdate: true };
      }
      if (existing?.requesterUsername && String(existing.requesterUsername).toLowerCase() !== session.username && record.status !== 'cancelled') {
        throw new Error('REQUEST_OWNER_MISMATCH');
      }
      if (existing && storedAt > suppliedAt && record.status !== 'cancelled') {
        return { ok: true, reqId, status: existing.status || 'pending', savedAt: existing.updatedAt || '', ignoredStaleUpdate: true };
      }
      const nextStatus = record.status === 'cancelled' ? 'cancelled' : 'pending';
      merged = {
        ...(existing || {}),
        ...record,
        reqId,
        requesterUsername: existing?.requesterUsername || session.username,
        status: nextStatus,
        issuerName: nextStatus === 'cancelled' ? (record.issuerName || existing?.issuerName || '') : (existing?.issuerName || ''),
        issuerUsername: existing?.issuerUsername || '',
        issuerNote: nextStatus === 'cancelled' ? String(record.issuerNote || existing?.issuerNote || '') : (existing?.issuerNote || ''),
        issuedAt: existing?.issuedAt || '',
        locations: existing?.locations || [],
        updatedAt: String(record.updatedAt || record.requestedAt || new Date().toISOString())
      };
    } else {
      if (record.status !== 'issued' && record.status !== 'cancelled') throw new Error('WAREHOUSE_MUST_ISSUE');
      if (record.status === 'cancelled') {
        merged = {
          ...(existing || {}),
          ...record,
          reqId,
          status: 'cancelled',
          issuerNote: String(record.issuerNote || existing?.issuerNote || '[CANCELLED]'),
          updatedAt: String(record.updatedAt || new Date().toISOString())
        };
      } else if (existing?.status === 'issued' && storedAt >= suppliedAt && !record.kingdeeTransferStatus) {
        return { ok: true, reqId, status: 'issued', savedAt: existing.updatedAt || '', ignoredStaleUpdate: true };
      } else {
        const issuedAt = String(record.issuedAt || record.updatedAt || new Date().toISOString());
        const drivePhotoUrl = savePartPhotoToDrive_({ ...(existing || {}), ...record, reqId, issuedAt });
        const finalPhotoUrl = drivePhotoUrl || String(record.photoAttachmentUrl || record.photoUrl || existing?.photoUrl || '');
        merged = existing ? {
          ...existing,
          reqId,
          requestDate: String(record.requestDate || existing.requestDate || ''),
          requestedAt: String(record.requestedAt || existing.requestedAt || ''),
          status: 'issued',
          locations: Array.isArray(record.locations) ? record.locations : (Array.isArray(existing.locations) ? existing.locations : []),
          locationsSummary: String(record.locationsSummary || existing.locationsSummary || ''),
          issuerName: String(record.issuerName || existing.issuerName || session.username),
          issuerUsername: String(existing.issuerUsername || session.username),
          issuerNote: String(record.issuerNote !== undefined ? record.issuerNote : (existing.issuerNote || '')),
          issuedAt: String(existing.issuedAt || issuedAt),
          hasPhoto: Boolean(record.hasPhoto || record.issuePhotoDataUrl || finalPhotoUrl),
          photoTakenAt: String(record.photoTakenAt || existing.photoTakenAt || issuedAt),
          photoAttachmentUrl: finalPhotoUrl,
          photoUrl: finalPhotoUrl,
          kingdeeTransferDoc: String(record.kingdeeTransferDoc !== undefined ? record.kingdeeTransferDoc : (existing.kingdeeTransferDoc || '')),
          kingdeeTransferItem: String(record.kingdeeTransferItem !== undefined ? record.kingdeeTransferItem : (existing.kingdeeTransferItem || '')),
          kingdeeTransferFromBin: String(record.kingdeeTransferFromBin !== undefined ? record.kingdeeTransferFromBin : (existing.kingdeeTransferFromBin || '')),
          kingdeeTransferToWh: String(record.kingdeeTransferToWh !== undefined ? record.kingdeeTransferToWh : (existing.kingdeeTransferToWh || '')),
          kingdeeTransferQty: String(record.kingdeeTransferQty !== undefined ? record.kingdeeTransferQty : (existing.kingdeeTransferQty || '')),
          kingdeeTransferredAt: String(record.kingdeeTransferredAt !== undefined ? record.kingdeeTransferredAt : (existing.kingdeeTransferredAt || '')),
          kingdeeTransferStatus: String(record.kingdeeTransferStatus !== undefined ? record.kingdeeTransferStatus : (existing.kingdeeTransferStatus || '')),
          updatedAt: String(record.updatedAt || issuedAt)
        } : {
          ...record,
          reqId,
          requesterUsername: String(record.requesterUsername || ''),
          requesterName: String(record.requesterName || ''),
          status: 'issued',
          issuerUsername: session.username,
          issuedAt,
          hasPhoto: Boolean(record.hasPhoto || record.issuePhotoDataUrl || finalPhotoUrl),
          photoAttachmentUrl: finalPhotoUrl,
          photoUrl: finalPhotoUrl,
          updatedAt: String(record.updatedAt || issuedAt)
        };
      }
    }

    const row = partReqApiWriteRecord_(sheet, merged, existing);
    partReqApiSendNtfyAlert_(row);
    return { ok: true, reqId, status: row.status, photoUrl: row.photoUrl || '', savedAt: new Date().toISOString() };
  } finally {
    lock.releaseLock();
  }
}

function getOrCreateDriveSubFolder_(parentFolder, name) {
  const it = parentFolder.getFoldersByName(name);
  if (it.hasNext()) return it.next();
  return parentFolder.createFolder(name);
}

// ข้อผิดพลาดล่าสุดตอนบันทึกรูปลง Drive (เช่น ยังไม่ได้อนุญาตสิทธิ์ Drive ให้ Apps Script)
let PART_PHOTO_LAST_ERROR_ = '';

// เจ้าของ Apps Script กดรันฟังก์ชันนี้ 1 ครั้งในหน้า Editor เพื่ออนุญาตสิทธิ์ Google Drive
// (Web App รันในนามเจ้าของ ถ้ายังไม่อนุญาต การบันทึก/ค้นรูปใน Drive จะล้มเหลวทั้งหมด)
function setupPhotoDriveAccess() {
  let baseParent = DriveApp.getRootFolder();
  try {
    const parents = DriveApp.getFileById(PART_REQ_API_SPREADSHEET_ID).getParents();
    if (parents.hasNext()) baseParent = parents.next();
  } catch (_) {}
  const out = {};
  ['H9_Replenish_Photos', 'Part_Requisitions_Photos'].forEach(name => {
    out[name] = getOrCreateDriveSubFolder_(baseParent, name).getUrl();
  });
  Logger.log(JSON.stringify(out, null, 2));
  return out;
}

// บันทึกรูปถ่ายยืนยันการจ่ายขึ้น Google Drive แบ่งโฟลเดอร์: วันที่ (YYYY-MM-DD) -> กะ (กะ A/B) -> <รหัสPart>_<reqId>.jpg
function savePartPhotoToDrive_(record, rootFolderName) {
  PART_PHOTO_LAST_ERROR_ = '';
  try {
    const dataUrl = String(record.issuePhotoDataUrl || '');
    const m = /^data:image\/(jpeg|jpg|png|webp);base64,(.+)$/i.exec(dataUrl);
    if (!m) return '';
    const ext = m[1].toLowerCase() === 'png' ? 'png' : (m[1].toLowerCase() === 'webp' ? 'webp' : 'jpg');
    const mime = ext === 'png' ? 'image/png' : (ext === 'webp' ? 'image/webp' : 'image/jpeg');

    // หาวันที่ (YYYY-MM-DD) จาก issuedAt หรือ requestDate
    let dateFolderName = '';
    const dtStr = String(record.issuedAt || record.photoTakenAt || record.requestDate || '').replace(/[\u200B-\u200D\uFEFF']/g, '').trim();
    const dmy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(dtStr);
    if (dmy) {
      let yyyy = Number(dmy[3]);
      if (yyyy > 2400) yyyy -= 543;
      dateFolderName = `${yyyy}-${String(dmy[2]).padStart(2, '0')}-${String(dmy[1]).padStart(2, '0')}`;
    } else {
      const th = new Date(Date.now() + 7 * 3600 * 1000);
      dateFolderName = th.toISOString().slice(0, 10);
    }

    const shiftRaw = String(record.shift || 'A').trim().toUpperCase();
    const shiftFolderName = `กะ ${shiftRaw === 'B' ? 'B' : 'A'}`;
    const matCode = String(record.materialCode || 'PART').trim().replace(/[^A-Za-z0-9._-]/g, '_');
    const reqId = String(record.reqId || 'REQ').trim().replace(/[^A-Za-z0-9._-]/g, '_');
    const fileName = `${matCode}_${reqId}.${ext}`;

    // วางโฟลเดอร์หลัก Part_Requisitions_Photos ไว้ข้าง Google Sheet (หรือ My Drive)
    let baseParent = DriveApp.getRootFolder();
    try {
      const ssFile = DriveApp.getFileById(PART_REQ_API_SPREADSHEET_ID);
      const parents = ssFile.getParents();
      if (parents.hasNext()) baseParent = parents.next();
    } catch (_) {}

    const rootFolder = getOrCreateDriveSubFolder_(baseParent, rootFolderName || 'Part_Requisitions_Photos');
    const dateFolder = getOrCreateDriveSubFolder_(rootFolder, dateFolderName);
    const shiftFolder = getOrCreateDriveSubFolder_(dateFolder, shiftFolderName);

    // ลบไฟล์เดิมถ้ามี reqId ซ้ำ
    const existingFiles = shiftFolder.getFilesByName(fileName);
    while (existingFiles.hasNext()) {
      existingFiles.next().setTrashed(true);
    }

    const bytes = Utilities.base64Decode(m[2]);
    const blob = Utilities.newBlob(bytes, mime, fileName);
    const file = shiftFolder.createFile(blob);
    try {
      file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    } catch (_) {}

    return `https://drive.google.com/thumbnail?id=${file.getId()}&sz=w1200`;
  } catch (err) {
    PART_PHOTO_LAST_ERROR_ = String(err && err.message || err).slice(0, 300);
    return '';
  }
}

function formatPartReqDateTime_(val, fallbackVal) {
  let raw = String(val || '').replace(/[\u200B-\u200D\uFEFF']/g, '').trim();
  const fb = String(fallbackVal || '').replace(/[\u200B-\u200D\uFEFF']/g, '').trim();
  const isDateOnlyOrMidnight = !raw || /^\d{4}-\d{2}-\d{2}$/.test(raw) || /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(raw) || /00:00:00/.test(raw);
  if (isDateOnlyOrMidnight && fb && !/00:00:00/.test(fb)) raw = fb;
  if (!raw) return '';
  const dmy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(raw);
  if (dmy) {
    let yyyy = Number(dmy[3]);
    if (yyyy > 2400) yyyy -= 543;
    const pad2 = n => String(n).padStart(2, '0');
    return `${pad2(dmy[1])}/${pad2(dmy[2])}/${yyyy}\u200B ${pad2(dmy[4] || 0)}:${pad2(dmy[5] || 0)}:${pad2(dmy[6] || 0)}`;
  }
  const cleanStr = raw.replace(/\s*\([^)]*\)\s*$/, '').trim();
  const ms = Date.parse(cleanStr);
  if (!Number.isFinite(ms)) return raw;
  const th = new Date(ms + 7 * 3600 * 1000);
  const pad2 = n => String(n).padStart(2, '0');
  return `${pad2(th.getUTCDate())}/${pad2(th.getUTCMonth() + 1)}/${th.getUTCFullYear()}\u200B ${pad2(th.getUTCHours())}:${pad2(th.getUTCMinutes())}:${pad2(th.getUTCSeconds())}`;
}

function parsePartReqTimeMs_(val) {
  const raw = String(val || '').replace(/[\u200B-\u200D\uFEFF']/g, '').trim();
  if (!raw) return 0;
  const dmy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(raw);
  if (dmy) {
    let yyyy = Number(dmy[3]);
    if (yyyy > 2400) yyyy -= 543;
    const ms = Date.UTC(yyyy, Number(dmy[2]) - 1, Number(dmy[1]), Number(dmy[4] || 0), Number(dmy[5] || 0), Number(dmy[6] || 0)) - 7 * 3600 * 1000;
    return Number.isFinite(ms) ? ms : 0;
  }
  const ms = Date.parse(raw.replace(/\s*\([^)]*\)\s*$/, '').trim());
  return Number.isFinite(ms) ? ms : 0;
}

function formatPartReqLeadTime_(requestedVal, issuedVal) {
  const startMs = parsePartReqTimeMs_(requestedVal);
  const endMs = parsePartReqTimeMs_(issuedVal);
  if (!startMs || !endMs || endMs < startMs) return '';
  const totalSec = Math.round((endMs - startMs) / 1000);
  if (totalSec < 60) return `${totalSec} วินาที`;
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const parts = [];
  if (days > 0) parts.push(`${days} วัน`);
  if (hours > 0) parts.push(`${hours} ชม.`);
  if (mins > 0) parts.push(`${mins} นาที`);
  if (days === 0 && hours === 0 && secs > 0) parts.push(`${secs} วินาที`);
  return parts.join(' ');
}

function partReqApiToRow_(record) {
  return {
    reqId: String(record.reqId || ''),
    requestDate: formatPartReqDateTime_(record.requestDate, record.requestedAt),
    moNumber: String(record.moNumber || ''),
    ppbomNumber: String(record.ppbomNumber || ''),
    directTransferDocs: String(record.directTransferDocs || ''),
    materialCode: String(record.materialCode || ''),
    materialName: String(record.materialName || ''),
    specification: String(record.specification || ''),
    requestQty: Number(record.requestQty) || 0,
    unit: String(record.unit || 'PCS'),
    reason: String(record.reason || ''),
    requesterName: String(record.requesterName || ''),
    requesterUsername: String(record.requesterUsername || ''),
    shift: String(record.shift || 'A'),
    requesterNote: String(record.requesterNote || ''),
    requestedAt: formatPartReqDateTime_(record.requestedAt, record.requestDate),
    status: record.status === 'issued' ? 'issued' : (record.status === 'cancelled' ? 'cancelled' : 'pending'),
    locationsSummary: String(record.locationsSummary || ''),
    locationsJson: JSON.stringify(Array.isArray(record.locations) ? record.locations : []),
    issuerName: String(record.issuerName || ''),
    issuerUsername: String(record.issuerUsername || ''),
    issuerNote: String(record.issuerNote || ''),
    issuedAt: record.issuedAt ? formatPartReqDateTime_(record.issuedAt) : '',
    hasPhoto: Boolean(record.hasPhoto || record.issuePhotoDataUrl || record.photoUrl),
    photoTakenAt: (record.photoTakenAt || record.issuedAt) ? formatPartReqDateTime_(record.photoTakenAt || record.issuedAt) : '',
    updatedAt: formatPartReqDateTime_(record.updatedAt || record.issuedAt || record.requestedAt || new Date().toISOString()),
    photoUrl: String(record.photoAttachmentUrl || record.photoUrl || ''),
    leadTimeSummary: record.status === 'issued'
      ? (String(record.leadTimeSummary || '').trim() || formatPartReqLeadTime_(record.requestedAt || record.requestDate, record.issuedAt))
      : '',
    kingdeeTransferDoc: String(record.kingdeeTransferDoc || ''),
    kingdeeTransferItem: String(record.kingdeeTransferItem || ''),
    kingdeeTransferFromBin: String(record.kingdeeTransferFromBin || ''),
    kingdeeTransferToWh: String(record.kingdeeTransferToWh || ''),
    kingdeeTransferQty: String(record.kingdeeTransferQty || ''),
    kingdeeTransferredAt: record.kingdeeTransferredAt ? formatPartReqDateTime_(record.kingdeeTransferredAt) : '',
    kingdeeTransferStatus: String(record.kingdeeTransferStatus || '')
  };
}

function partReqApiGetStaffRoster_() {
  try {
    const ss = SpreadsheetApp.openById(PART_REQ_API_SPREADSHEET_ID);
    const sheet = ss.getSheetByName('PartStaff') || ss.getSheetByName('คนเบิกจ่าย') || ss.getSheetByName('Staff');
    if (!sheet) {
      const created = ss.insertSheet('PartStaff');
      created.getRange(1, 1, 1, 4).setValues([['คนเบิก Part', 'คนจ่าย Part', 'ชื่อ-นามสกุล', 'หน้าที่ (คนเบิก / คนจ่าย)']]);
      created.setFrozenRows(1);
      return { sheetName: 'PartStaff', requesters: [], issuers: [] };
    }
    const values = sheet.getDataRange().getValues();
    const requesters = [];
    const issuers = [];
    if (values.length >= 2) {
      const headers = values[0].map(h => String(h || '').trim().toLowerCase());
      const reqCol = headers.findIndex(h => h.includes('คนเบิก') || h.includes('ผู้เบิก') || h === 'requester');
      const whCol = headers.findIndex(h => h.includes('คนจ่าย') || h.includes('ผู้จ่าย') || h === 'warehouse' || h === 'issuer');
      const nameCol = headers.findIndex(h => h.includes('ชื่อ') || h === 'name');
      const roleCol = headers.findIndex(h => h.includes('หน้าที่') || h.includes('ตำแหน่ง') || h === 'role');
      for (let r = 1; r < values.length; r++) {
        const row = values[r];
        if (reqCol >= 0 && String(row[reqCol] || '').trim()) requesters.push(String(row[reqCol]).trim());
        if (whCol >= 0 && String(row[whCol] || '').trim()) issuers.push(String(row[whCol]).trim());
        if (nameCol >= 0 && roleCol >= 0) {
          const n = String(row[nameCol] || '').trim();
          const rl = String(row[roleCol] || '').trim().toLowerCase();
          if (n) {
            if (rl.includes('เบิก') || rl.includes('req')) requesters.push(n);
            if (rl.includes('จ่าย') || rl.includes('wh') || rl.includes('คลัง') || rl.includes('issu')) issuers.push(n);
          }
        }
      }
    }
    return { sheetName: sheet.getName(), requesters, issuers };
  } catch (_) {
    return { sheetName: 'PartStaff', requesters: [], issuers: [] };
  }
}

function partReqApiSaveStaffRoster_(roster) {
  const ss = SpreadsheetApp.openById(PART_REQ_API_SPREADSHEET_ID);
  let sheet = ss.getSheetByName('PartStaff') || ss.getSheetByName('คนเบิกจ่าย') || ss.getSheetByName('Staff');
  if (!sheet) {
    sheet = ss.insertSheet('PartStaff');
  }
  const reqList = Array.isArray(roster?.requesters) ? roster.requesters.map(v => String(v || '').trim()).filter(Boolean) : [];
  const issList = Array.isArray(roster?.issuers) ? roster.issuers.map(v => String(v || '').trim()).filter(Boolean) : [];
  const maxRows = Math.max(reqList.length, issList.length);
  sheet.clearContents();
  sheet.getRange(1, 1, 1, 2).setValues([['คนเบิก Part', 'คนจ่าย Part']]);
  sheet.setFrozenRows(1);
  if (maxRows > 0) {
    const rows = [];
    for (let i = 0; i < maxRows; i++) {
      rows.push([reqList[i] || '', issList[i] || '']);
    }
    sheet.getRange(2, 1, maxRows, 2).setValues(rows);
  }
  SpreadsheetApp.flush();
  return { sheetName: sheet.getName(), requesters: reqList, issuers: issList };
}

function setupPartStaffSheet() {
  return partReqApiGetStaffRoster_();
}

const MEMBERS_SHEET_NAME = 'Members';
const MEMBERS_HEADERS = ['id', 'username', 'name', 'department', 'role', 'password', 'status', 'approvedAt', 'createdAt'];

function partReqApiGetMembersSheet_() {
  const ss = SpreadsheetApp.openById(PART_REQ_API_SPREADSHEET_ID);
  let sheet = ss.getSheetByName(MEMBERS_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(MEMBERS_SHEET_NAME);
  }
  const width = Math.max(sheet.getLastColumn(), MEMBERS_HEADERS.length);
  const firstRow = sheet.getLastRow() >= 1 ? sheet.getRange(1, 1, 1, width).getValues()[0] : [];
  if (!firstRow.some(v => String(v || '').trim())) {
    sheet.getRange(1, 1, 1, MEMBERS_HEADERS.length).setValues([MEMBERS_HEADERS]);
    sheet.setFrozenRows(1);
    const nowIso = new Date().toISOString();
    const defaults = [
      ['usr-admin', 'admin', 'ผู้ดูแลระบบ (Admin)', 'ส่วนกลาง / Management', 'admin', 'admin1234', 'approved', nowIso, nowIso],
      ['usr-user', 'user', 'ผู้ใช้งานทั่วไป (User)', 'H9 Assembly Production Line', 'admin', 'user1234', 'approved', nowIso, nowIso],
      ['usr-req', 'req', 'พนักงานเบิก Part (Production)', 'H9 Assembly Production Line', 'requester', '1234', 'approved', nowIso, nowIso],
      ['usr-wh', 'wh', 'เจ้าหน้าที่คลังจ่าย Part (Warehouse)', 'Warehouse / Logistics', 'warehouse', '1234', 'approved', nowIso, nowIso]
    ];
    sheet.getRange(2, 1, defaults.length, MEMBERS_HEADERS.length).setValues(defaults);
    SpreadsheetApp.flush();
  }
  return sheet;
}

function partReqApiGetMembers_(includeSecrets) {
  const sheet = partReqApiGetMembersSheet_();
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  const rows = sheet.getRange(2, 1, lastRow - 1, MEMBERS_HEADERS.length).getValues();
  return rows.map(r => ({
    id: String(r[0] || '').trim(),
    username: String(r[1] || '').trim(),
    name: String(r[2] || '').trim(),
    department: String(r[3] || '').trim(),
    role: String(r[4] || 'user').trim().toLowerCase(),
    password: includeSecrets ? String(r[5] || '').trim() : '••••••••',
    status: String(r[6] || 'approved').trim().toLowerCase(),
    approvedAt: String(r[7] || '').trim(),
    createdAt: String(r[8] || '').trim()
  })).filter(u => u.username);
}

function partReqApiMemberLogin_(usernameRaw, passwordRaw) {
  const uname = String(usernameRaw || '').trim().toLowerCase();
  const pwd = String(passwordRaw || '').trim();
  if (!uname || !pwd) return { ok: false, error: 'INVALID_CREDENTIALS' };
  const all = partReqApiGetMembers_(true);
  const found = all.find(u => u.username.toLowerCase() === uname);
  if (!found || found.password !== pwd) {
    return { ok: false, error: 'INVALID_CREDENTIALS' };
  }
  let token = '';
  if (found.status === 'approved') {
    token = `${Utilities.getUuid()}${Utilities.getUuid().replace(/-/g, '')}`;
    const apiRole = found.role === 'requester' ? 'requester' : 'warehouse';
    CacheService.getScriptCache().put(
      `part_req_session_${token}`,
      JSON.stringify({ username: found.username, role: apiRole }),
      PART_REQ_API_SESSION_TTL_SECONDS
    );
  }
  return {
    ok: true,
    token,
    expiresIn: PART_REQ_API_SESSION_TTL_SECONDS,
    user: {
      id: found.id,
      username: found.username,
      name: found.name,
      department: found.department,
      role: found.role,
      status: found.status,
      approvedAt: found.approvedAt,
      createdAt: found.createdAt
    }
  };
}

function partReqApiMemberRegister_(regUser) {
  const uname = String(regUser?.username || '').trim().toLowerCase();
  const pwd = String(regUser?.password || '').trim();
  if (!uname || !pwd || pwd.length < 4) return { ok: false, error: 'INVALID_INPUT' };
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const existing = partReqApiGetMembers_(true);
    if (existing.some(u => u.username.toLowerCase() === uname)) {
      return { ok: false, error: 'USERNAME_EXISTS' };
    }
    const sheet = partReqApiGetMembersSheet_();
    const nowIso = new Date().toISOString();
    const row = [
      String(regUser.id || ('u_' + Date.now())),
      uname,
      String(regUser.name || uname).trim(),
      String(regUser.department || 'ทั่วไป').trim(),
      ['requester', 'warehouse', 'user'].includes(String(regUser.role || '').toLowerCase()) ? String(regUser.role).toLowerCase() : 'requester',
      pwd,
      'pending',
      '',
      String(regUser.createdAt || nowIso)
    ];
    sheet.appendRow(row);
    SpreadsheetApp.flush();
    return { ok: true, username: uname, status: 'pending' };
  } finally {
    lock.releaseLock();
  }
}

function partReqApiMemberResetPassword_(usernameRaw, newPassRaw) {
  const uname = String(usernameRaw || '').trim().toLowerCase();
  const newPass = String(newPassRaw || '').trim();
  if (!uname || newPass.length < 4) return { ok: false, error: 'INVALID_PASSWORD' };
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const sheet = partReqApiGetMembersSheet_();
    const lastRow = sheet.getLastRow();
    if (lastRow >= 2) {
      const rows = sheet.getRange(2, 1, lastRow - 1, MEMBERS_HEADERS.length).getValues();
      for (let i = 0; i < rows.length; i++) {
        if (String(rows[i][1] || '').trim().toLowerCase() === uname) {
          sheet.getRange(i + 2, 6).setValue(newPass);
          SpreadsheetApp.flush();
          return { ok: true, username: uname };
        }
      }
    }
    return { ok: false, error: 'USER_NOT_FOUND' };
  } finally {
    lock.releaseLock();
  }
}

function partReqApiSaveMembers_(users) {
  const list = Array.isArray(users) ? users.filter(u => u && u.username) : [];
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const existingSecrets = new Map();
    for (const ex of partReqApiGetMembers_(true)) {
      existingSecrets.set(ex.username.toLowerCase(), ex.password);
    }
    const sheet = partReqApiGetMembersSheet_();
    sheet.clearContents();
    sheet.getRange(1, 1, 1, MEMBERS_HEADERS.length).setValues([MEMBERS_HEADERS]);
    sheet.setFrozenRows(1);
    if (list.length) {
      const rows = list.map(u => {
        const uname = String(u.username || '').trim();
        const incomingPwd = String(u.password || '').trim();
        const keptPwd = (incomingPwd && incomingPwd !== '••••••••') ? incomingPwd : (existingSecrets.get(uname.toLowerCase()) || '1234');
        return [
          String(u.id || ('usr-' + uname)),
          uname,
          String(u.name || uname).trim(),
          String(u.department || '').trim(),
          String(u.role || 'user').trim().toLowerCase(),
          keptPwd,
          String(u.status || 'approved').trim().toLowerCase(),
          String(u.approvedAt || '').trim(),
          String(u.createdAt || '').trim()
        ];
      });
      sheet.getRange(2, 1, rows.length, MEMBERS_HEADERS.length).setValues(rows);
    }
    SpreadsheetApp.flush();
    return partReqApiGetMembers_(false);
  } finally {
    lock.releaseLock();
  }
}

function setupAllPlannerSheets() {
  const reqSheet = partReqApiGetSheet_();
  const staff = partReqApiGetStaffRoster_();
  const members = partReqApiGetMembers_();
  const pushSheet = partReqApiGetPushSheet_();
  const pdfSheet = partReqApiGetOrderPdfSheet_();
  const kingdeeLogSheet = partReqApiGetKingdeeLogSheet_();
  const pickSheet = partReqApiGetPickSheet_();
  const authUsers = partReqApiGetAuthUsers_();
  // Ensure Google Drive permission is authorized for Part photos & Order PDFs
  const driveRootName = DriveApp.getRootFolder().getName();
  return {
    ok: true,
    sheets: [reqSheet.getName(), staff.sheetName || 'PartStaff', MEMBERS_SHEET_NAME, pushSheet.getName(), pdfSheet.getName(), kingdeeLogSheet.getName(), pickSheet.getName()],
    membersCount: members.length,
    apiAuthReady: Boolean(authUsers.req && authUsers.wh),
    driveReady: Boolean(driveRootName)
  };
}

const KINGDEE_SYNC_LOG_SHEET_NAME = 'KingdeeSyncLog';
const KINGDEE_SYNC_LOG_HEADERS = [
  'timestamp', 'triggerSource', 'status', 'dataFreshness',
  'inventoryFile', 'inventoryFileTime', 'inventoryRows',
  'pmlFile', 'pmlRows', 'dtFile', 'prFile',
  'execOrders', 'barcodeOrders', 'durationSec',
  'outputSummary', 'errorMessage'
];

function partReqApiGetKingdeeLogSheet_() {
  const ss = SpreadsheetApp.openById(PART_REQ_API_SPREADSHEET_ID);
  let sheet = ss.getSheetByName(KINGDEE_SYNC_LOG_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(KINGDEE_SYNC_LOG_SHEET_NAME);
  }
  const width = Math.max(sheet.getLastColumn(), KINGDEE_SYNC_LOG_HEADERS.length);
  const firstRow = sheet.getLastRow() >= 1 ? sheet.getRange(1, 1, 1, width).getValues()[0] : [];
  if (!firstRow.some(v => String(v || '').trim())) {
    sheet.getRange(1, 1, 1, KINGDEE_SYNC_LOG_HEADERS.length).setValues([KINGDEE_SYNC_LOG_HEADERS]);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function partReqApiAppendKingdeeLog_(entry) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const sheet = partReqApiGetKingdeeLogSheet_();
    const row = [
      formatPartReqDateTime_(entry?.timestamp || new Date().toISOString(), '', true),
      String(entry?.triggerSource || ''),
      String(entry?.status || 'SUCCESS'),
      String(entry?.dataFreshness || ''),
      String(entry?.inventoryFile || ''),
      String(entry?.inventoryFileTime || ''),
      Number(entry?.inventoryRows) || 0,
      String(entry?.pmlFile || ''),
      Number(entry?.pmlRows) || 0,
      String(entry?.dtFile || ''),
      String(entry?.prFile || ''),
      Number(entry?.execOrders) || 0,
      Number(entry?.barcodeOrders) || 0,
      Number(entry?.durationSec) || 0,
      String(entry?.outputSummary || ''),
      String(entry?.errorMessage || '')
    ];
    // Insert newest log at row 2 (right below header) so latest runs are always at the top
    sheet.insertRowAfter(1);
    sheet.getRange(2, 1, 1, KINGDEE_SYNC_LOG_HEADERS.length).setValues([row]);
    // Keep at most 500 log rows so sheet stays fast
    const lastRow = sheet.getLastRow();
    if (lastRow > 501) {
      sheet.deleteRows(502, lastRow - 501);
    }
    SpreadsheetApp.flush();
    return { ok: true, sheetName: KINGDEE_SYNC_LOG_SHEET_NAME, timestamp: row[0] };
  } finally {
    lock.releaseLock();
  }
}

function partReqApiListKingdeeLogs_() {
  const sheet = partReqApiGetKingdeeLogSheet_();
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  const count = Math.min(lastRow - 1, 100);
  const rows = sheet.getRange(2, 1, count, KINGDEE_SYNC_LOG_HEADERS.length).getValues();
  return rows.map(r => {
    const obj = {};
    KINGDEE_SYNC_LOG_HEADERS.forEach((h, i) => { obj[h] = r[i]; });
    return obj;
  });
}

// ===== PickingLog: สถานะการเบิก Part ตามใบเบิก ZJDB (หน้า จัดออร์เดอร์) — 1 แถวต่อ 1 บรรทัดในใบเบิก =====
const PICKING_LOG_SHEET_NAME = 'PickingLog';
const PICKING_LOG_HEADERS = [
  'key', 'docNo', 'lineNo', 'moNumbers', 'materialCode', 'materialName', 'lotNumber',
  'fromWarehouse', 'fromBin', 'qty', 'status', 'pickedBy', 'pickedByUser', 'pickedAt', 'updatedAt',
  'pickedQty', 'actualBin', 'actualLot'
];

function partReqApiGetPickSheet_() {
  const ss = SpreadsheetApp.openById(PART_REQ_API_SPREADSHEET_ID);
  let sheet = ss.getSheetByName(PICKING_LOG_SHEET_NAME);
  if (!sheet) sheet = ss.insertSheet(PICKING_LOG_SHEET_NAME);
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, PICKING_LOG_HEADERS.length).setValues([PICKING_LOG_HEADERS]);
    sheet.setFrozenRows(1);
    // คอลัมน์ key / lotNumber เป็นข้อความเสมอ ไม่ให้ Sheet แปลงเป็นตัวเลข
    sheet.getRange('A:A').setNumberFormat('@');
    sheet.getRange('G:G').setNumberFormat('@');
  } else if (sheet.getLastColumn() < PICKING_LOG_HEADERS.length) {
    // เพิ่มหัวคอลัมน์ใหม่ (เช่น pickedQty) ให้ชีตเดิม
    sheet.getRange(1, 1, 1, PICKING_LOG_HEADERS.length).setValues([PICKING_LOG_HEADERS]);
  }
  return sheet;
}

function partReqApiPickRowToObj_(r) {
  const o = {};
  PICKING_LOG_HEADERS.forEach((h, i) => { o[h] = r[i] === null || r[i] === undefined ? '' : r[i]; });
  o.key = String(o.key || '');
  o.qty = Number(o.qty) || 0;
  o.lineNo = Number(o.lineNo) || 0;
  o.status = String(o.status || '');
  o.pickedQty = o.pickedQty === '' ? '' : Number(o.pickedQty) || 0;
  return o;
}

function partReqApiListPicks_(sinceValue) {
  const sheet = partReqApiGetPickSheet_();
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  const since = String(sinceValue || '');
  return sheet.getRange(2, 1, lastRow - 1, PICKING_LOG_HEADERS.length).getValues()
    .map(partReqApiPickRowToObj_)
    .filter(o => o.key && (!since || String(o.updatedAt) > since));
}

function partReqApiSavePicks_(session, lines) {
  if (!Array.isArray(lines) || !lines.length) throw new Error('PICK_NO_LINES');
  if (lines.length > 500) throw new Error('PICK_TOO_MANY_LINES');
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sheet = partReqApiGetPickSheet_();
    const lastRow = sheet.getLastRow();
    const keys = lastRow >= 2 ? sheet.getRange(2, 1, lastRow - 1, 1).getValues().map(r => String(r[0] || '')) : [];
    const rowByKey = new Map();
    keys.forEach((k, i) => { if (k) rowByKey.set(k, i + 2); });
    const nowIso = new Date().toISOString();
    const nowTh = formatPartReqDateTime_(nowIso);
    const saved = [];
    const appends = [];
    const appendIndexByKey = new Map();
    lines.forEach(line => {
      const key = String(line && line.key || '').slice(0, 300);
      if (!key) return;
      const status = ['picked', 'partial'].includes(String(line.status || '')) ? String(line.status) : 'unpicked';
      const picked = status !== 'unpicked';
      const row = [
        key,
        String(line.docNo || '').slice(0, 60),
        Number(line.lineNo) || 0,
        String(line.moNumbers || '').slice(0, 500),
        String(line.materialCode || '').slice(0, 60),
        String(line.materialName || '').slice(0, 200),
        String(line.lotNumber || '').slice(0, 60),
        String(line.fromWarehouse || '').slice(0, 120),
        String(line.fromBin || '').slice(0, 60),
        Number(line.qty) || 0,
        status,
        picked ? String(line.pickedBy || '').slice(0, 80) : '',
        picked ? String(session.username || '') : '',
        picked ? nowTh : '',
        nowIso,
        picked ? (status === 'partial' ? Math.max(0, Number(line.pickedQty) || 0) : (Number(line.qty) || 0)) : '',
        picked ? String(line.actualBin || '').slice(0, 60) : '',
        picked ? String(line.actualLot || '').slice(0, 60) : ''
      ];
      const existingRow = rowByKey.get(key);
      if (existingRow > 0) sheet.getRange(existingRow, 1, 1, row.length).setValues([row]);
      else if (appendIndexByKey.has(key)) appends[appendIndexByKey.get(key)] = row;
      else { appendIndexByKey.set(key, appends.length); appends.push(row); }
      saved.push(partReqApiPickRowToObj_(row));
    });
    if (appends.length) {
      sheet.getRange(sheet.getLastRow() + 1, 1, appends.length, PICKING_LOG_HEADERS.length).setValues(appends);
    }
    SpreadsheetApp.flush();
    return { ok: true, items: saved, savedAt: nowIso };
  } finally {
    lock.releaseLock();
  }
}

const ORDER_PDF_LINKS_SHEET_NAME = 'OrderPdfLinks';
const ORDER_PDF_LINKS_HEADERS = ['moNumber', 'docType', 'docNumber', 'fileName', 'fileId', 'fileUrl', 'previewUrl', 'folderUrl', 'updatedAt'];

function partReqApiGetOrderPdfSheet_() {
  const ss = SpreadsheetApp.openById(PART_REQ_API_SPREADSHEET_ID);
  let sheet = ss.getSheetByName(ORDER_PDF_LINKS_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(ORDER_PDF_LINKS_SHEET_NAME);
  }
  const width = Math.max(sheet.getLastColumn(), ORDER_PDF_LINKS_HEADERS.length);
  const firstRow = sheet.getLastRow() >= 1 ? sheet.getRange(1, 1, 1, width).getValues()[0] : [];
  if (!firstRow.some(v => String(v || '').trim())) {
    sheet.getRange(1, 1, 1, ORDER_PDF_LINKS_HEADERS.length).setValues([ORDER_PDF_LINKS_HEADERS]);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function partReqApiListOrderPdfs_() {
  const sheet = partReqApiGetOrderPdfSheet_();
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  const rows = sheet.getRange(2, 1, lastRow - 1, ORDER_PDF_LINKS_HEADERS.length).getValues();
  return rows.map(r => ({
    moNumber: String(r[0] || '').trim(),
    docType: String(r[1] || 'order').trim().toLowerCase(),
    docNumber: String(r[2] || '').trim(),
    fileName: String(r[3] || '').trim(),
    fileId: String(r[4] || '').trim(),
    fileUrl: String(r[5] || '').trim(),
    previewUrl: String(r[6] || '').trim(),
    folderUrl: String(r[7] || '').trim(),
    updatedAt: String(r[8] || '').trim()
  })).filter(x => x.moNumber && x.fileId);
}

function partReqApiSaveOrderPdfToDrive_(doc) {
  const moNumber = String(doc?.moNumber || '').trim().replace(/[\\/:*?"<>|]/g, '_') || 'UNKNOWN_MO';
  const docType = String(doc?.docType || 'order').trim().toLowerCase() === 'transfer' ? 'transfer' : 'order';
  const docNumber = String(doc?.docNumber || moNumber).trim();
  const rawFileName = String(doc?.fileName || `${docNumber}.pdf`).trim().replace(/[\\/:*?"<>|]/g, '_');
  const fileName = /\.pdf$/i.test(rawFileName) ? rawFileName : `${rawFileName}.pdf`;
  const pdfBase64 = String(doc?.pdfBase64 || '').replace(/^data:application\/pdf;base64,/i, '').trim();
  const htmlContent = String(doc?.html || '').trim();
  if (!pdfBase64 && !htmlContent) throw new Error('EMPTY_PDF_CONTENT');

  const rootFolder = getOrCreateDriveSubFolder_(DriveApp.getRootFolder(), 'Production_Orders_PDF');
  const moFolder = getOrCreateDriveSubFolder_(rootFolder, moNumber);

  // แทนที่ไฟล์ชื่อเดียวกันในโฟลเดอร์ MO เดิมเพื่อไม่ให้ซ้ำ
  const existingFiles = moFolder.getFilesByName(fileName);
  while (existingFiles.hasNext()) {
    try { existingFiles.next().setTrashed(true); } catch (_) {}
  }

  let pdfBlob;
  if (pdfBase64) {
    const bytes = Utilities.base64Decode(pdfBase64);
    pdfBlob = Utilities.newBlob(bytes, 'application/pdf', fileName);
  } else {
    const htmlBlob = Utilities.newBlob(htmlContent, 'text/html; charset=utf-8', fileName.replace(/\.pdf$/i, '.html'));
    pdfBlob = htmlBlob.getAs('application/pdf').setName(fileName);
  }
  const file = moFolder.createFile(pdfBlob);
  try {
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (_) {}

  const fileId = file.getId();
  const fileUrl = `https://drive.google.com/file/d/${fileId}/view`;
  const previewUrl = `https://drive.google.com/file/d/${fileId}/preview`;
  const folderUrl = moFolder.getUrl();
  const nowStr = formatPartReqDateTime_(new Date().toISOString(), '', true);

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const sheet = partReqApiGetOrderPdfSheet_();
    const lastRow = sheet.getLastRow();
    let targetRow = lastRow + 1;
    if (lastRow >= 2) {
      const existing = sheet.getRange(2, 1, lastRow - 1, 3).getValues();
      for (let i = 0; i < existing.length; i++) {
        if (String(existing[i][0] || '').trim() === moNumber &&
            String(existing[i][1] || '').trim().toLowerCase() === docType &&
            String(existing[i][2] || '').trim() === docNumber) {
          targetRow = i + 2;
          break;
        }
      }
    }
    sheet.getRange(targetRow, 1, 1, ORDER_PDF_LINKS_HEADERS.length).setValues([[
      moNumber, docType, docNumber, fileName, fileId, fileUrl, previewUrl, folderUrl, nowStr
    ]]);
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }

  return {
    ok: true,
    moNumber,
    docType,
    docNumber,
    fileName,
    fileId,
    fileUrl,
    previewUrl,
    folderUrl
  };
}

function partReqApiGetSheet_() {
  const ss = SpreadsheetApp.openById(PART_REQ_API_SPREADSHEET_ID);
  let sheet = ss.getSheetByName(PART_REQ_API_SHEET_NAME);
  if (!sheet) sheet = ss.insertSheet(PART_REQ_API_SHEET_NAME);
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, PART_REQ_API_HEADERS.length).setValues([PART_REQ_API_HEADERS]);
    sheet.setFrozenRows(1);
  } else {
    const existingHeaders = sheet.getRange(1, 1, 1, Math.max(sheet.getLastColumn(), PART_REQ_API_HEADERS.length)).getValues()[0];
    const headerSet = new Set(existingHeaders.map(value => String(value || '').trim()).filter(Boolean));
    const missing = PART_REQ_API_HEADERS.filter(header => !headerSet.has(header));
    if (missing.length) {
      const startColumn = Math.max(sheet.getLastColumn(), 1) + 1;
      sheet.getRange(1, startColumn, 1, missing.length).setValues([missing]);
    }
  }
  return sheet;
}

function partReqApiReadRows_(sheet) {
  const values = sheet.getDataRange().getValues();
  if (values.length < 2) return [];
  const headers = values[0].map(value => String(value || '').trim());
  return values.slice(1).map((row, index) => ({ row, sheetRow: index + 2 }))
    .filter(entry => entry.row.some(value => value !== '' && value !== null)).map(({ row, sheetRow }) => {
    const item = {};
    headers.forEach((header, index) => { if (header) item[header] = row[index]; });
    item._sheetRow = sheetRow;
    return item;
  }).filter(item => item.reqId);
}

function partReqApiWriteRecord_(sheet, record, existing) {
  const width = Math.max(sheet.getLastColumn(), PART_REQ_API_HEADERS.length);
  const currentHeaders = sheet.getRange(1, 1, 1, width).getValues()[0].map(value => String(value || '').trim());
  const sheetRow = existing?._sheetRow || (sheet.getLastRow() + 1);
  const partRow = partReqApiToRow_(record);
  const columnByHeader = new Map();
  currentHeaders.forEach((header, index) => { if (header) columnByHeader.set(header, index + 1); });

  // Preserve columns owned by other Sheet tooling, but update this Part row in one batch.
  const rowRange = sheet.getRange(sheetRow, 1, 1, width);
  const rowValues = rowRange.getValues()[0];
  const rowFormulas = rowRange.getFormulas()[0];
  rowFormulas.forEach((formula, index) => { if (formula) rowValues[index] = formula; });
  Object.entries(partRow).forEach(([header, value]) => {
    const column = columnByHeader.get(header);
    if (!column) return;
    rowValues[column - 1] = value === undefined || value === null ? '' : value;
  });

  rowRange.setValues([rowValues]);
  SpreadsheetApp.flush();
  const savedValues = rowRange.getValues()[0];
  const savedByHeader = {};
  currentHeaders.forEach((header, index) => { if (header) savedByHeader[header] = savedValues[index]; });
  if (String(savedByHeader.reqId || '').trim() !== partRow.reqId ||
      String(savedByHeader.status || '').trim() !== partRow.status ||
      String(savedByHeader.updatedAt || '').trim() !== partRow.updatedAt) {
    throw new Error('PART_WRITE_VERIFY_FAILED');
  }
  return partRow;
}

const PART_REQ_PUSH_SHEET_NAME = 'PushSubscriptions';
const PART_REQ_PUSH_HEADERS = ['endpoint', 'role', 'username', 'staffName', 'subscriptionJson', 'updatedAt'];

function partReqApiGetPushSheet_() {
  const spreadsheet = SpreadsheetApp.openById(PART_REQ_API_SPREADSHEET_ID);
  let sheet = spreadsheet.getSheetByName(PART_REQ_PUSH_SHEET_NAME);
  if (!sheet) {
    sheet = spreadsheet.insertSheet(PART_REQ_PUSH_SHEET_NAME);
  }
  const width = Math.max(sheet.getLastColumn(), PART_REQ_PUSH_HEADERS.length);
  const firstRow = sheet.getLastRow() >= 1 ? sheet.getRange(1, 1, 1, width).getValues()[0] : [];
  if (!firstRow.some(v => String(v || '').trim())) {
    sheet.getRange(1, 1, 1, PART_REQ_PUSH_HEADERS.length).setValues([PART_REQ_PUSH_HEADERS]);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function partReqApiPushSubscribe_(session, subRecord) {
  const subscription = subRecord && subRecord.subscription ? subRecord.subscription : subRecord;
  const endpoint = String(subscription && subscription.endpoint || '').trim();
  if (!endpoint || !subscription.keys || !subscription.keys.p256dh || !subscription.keys.auth) {
    throw new Error('INVALID_PUSH_SUBSCRIPTION');
  }
  const role = String(subRecord.role || session.role || '').trim().toLowerCase() || 'requester';
  const username = String(subRecord.username || session.username || '').trim();
  const staffName = String(subRecord.staffName || '').trim();
  const nowStr = formatPartReqDateTime_(new Date().toISOString(), '', true);
  const subJson = JSON.stringify(subscription);

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const sheet = partReqApiGetPushSheet_();
    const lastRow = sheet.getLastRow();
    let targetRow = lastRow + 1;
    if (lastRow >= 2) {
      const endpoints = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
      for (let i = 0; i < endpoints.length; i++) {
        if (String(endpoints[i][0] || '').trim() === endpoint) {
          targetRow = i + 2;
          break;
        }
      }
    }
    sheet.getRange(targetRow, 1, 1, 6).setValues([[endpoint, role, username, staffName, subJson, nowStr]]);
    SpreadsheetApp.flush();
    return { ok: true, endpoint, role };
  } finally {
    lock.releaseLock();
  }
}

function partReqApiPushUnsubscribe_(endpointRaw) {
  const endpoint = String(endpointRaw || '').trim();
  if (!endpoint) return { ok: true, removed: 0 };
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const sheet = partReqApiGetPushSheet_();
    const lastRow = sheet.getLastRow();
    let removed = 0;
    if (lastRow >= 2) {
      const endpoints = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
      for (let i = endpoints.length - 1; i >= 0; i--) {
        if (String(endpoints[i][0] || '').trim() === endpoint) {
          sheet.deleteRow(i + 2);
          removed++;
        }
      }
    }
    return { ok: true, removed };
  } finally {
    lock.releaseLock();
  }
}

function partReqApiPushList_() {
  const sheet = partReqApiGetPushSheet_();
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  const rows = sheet.getRange(2, 1, lastRow - 1, 6).getValues();
  const out = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const endpoint = String(row[0] || '').trim();
    const subJson = String(row[4] || '').trim();
    if (!endpoint || !subJson) continue;
    try {
      const subscription = JSON.parse(subJson);
      out.push({
        endpoint,
        role: String(row[1] || 'requester').trim().toLowerCase(),
        username: String(row[2] || '').trim(),
        staffName: String(row[3] || '').trim(),
        subscription,
        updatedAt: String(row[5] || '').trim()
      });
    } catch (_) {}
  }
  return out;
}

function partReqApiSendNtfyAlert_(row) {
  try {
    if (!row || !row.reqId) return;
    const isIssued = row.status === 'issued';
    const topic = isIssued ? PART_REQ_NTFY_REQ_TOPIC : PART_REQ_NTFY_WH_TOPIC;
    const desc = [row.materialName, row.specification].filter(Boolean).join(' | ') || '-';
    const title = isIssued
      ? `✅ คลังจ่าย Part แล้ว (${row.materialCode || '-'})`
      : `🔔 มีใบเบิก Part ใหม่ (${row.materialCode || '-'})`;
    const lines = isIssued
      ? [
          `รายการ: ${desc}`,
          `จำนวน: ${row.requestQty || 0} ${row.unit || 'PCS'} | MO: ${row.moNumber || '-'}`,
          `Location: ${row.locationsSummary || '-'} | ผู้จ่าย: ${row.issuerName || '-'}`,
          row.leadTimeSummary ? `⏱️ ใช้เวลา: ${row.leadTimeSummary}` : ''
        ]
      : [
          `รายการ: ${desc}`,
          `จำนวน: ${row.requestQty || 0} ${row.unit || 'PCS'} | MO: ${row.moNumber || '-'}`,
          `ผู้เบิก: ${row.requesterName || '-'} (กะ ${row.shift || 'A'})`,
          `สาเหตุ: ${row.reason || '-'}`
        ];
    UrlFetchApp.fetch('https://ntfy.sh/', {
      method: 'post',
      contentType: 'application/json',
      muteHttpExceptions: true,
      payload: JSON.stringify({
        topic,
        title,
        message: lines.filter(Boolean).join('\n'),
        priority: isIssued ? 4 : 5,
        click: `${PART_REQ_PLANNER_URL}${isIssued ? '#part-requisition' : '#part-issue'}`
      })
    });
  } catch (_) {}
}

function partReqApiMessage_(result) {
  const payload = JSON.stringify(result).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  const targetOrigin = JSON.stringify(PART_REQ_API_ALLOWED_ORIGIN);
  const html = `<!doctype html><html><head><meta charset="utf-8"></head><body><script>try{if(window.top&&window.top!==window)window.top.postMessage(${payload},${targetOrigin});}catch(_){}try{if(window.parent&&window.parent.parent&&window.parent.parent!==window.top)window.parent.parent.postMessage(${payload},${targetOrigin});}catch(_){}try{window.parent.postMessage(${payload},${targetOrigin});}catch(_){}</script></body></html>`;
  return HtmlService.createHtmlOutput(html).setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

const H9_REPLENISH_SHEET_NAME = 'H9Replenish';

// อ่านแถวชีต H9Replenish (คีย์คือ repId: partReqApiReadRows_ ใช้ไม่ได้เพราะกรองด้วย reqId)
// _idx = ลำดับแถวข้อมูล (แถวชีตจริง = _idx + 2)
function h9ReplenishReadRows_(sheet) {
  const values = sheet.getDataRange().getValues();
  if (values.length < 2) return [];
  const headers = values[0].map(v => String(v || '').trim());
  const out = [];
  for (let i = 1; i < values.length; i++) {
    const item = {};
    headers.forEach((h, c) => { if (h) item[h] = values[i][c]; });
    item._idx = i - 1;
    if (String(item.repId || '').trim()) out.push(item);
  }
  return out;
}

// หาโฟลเดอร์หลัก H9_Replenish_Photos (ไม่สร้างใหม่): ข้าง Google Sheet ก่อน แล้วค่อยค้นทั้ง Drive
function h9ReplenishPhotoRootFolders_(diag) {
  const name = 'H9_Replenish_Photos';
  const roots = [];
  const note = err => { if (diag && !diag.driveError) diag.driveError = String(err && err.message || err).slice(0, 300); };
  const seen = {};
  const add = f => { const id = f.getId(); if (!seen[id]) { seen[id] = true; roots.push(f); } };
  try {
    const parents = DriveApp.getFileById(PART_REQ_API_SPREADSHEET_ID).getParents();
    while (parents.hasNext()) {
      const it = parents.next().getFoldersByName(name);
      while (it.hasNext()) add(it.next());
    }
  } catch (e) { note(e); }
  try { const it = DriveApp.getRootFolder().getFoldersByName(name); while (it.hasNext()) add(it.next()); } catch (e) { note(e); }
  try { const it = DriveApp.getFoldersByName(name); while (it.hasNext() && roots.length < 5) add(it.next()); } catch (e) { note(e); }
  return roots;
}

// หารูปถ่ายยืนยันการเติมสต็อค H9 สำหรับหลายรายการในครั้งเดียว
// 1) ลิงก์ที่บันทึกไว้ในชีต H9Replenish (photoUrl)
// 2) ไล่ดูไฟล์ใน Drive: H9_Replenish_Photos/<YYYY-MM-DD>/กะ A|B/<รหัสPart>_<repId>.jpg
//    (ดูโฟลเดอร์วันที่ตามเลข repId และ ±1 วัน)
// repIdsCsv: "H9R-20261216-54480,H9R-..." -> { photos: { repId: thumbnailUrl }, diag }
const H9_REPLENISH_MAX_PHOTOS = 5;
function h9ReplenishPhotoLookup_(repIdsCsv) {
  const ids = Array.from(new Set(String(repIdsCsv || '').split(',').map(s => s.trim())
    .filter(s => /^H9R-\d{8}-\d+$/.test(s)))).slice(0, 300);
  const photos = {};
  const diag = { requested: ids.length, cacheHits: 0, sheetHits: 0, driveHits: 0, roots: 0, datesScanned: 0, filesSeen: 0 };
  if (!ids.length) return { photos, diag };
  const cache = CacheService.getScriptCache();
  let missing = [];
  const cached = cache.getAll(ids.map(id => 'h9photo_' + id));
  ids.forEach(id => {
    const hit = cached['h9photo_' + id];
    if (hit && /^https:\/\//.test(hit)) { photos[id] = hit; diag.cacheHits++; } else missing.push(id);
  });
  const remember = {};

  // 1) ลิงก์ในชีต
  if (missing.length) {
    try {
      const sheet = SpreadsheetApp.openById(PART_REQ_API_SPREADSHEET_ID).getSheetByName(H9_REPLENISH_SHEET_NAME);
      if (sheet) {
        const want = {};
        missing.forEach(id => { want[id] = true; });
        h9ReplenishReadRows_(sheet).forEach(r => {
          const id = String(r.repId || '').trim();
          const url = String(r.photoUrl || '').trim();
          if (want[id] && /^https:\/\//i.test(url)) { photos[id] = url; remember['h9photo_' + id] = url; diag.sheetHits++; }
        });
        missing = missing.filter(id => !photos[id]);
      }
    } catch (_) {}
  }

  // 2) ไล่ดูโฟลเดอร์ใน Drive ตามวันที่
  if (missing.length) {
    const want = {};
    const dates = {};
    missing.forEach(id => {
      want[id] = true;
      const m = /^H9R-(\d{4})(\d{2})(\d{2})-/.exec(id);
      const base = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
      [-1, 0, 1].forEach(d => { dates[new Date(base + d * 86400000).toISOString().slice(0, 10)] = true; });
    });
    const best = {}; // repId -> { รูปที่ n: ไฟล์ล่าสุด }
    const roots = h9ReplenishPhotoRootFolders_(diag);
    diag.roots = roots.length;
    const nameRe = /_(H9R-\d{8}-\d+)(?:_(\d+))?\.(jpe?g|png|webp)$/i;
    const scan = folder => {
      const files = folder.getFiles();
      while (files.hasNext()) {
        const f = files.next();
        diag.filesSeen++;
        const m = nameRe.exec(f.getName());
        if (!m || !want[m[1]]) continue;
        if (f.isTrashed && f.isTrashed()) continue;
        const n = Number(m[2] || 1);
        const slot = best[m[1]] || (best[m[1]] = {});
        const prev = slot[n];
        if (!prev || f.getLastUpdated() > prev.getLastUpdated()) slot[n] = f;
      }
    };
    roots.forEach(root => {
      Object.keys(dates).forEach(dateName => {
        const dIt = root.getFoldersByName(dateName);
        while (dIt.hasNext()) {
          const dateFolder = dIt.next();
          diag.datesScanned++;
          scan(dateFolder);
          const sIt = dateFolder.getFolders();
          while (sIt.hasNext()) scan(sIt.next());
        }
      });
    });
    Object.keys(best).forEach(id => {
      const url = Object.keys(best[id]).map(Number).sort((x, y) => x - y)
        .map(n => `https://drive.google.com/thumbnail?id=${best[id][n].getId()}&sz=w1200`).join(' | ');
      photos[id] = url;
      remember['h9photo_' + id] = url;
      diag.driveHits++;
    });
  }
  try { if (Object.keys(remember).length) cache.putAll(remember, 21600); } catch (_) {}
  return { photos, diag };
}
const H9_REPLENISH_HEADERS = [
  'repId', 'requestDate', 'materialCode', 'materialName', 'specification', 'requestQty', 'unit',
  'staffName', 'staffUsername', 'shift', 'note', 'requestedAt', 'status',
  'locationsSummary', 'locationsJson', 'updatedAt',
  'kingdeeTransferDoc', 'kingdeeTransferItem', 'kingdeeTransferFromBin', 'kingdeeTransferToWh',
  'kingdeeTransferQty', 'kingdeeTransferredAt', 'kingdeeTransferStatus', 'deleted', 'h9Location',
  'cancelledBy', 'cancelledAt', 'cancelReason', 'hasPhoto', 'photoTakenAt', 'photoUrl'
];

function h9ReplenishGetSheet_() {
  const ss = SpreadsheetApp.openById(PART_REQ_API_SPREADSHEET_ID);
  let sheet = ss.getSheetByName(H9_REPLENISH_SHEET_NAME);
  if (!sheet) sheet = ss.insertSheet(H9_REPLENISH_SHEET_NAME);
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, H9_REPLENISH_HEADERS.length).setValues([H9_REPLENISH_HEADERS]);
    sheet.setFrozenRows(1);
  } else {
    // ชีตเดิมที่สร้างก่อนมีคอลัมน์ใหม่ (เช่น photoUrl): เติมหัวคอลัมน์ที่ขาดต่อท้าย
    const lastCol = Math.max(sheet.getLastColumn(), 1);
    const current = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(h => String(h || '').trim());
    const missing = H9_REPLENISH_HEADERS.filter(h => current.indexOf(h) < 0);
    if (missing.length) sheet.getRange(1, lastCol + 1, 1, missing.length).setValues([missing]);
  }
  return sheet;
}

function h9ReplenishParseLocations_(val) {
  if (Array.isArray(val)) return val;
  try {
    const parsed = JSON.parse(String(val || '[]'));
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

function h9ReplenishList_() {
  const sheet = h9ReplenishGetSheet_();
  const rows = h9ReplenishReadRows_(sheet);
  return rows.map(row => ({
    sheetRow: row._idx + 2,
    repId: String(row.repId || '').trim(),
    requestDate: formatPartReqDateTime_(row.requestDate, row.requestedAt),
    materialCode: String(row.materialCode || '').trim(),
    materialName: String(row.materialName || '').trim(),
    specification: String(row.specification || '').trim(),
    requestQty: Number(row.requestQty) || 0,
    unit: String(row.unit || 'PCS').trim(),
    staffName: String(row.staffName || '').trim(),
    staffUsername: String(row.staffUsername || '').trim(),
    shift: String(row.shift || 'A').trim(),
    note: String(row.note || '').trim(),
    requestedAt: formatPartReqDateTime_(row.requestedAt || row.requestDate, row.requestDate),
    status: String(row.status || 'pending').trim() || 'pending',
    locationsSummary: String(row.locationsSummary || '').trim(),
    locations: h9ReplenishParseLocations_(row.locationsJson),
    updatedAt: formatPartReqDateTime_(row.updatedAt || row.requestedAt, row.requestedAt),
    kingdeeTransferDoc: String(row.kingdeeTransferDoc || '').trim(),
    kingdeeTransferItem: String(row.kingdeeTransferItem || '').trim(),
    kingdeeTransferFromBin: String(row.kingdeeTransferFromBin || '').trim(),
    kingdeeTransferToWh: String(row.kingdeeTransferToWh || 'CK032').trim() || 'CK032',
    kingdeeTransferQty: String(row.kingdeeTransferQty || '').trim(),
    kingdeeTransferredAt: String(row.kingdeeTransferredAt || '').trim(),
    kingdeeTransferStatus: String(row.kingdeeTransferStatus || '').trim(),
    deleted: row.deleted === true || String(row.deleted || '').toUpperCase() === 'TRUE',
    h9Location: String(row.h9Location || '').trim(),
    cancelledBy: String(row.cancelledBy || '').trim(),
    cancelledAt: String(row.cancelledAt || '').trim(),
    cancelReason: String(row.cancelReason || '').trim(),
    hasPhoto: ['yes', 'true', '1'].includes(String(row.hasPhoto || '').trim().toLowerCase()) || Boolean(String(row.photoUrl || '').trim()),
    photoTakenAt: String(row.photoTakenAt || '').trim(),
    photoUrl: String(row.photoUrl || '').trim()
  })).filter(r => r.repId && !r.deleted);
}

function h9ReplenishSave_(session, record) {
  if (!session || (session.role !== 'warehouse' && session.role !== 'admin')) {
    throw new Error('ROLE_NOT_ALLOWED');
  }
  const repId = String(record.repId || '').trim() || ('H9R-' + Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyyMMdd') + '-' + String(Math.floor(10000 + Math.random() * 90000)));
  const sheet = h9ReplenishGetSheet_();
  const rows = h9ReplenishReadRows_(sheet);
  const existingRow = rows.find(r => String(r.repId || '').trim() === repId);
  const existingIdx = existingRow ? existingRow._idx : -1;
  const existing = existingRow || {};
  const nowStr = formatPartReqDateTime_(new Date(), '');
  // รูปถ่ายยืนยัน: เก็บไฟล์ลง Drive (H9_Replenish_Photos/วันที่/กะ) แล้วเก็บแค่ลิงก์ในชีต
  // ถ่ายได้หลายรูป (สูงสุด 5): รูปแรกชื่อ <Part>_<repId>.jpg รูปถัดไป <Part>_<repId>_2.jpg ...
  // ในชีตเก็บลิงก์ทุกรูปคั่นด้วย " | "
  const photoDataUrls = (Array.isArray(record.photoDataUrls) ? record.photoDataUrls : [])
    .concat(record.photoDataUrl ? [record.photoDataUrl] : [])
    .map(v => String(v || ''))
    .filter((v, i, arr) => /^data:image\//i.test(v) && arr.indexOf(v) === i)
    .slice(0, H9_REPLENISH_MAX_PHOTOS);
  if (record.photoDataUrl && photoDataUrls[0] !== String(record.photoDataUrl)) {
    photoDataUrls.splice(photoDataUrls.indexOf(String(record.photoDataUrl)), 1);
    photoDataUrls.unshift(String(record.photoDataUrl));
  }
  const photoUrls = [];
  let photoErr = '';
  photoDataUrls.forEach((dataUrl, i) => {
    const url = savePartPhotoToDrive_({
      issuePhotoDataUrl: dataUrl,
      reqId: i === 0 ? repId : `${repId}_${i + 1}`,
      materialCode: record.materialCode || existing.materialCode,
      shift: record.shift || existing.shift,
      requestDate: record.requestDate || existing.requestDate,
      photoTakenAt: record.photoTakenAt
    }, 'H9_Replenish_Photos');
    if (url) photoUrls.push(url); else if (!photoErr) photoErr = PART_PHOTO_LAST_ERROR_ || 'unknown';
  });
  PART_PHOTO_LAST_ERROR_ = photoErr;
  const photoUrl = photoUrls.join(' | ');
  if (photoUrl) { try { CacheService.getScriptCache().put('h9photo_' + repId, photoUrl, 21600); } catch (_) {} }
  if (record.photoOnly) {
    // ส่งรูปซ้ำภายหลัง: อัปเดตเฉพาะคอลัมน์รูปของแถวที่มีอยู่แล้ว
    if (!photoUrl || photoUrls.length < photoDataUrls.length) throw new Error('PHOTO_SAVE_FAILED: ' + (PART_PHOTO_LAST_ERROR_ || 'unknown'));
    // ยังไม่มีแถวในชีต: ไฟล์อยู่ใน Drive แล้ว ทุกเครื่องหาเจอผ่าน h9_replenish_photos
    if (existingIdx < 0) return { ok: true, item: { repId, photoUrl, hasPhoto: true } };
    const hdrs = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(h => String(h || '').trim());
    const setCell = (name, val) => { const c = hdrs.indexOf(name); if (c >= 0) sheet.getRange(existingIdx + 2, c + 1).setValue(val); };
    setCell('photoUrl', photoUrl);
    setCell('hasPhoto', 'Yes');
    if (record.photoTakenAt && !existing.photoTakenAt) setCell('photoTakenAt', String(record.photoTakenAt));
    return { ok: true, item: { repId, photoUrl, hasPhoto: true } };
  }
  const locs = h9ReplenishParseLocations_(record.locations || record.locationsJson);
  const locsSummary = String(record.locationsSummary || '').trim() || locs.map((l, i) => `#${i + 1}: ${l.location} (${l.qty})${l.lot ? ` [Lot: ${l.lot}]` : ''}`).join(' | ');
  const rowObj = {
    repId,
    requestDate: formatPartReqDateTime_(record.requestDate || existing.requestDate || nowStr, nowStr),
    materialCode: String(record.materialCode !== undefined ? record.materialCode : (existing.materialCode || '')).trim(),
    materialName: String(record.materialName !== undefined ? record.materialName : (existing.materialName || '')).trim(),
    specification: String(record.specification !== undefined ? record.specification : (existing.specification || '')).trim(),
    requestQty: Number(record.requestQty !== undefined ? record.requestQty : (existing.requestQty || 0)) || 0,
    unit: String(record.unit !== undefined ? record.unit : (existing.unit || 'PCS')).trim() || 'PCS',
    staffName: String(record.staffName !== undefined ? record.staffName : (existing.staffName || session.name || session.username || '')).trim(),
    staffUsername: String(record.staffUsername !== undefined ? record.staffUsername : (existing.staffUsername || session.username || '')).trim(),
    shift: String(record.shift !== undefined ? record.shift : (existing.shift || 'A')).trim() || 'A',
    note: String(record.note !== undefined ? record.note : (existing.note || '')).trim(),
    requestedAt: formatPartReqDateTime_(record.requestedAt || existing.requestedAt || nowStr, nowStr),
    status: String(record.status !== undefined ? record.status : (existing.status || 'pending')).trim() || 'pending',
    locationsSummary: locsSummary,
    locationsJson: JSON.stringify(locs),
    updatedAt: nowStr,
    kingdeeTransferDoc: String(record.kingdeeTransferDoc !== undefined ? record.kingdeeTransferDoc : (existing.kingdeeTransferDoc || '')).trim(),
    kingdeeTransferItem: String(record.kingdeeTransferItem !== undefined ? record.kingdeeTransferItem : (existing.kingdeeTransferItem || '')).trim(),
    kingdeeTransferFromBin: String(record.kingdeeTransferFromBin !== undefined ? record.kingdeeTransferFromBin : (existing.kingdeeTransferFromBin || '')).trim(),
    kingdeeTransferToWh: String(record.kingdeeTransferToWh !== undefined ? record.kingdeeTransferToWh : (existing.kingdeeTransferToWh || 'CK032')).trim() || 'CK032',
    kingdeeTransferQty: String(record.kingdeeTransferQty !== undefined ? record.kingdeeTransferQty : (existing.kingdeeTransferQty || '')).trim(),
    kingdeeTransferredAt: String(record.kingdeeTransferredAt !== undefined ? record.kingdeeTransferredAt : (existing.kingdeeTransferredAt || '')).trim(),
    kingdeeTransferStatus: String(record.kingdeeTransferStatus !== undefined ? record.kingdeeTransferStatus : (existing.kingdeeTransferStatus || '')).trim(),
    deleted: record.deleted === true ? 'TRUE' : (existing.deleted === true ? 'TRUE' : 'FALSE'),
    h9Location: String(record.h9Location !== undefined ? record.h9Location : (existing.h9Location || '')).trim(),
    cancelledBy: String(record.cancelledBy !== undefined ? record.cancelledBy : (existing.cancelledBy || '')).trim(),
    cancelledAt: String(record.cancelledAt !== undefined ? record.cancelledAt : (existing.cancelledAt || '')).trim(),
    cancelReason: String(record.cancelReason !== undefined ? record.cancelReason : (existing.cancelReason || '')).trim(),
    photoUrl: String(photoUrl || record.photoUrl || existing.photoUrl || '').trim(),
    photoTakenAt: String(record.photoTakenAt || existing.photoTakenAt || '').trim(),
    hasPhoto: (photoUrl || record.photoUrl || existing.photoUrl || record.hasPhoto === true || String(existing.hasPhoto || '').toLowerCase() === 'yes') ? 'Yes' : 'No'
  };
  // ล็อกเฉพาะช่วงหาแถว + เขียน (อัปโหลดรูปอยู่นอกล็อก) และหาแถวใหม่ในล็อก
  // กันกรณีสองเครื่อง/สองช่องทางบันทึก repId เดียวกันพร้อมกันแล้วได้แถวซ้ำ
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  let targetRow;
  try {
    const width = Math.max(sheet.getLastColumn(), H9_REPLENISH_HEADERS.length);
    const headers = sheet.getRange(1, 1, 1, width).getValues()[0].map(h => String(h || '').trim());
    const values = headers.map(h => (h in rowObj ? rowObj[h] : ''));
    const fresh = h9ReplenishReadRows_(sheet).find(r => String(r.repId || '').trim() === repId);
    targetRow = fresh ? fresh._idx + 2 : sheet.getLastRow() + 1;
    sheet.getRange(targetRow, 1, 1, headers.length).setValues([values]);
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
  const photoError = photoDataUrls.length && photoUrls.length < photoDataUrls.length ? ('PHOTO_SAVE_FAILED: ' + (PART_PHOTO_LAST_ERROR_ || 'unknown')) : '';
  return { ok: true, photoError, item: { ...rowObj, sheetRow: targetRow, locations: locs, deleted: rowObj.deleted === 'TRUE' } };
}

// คิวคำขอ "ดึงจาก Kingdee" จากมือถือ/เครื่องที่ไม่มี Helper
// มือถือสร้างคำขอ -> หน้าเว็บบนเครื่อง Helper (127.0.0.1) รับคำขอแล้วสั่ง Helper ดึงสดจาก Kingdee
// -> Helper อัปโหลด OnHandSeed.js ขึ้น GitHub -> มือถือโหลดชุดใหม่
const KINGDEE_SYNC_PROP_ = 'KINGDEE_SYNC_REQUEST_V2';
function kingdeeSyncGet_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(KINGDEE_SYNC_PROP_) || 'null'); } catch (_) { return null; }
}
function kingdeeSyncPut_(req) {
  PropertiesService.getScriptProperties().setProperty(KINGDEE_SYNC_PROP_, JSON.stringify(req));
  return req;
}
function kingdeeSyncRequest_(requestedBy) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const now = Date.now();
    const cur = kingdeeSyncGet_();
    const age = cur ? now - Number(cur.requestedAtMs || 0) : Infinity;
    // คำขอที่ยังรอ/กำลังดึงอยู่: ใช้คำขอเดิม ไม่สั่ง Kingdee ซ้ำ
    if (cur && ((cur.status === 'pending' && age < 5 * 60 * 1000) || (cur.status === 'processing' && age < 10 * 60 * 1000))) {
      return { ok: true, request: cur, isExisting: true };
    }
    const req = {
      id: 'KS-' + now + '-' + Math.floor(Math.random() * 1000),
      status: 'pending',
      requestedBy: String(requestedBy || '').slice(0, 80),
      requestedAt: new Date(now).toISOString(),
      requestedAtMs: now,
      message: 'รอเครื่อง Helper รับคำขอ',
      updatedAt: new Date(now).toISOString()
    };
    return { ok: true, request: kingdeeSyncPut_(req), isExisting: false };
  } finally {
    lock.releaseLock();
  }
}
function kingdeeSyncUpdate_(params) {
  const id = String(params.id || '');
  const status = String(params.status || '');
  if (!id || !['processing', 'completed', 'failed'].includes(status)) throw new Error('INVALID_SYNC_UPDATE');
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const cur = kingdeeSyncGet_();
    if (!cur || cur.id !== id) return { ok: false, error: 'SYNC_REQUEST_NOT_FOUND', request: cur };
    // รับงาน: ให้เครื่องเดียวเท่านั้นที่เปลี่ยน pending -> processing
    if (status === 'processing' && cur.status !== 'pending') return { ok: false, error: 'ALREADY_CLAIMED', request: cur };
    const next = Object.assign({}, cur, {
      status,
      message: String(params.message || '').slice(0, 300),
      updatedAt: new Date().toISOString()
    });
    if (params.handler) next.handler = String(params.handler).slice(0, 80);
    if (params.rowCount) next.rowCount = Number(params.rowCount) || 0;
    if (params.snapshotAt) next.snapshotAt = String(params.snapshotAt).slice(0, 40);
    return { ok: true, request: kingdeeSyncPut_(next) };
  } finally {
    lock.releaseLock();
  }
}

function h9PartLocationsList_() {
  const ss = SpreadsheetApp.openById(PART_REQ_API_SPREADSHEET_ID);
  const sheet = ss.getSheetByName('H9PartLocations');
  if (!sheet || sheet.getLastRow() <= 1) return [];
  const rows = partReqApiReadRows_(sheet);
  return rows.map(r => ({
    loc: String(r.loc || '').trim(),
    lv: r.lv || '',
    col: r.col || '',
    line: r.line || '',
    code: String(r.code || '').trim(),
    spec: String(r.spec || '').trim(),
    name: String(r.name || '').trim(),
    grp: String(r.grp || '').trim()
  })).filter(r => r.loc && r.code);
}
