/**
 * استمارة مسح حالات الجنوح في الشواطئ العُمانية — خادم المزامنة
 * Google Apps Script — يستقبل السجلات من الاستمارة ويكتبها في Google Sheets
 * ويحفظ الصور في مجلد Google Drive باسم رمز الجنوح.
 *
 * التنصيب: راجع «دليل ربط Google.md»
 * ---------------------------------------------------------------
 * غيّر السطر التالي فقط، واجعله مطابقاً للرمز الذي تدخله في الاستمارة:
 */
var SECRET = "غيّرني";

var SHEET_NAME  = "السجلات";
var FOLDER_NAME = "صور حالات الجنوح";

/* ============================ نقاط الدخول ============================ */

function doPost(e) {
  var out = { ok: false };
  try {
    var body = JSON.parse(e.postData.contents);
    if (String(body.token || "") !== String(SECRET)) {
      return json({ ok: false, error: "الرمز السري غير صحيح" });
    }
    switch (body.action) {
      case "ping":   out = handlePing();       break;
      case "upsert": out = handleUpsert(body); break;
      case "photo":  out = handlePhoto(body);  break;
      default:       out = { ok: false, error: "إجراء غير معروف: " + body.action };
    }
  } catch (err) {
    out = { ok: false, error: String(err && err.message ? err.message : err) };
  }
  return json(out);
}

function doGet(e) {
  var p = (e && e.parameter) || {};
  if (String(p.token || "") !== String(SECRET)) return json({ ok: false, error: "الرمز السري غير صحيح" });
  if (p.action === "ids") {
    var sh = getSheet();
    var idCol = findColumn(sh, "المعرّف الفريد — Record ID");
    if (idCol < 1) return json({ ok: true, ids: [] });
    var last = sh.getLastRow();
    if (last < 2) return json({ ok: true, ids: [] });
    var vals = sh.getRange(2, idCol, last - 1, 1).getValues();
    return json({ ok: true, ids: vals.map(function (r) { return String(r[0]); }).filter(String) });
  }
  return json(handlePing());
}

/* ============================ المعالجات ============================ */

function handlePing() {
  var sh = getSheet();
  var fo = getRootFolder();
  return {
    ok: true,
    sheet: sh.getParent().getName() + " › " + sh.getName(),
    sheetUrl: sh.getParent().getUrl(),
    folder: fo.getUrl(),
    rows: Math.max(0, sh.getLastRow() - 1)
  };
}

function handleUpsert(body) {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var sh = getSheet();
    ensureHeaders(sh, body.headers || []);

    var cur = sh.getRange(1, 1, 1, Math.max(1, sh.getLastColumn())).getValues()[0];
    var idCol = cur.indexOf("المعرّف الفريد — Record ID") + 1;
    if (idCol < 1) throw new Error("عمود المعرّف الفريد غير موجود في الجدول");

    var row = [];
    for (var i = 0; i < cur.length; i++) {
      var h = cur[i];
      row.push(body.row.hasOwnProperty(h) ? body.row[h] : "");
    }
    var folder = getCaseFolder(body.code || body.id);
    setByHeader(cur, row, "وقت الاستلام على الخادم", new Date());
    setByHeader(cur, row, "مجلد الصور", folder.getUrl());

    var target = 0, last = sh.getLastRow();
    if (last >= 2) {
      var ids = sh.getRange(2, idCol, last - 1, 1).getValues();
      for (var r = 0; r < ids.length; r++) {
        if (String(ids[r][0]) === String(body.id)) { target = r + 2; break; }
      }
    }
    if (target) sh.getRange(target, 1, 1, row.length).setValues([row]);
    else { sh.appendRow(row); target = sh.getLastRow(); }

    return { ok: true, row: target, folder: folder.getUrl() };
  } finally {
    lock.releaseLock();
  }
}

function handlePhoto(body) {
  var folder = getCaseFolder(body.code || body.id);
  var name = body.name || ((body.code || body.id) + "_" + body.index + ".jpg");
  var it = folder.getFilesByName(name);
  while (it.hasNext()) it.next().setTrashed(true);   // منع التكرار عند إعادة الرفع
  var blob = Utilities.newBlob(Utilities.base64Decode(body.b64), "image/jpeg", name);
  var f = folder.createFile(blob);
  return { ok: true, url: f.getUrl(), folder: folder.getUrl() };
}

/* ============================ أدوات ============================ */

function json(o) {
  return ContentService.createTextOutput(JSON.stringify(o))
    .setMimeType(ContentService.MimeType.JSON);
}

function getSheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error("النص البرمجي غير مرتبط بجدول بيانات. أنشئه من داخل Google Sheets عبر «الإضافات ← Apps Script»");
  var sh = ss.getSheetByName(SHEET_NAME);
  if (!sh) { sh = ss.insertSheet(SHEET_NAME); sh.setRightToLeft(true); }
  return sh;
}

function ensureHeaders(sh, headers) {
  var want = headers.concat(["مجلد الصور", "وقت الاستلام على الخادم"]);
  var lastCol = sh.getLastColumn();
  var cur = lastCol ? sh.getRange(1, 1, 1, lastCol).getValues()[0] : [];
  if (!cur.length || !String(cur[0] || "").length) {
    sh.getRange(1, 1, 1, want.length).setValues([want]);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, want.length)
      .setFontWeight("bold").setBackground("#0b5c4e").setFontColor("#ffffff").setWrap(true);
    sh.setRightToLeft(true);
    return;
  }
  var add = want.filter(function (h) { return cur.indexOf(h) < 0; });
  if (add.length) {
    sh.getRange(1, cur.length + 1, 1, add.length).setValues([add]);
    sh.getRange(1, cur.length + 1, 1, add.length)
      .setFontWeight("bold").setBackground("#0b5c4e").setFontColor("#ffffff").setWrap(true);
  }
}

function findColumn(sh, header) {
  var lastCol = sh.getLastColumn();
  if (!lastCol) return 0;
  return sh.getRange(1, 1, 1, lastCol).getValues()[0].indexOf(header) + 1;
}

function setByHeader(headerRow, rowArr, header, value) {
  var i = headerRow.indexOf(header);
  if (i >= 0) rowArr[i] = value;
}

function getRootFolder() {
  var it = DriveApp.getFoldersByName(FOLDER_NAME);
  return it.hasNext() ? it.next() : DriveApp.createFolder(FOLDER_NAME);
}

function getCaseFolder(code) {
  var root = getRootFolder();
  var safe = String(code || "بدون_رمز").replace(/[\\/:*?"<>|]/g, "_");
  var it = root.getFoldersByName(safe);
  return it.hasNext() ? it.next() : root.createFolder(safe);
}

/* ============================ تشغيل أول مرة ============================ */
/** شغّل هذه الدالة مرة واحدة من المحرر لمنح الصلاحيات وإنشاء الجدول والمجلد. */
function setupOnce() {
  var p = handlePing();
  Logger.log(p);
  return p;
}
