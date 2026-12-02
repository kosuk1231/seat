/**
 * 1~11번 테이블 좌석 편집기 — 구글 스프레드시트 저장 API (Apps Script)
 * 화면(index.html)은 GitHub → Vercel 에 배포하고, 이 파일은 시트 저장만 담당합니다.
 * ------------------------------------------------------------------
 * 시트 구성(자동 생성)
 *  - 좌석배정  : 좌석 1개 = 1행
 *               테이블번호 · 테이블명 · 좌석수 · 좌석번호 · 성함/배정명 · 구분 · 최종수정
 *  - 테이블요약 : 테이블별 배정 현황(저장할 때마다 새로 씀 → 직접 수정하지 마세요)
 *
 * 웹앱 요청
 *  - GET  (action 없음)                        → 연결 확인용 응답
 *  - GET  ?action=load                         → 전체 좌석 데이터(JSON)
 *  - POST {action:'saveTables', tables:{...}}  → 보낸 테이블만 덮어쓰기
 */

const CONFIG = {
  SHEET_ID: '',            // 비워 두면 이 스크립트가 연결된 스프레드시트 사용
  SEAT_SHEET: '좌석배정',
  SUMMARY_SHEET: '테이블요약',
  TABLE_COUNT: 11,
  MAX_SEATS: 16,
  DEFAULT_SEATS: 10,
  TIMEZONE: 'Asia/Seoul',
};

const SEAT_HEADERS = ['테이블번호', '테이블명', '좌석수', '좌석번호', '성함/배정명', '구분', '최종수정'];
const SUMMARY_HEADERS = ['테이블번호', '테이블명', '좌석수', '배정', '미배정', '상태', '배정 명단', '최종수정'];

/* ───────────────────────── 웹앱 진입점 ───────────────────────── */

function doGet(e) {
  const action = (e && e.parameter && e.parameter.action) || '';
  if (!action) return json_({ ok: true, message: '좌석 편집기 API 정상 작동 중' });
  return json_(api(action, {}));
}

function doPost(e) {
  let body;
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return json_({ ok: false, error: '요청 형식이 올바르지 않습니다.' });
  }
  return json_(api(body.action, body));
}

/** doGet/doPost 공통 처리 */
function api(action, payload) {
  try {
    if (action === 'load') return Object.assign({ ok: true }, loadAll_());
    if (action === 'saveTables') return Object.assign({ ok: true }, saveTables_(payload && payload.tables));
    throw new Error('알 수 없는 요청입니다: ' + action);
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
}

/** 최초 1회 실행: 시트 2개 생성 + 기본 좌석(11개 테이블 × 10석) 기록 + 권한 승인 */
function setup() {
  const ss = getSpreadsheet_();
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    writeModel_(ss, readModel_(ss));
  } finally {
    lock.releaseLock();
  }
  Logger.log('준비 완료: ' + ss.getUrl());
}

/* ───────────────────────── 읽기 / 저장 ───────────────────────── */

function loadAll_() {
  const ss = getSpreadsheet_();
  return { tables: readModel_(ss), spreadsheetUrl: ss.getUrl() };
}

function saveTables_(incoming) {
  if (!incoming || typeof incoming !== 'object') throw new Error('저장할 테이블 정보가 없습니다.');

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('다른 저장 작업이 진행 중입니다. 잠시 후 다시 시도해 주세요.');
  try {
    const ss = getSpreadsheet_();
    const model = readModel_(ss);           // 다른 사람이 저장한 테이블은 그대로 유지
    const now = Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy-MM-dd HH:mm:ss');
    const saved = [];

    Object.keys(incoming).forEach(function (key) {
      const no = parseInt(key, 10);
      if (!(no >= 1 && no <= CONFIG.TABLE_COUNT)) return;
      model[no] = normalizeTable_(incoming[key]);
      model[no].updatedAt = now;
      saved.push(no);
    });
    if (!saved.length) throw new Error('저장할 테이블 번호가 올바르지 않습니다.');

    writeModel_(ss, model);
    return { saved: saved, updatedAt: now };
  } finally {
    lock.releaseLock();
  }
}

/** 좌석배정 시트 → { 1:{tableName, seatCount, seats:[{label,name}], updatedAt}, ... } */
function readModel_(ss) {
  const sheet = getSheet_(ss, CONFIG.SEAT_SHEET, SEAT_HEADERS);
  const model = emptyModel_();
  const last = sheet.getLastRow();
  if (last < 2) return model;

  const rows = sheet.getRange(2, 1, last - 1, SEAT_HEADERS.length).getDisplayValues();
  const acc = {};
  rows.forEach(function (r) {
    const no = parseInt(r[0], 10);
    if (!(no >= 1 && no <= CONFIG.TABLE_COUNT)) return;
    const a = acc[no] || (acc[no] = { tableName: '', count: 0, maxSeat: 0, seats: [], updatedAt: '' });
    if (r[1]) a.tableName = r[1];
    const cnt = parseInt(r[2], 10);
    if (cnt > 0) a.count = cnt;
    const seatNo = parseInt(r[3], 10);
    if (seatNo >= 1 && seatNo <= CONFIG.MAX_SEATS) {
      a.seats[seatNo - 1] = { name: r[4], label: r[5] };
      a.maxSeat = Math.max(a.maxSeat, seatNo);
    }
    if (r[6]) a.updatedAt = r[6];
  });

  Object.keys(acc).forEach(function (no) {
    const a = acc[no];
    model[no] = normalizeTable_({
      tableName: a.tableName,
      seatCount: Math.max(a.count, a.maxSeat) || CONFIG.DEFAULT_SEATS,
      seats: a.seats,
      updatedAt: a.updatedAt,
    });
  });
  return model;
}

/** 모델 전체를 좌석배정·테이블요약 시트에 다시 씀 */
function writeModel_(ss, model) {
  const seatRows = [];
  const sumRows = [];

  for (let no = 1; no <= CONFIG.TABLE_COUNT; no++) {
    const t = model[no];
    const names = [];
    t.seats.forEach(function (s, k) {
      seatRows.push([no, safe_(t.tableName), t.seatCount, k + 1, safe_(s.name), safe_(s.label), t.updatedAt]);
      if (s.name) names.push((k + 1) + '. ' + s.name);
    });
    const filled = names.length;
    const state = filled === t.seatCount ? '배정 완료' : (filled ? '배정 중' : '미배정');
    sumRows.push([no, safe_(t.tableName), t.seatCount, filled, t.seatCount - filled, state, safe_(names.join(', ')), t.updatedAt]);
  }

  replaceRows_(getSheet_(ss, CONFIG.SEAT_SHEET, SEAT_HEADERS), SEAT_HEADERS.length, seatRows, [2, 5, 6, 7]);
  replaceRows_(getSheet_(ss, CONFIG.SUMMARY_SHEET, SUMMARY_HEADERS), SUMMARY_HEADERS.length, sumRows, [2, 7, 8]);
  SpreadsheetApp.flush();
}

/* ───────────────────────── 보조 함수 ───────────────────────── */

function getSpreadsheet_() {
  const ss = CONFIG.SHEET_ID
    ? SpreadsheetApp.openById(CONFIG.SHEET_ID)
    : SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('스프레드시트를 찾을 수 없습니다. CONFIG.SHEET_ID를 입력하거나, 시트의 [확장 프로그램 → Apps Script]에서 만든 스크립트를 사용하세요.');
  return ss;
}

function getSheet_(ss, name, headers) {
  const sheet = ss.getSheetByName(name) || ss.insertSheet(name);
  const head = sheet.getRange(1, 1, 1, headers.length);
  if (head.getDisplayValues()[0].join('|') !== headers.join('|')) {
    head.setValues([headers]).setFontWeight('bold').setBackground('#163b75').setFontColor('#ffffff');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function replaceRows_(sheet, width, rows, textCols) {
  const last = sheet.getLastRow();
  if (last > 1) sheet.getRange(2, 1, last - 1, width).clearContent();
  if (!rows.length) return;
  // 이름·시각이 날짜/숫자로 자동 변환되지 않도록 텍스트 서식 지정
  textCols.forEach(function (c) { sheet.getRange(2, c, rows.length, 1).setNumberFormat('@'); });
  sheet.getRange(2, 1, rows.length, width).setValues(rows);
}

function emptyModel_() {
  const model = {};
  for (let no = 1; no <= CONFIG.TABLE_COUNT; no++) model[no] = normalizeTable_({});
  return model;
}

function normalizeTable_(t) {
  t = t || {};
  const count = clampCount_(t.seatCount);
  const src = Array.isArray(t.seats) ? t.seats : [];
  const seats = [];
  for (let k = 0; k < count; k++) seats.push(cleanSeat_(src[k]));
  return {
    tableName: text_(t.tableName, 40),
    seatCount: count,
    seats: seats,
    updatedAt: text_(t.updatedAt, 30),
  };
}

function cleanSeat_(s) {
  if (typeof s === 'string') return { label: '', name: text_(s, 100) };
  s = s || {};
  return { label: text_(s.label, 50), name: text_(s.name, 100) };
}

function clampCount_(v) {
  const n = parseInt(v, 10);
  return n >= 1 ? Math.min(CONFIG.MAX_SEATS, n) : CONFIG.DEFAULT_SEATS;
}

function text_(v, max) {
  return v == null ? '' : String(v).trim().slice(0, max);
}

/** =, +, -, @ 로 시작하는 값이 수식으로 실행되지 않도록 막음 */
function safe_(v) {
  v = v == null ? '' : String(v);
  return /^[=+\-@]/.test(v) ? "'" + v : v;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
