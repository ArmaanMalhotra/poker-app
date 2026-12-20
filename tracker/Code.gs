/**
 * Poker hand tracker: receives hands from the Practice Table site (js/tracker.js) and appends them to this spreadsheet.
 * Set-up: see tracker/README.md. In short: Extensions > Apps Script, paste this file, run setup() once, then
 * Deploy > New deployment > Web app (Execute as: Me, Who has access: Anyone) and put the /exec URL in js/tracker.js.
 *
 * Tabs: Hands (one row per hand), Sessions (one row per finished day / tournament), Raw (full JSON per hand).
 * Columns are matched by header name; a key the site sends that has no column yet gets a new column at the end.
 */
var TABS = {
  Hands: ['Time (UTC)', 'Player', 'Name', 'Session', 'Game', 'Table', 'Players', 'Hand #', 'Level', 'Blinds', 'Position', 'Cards',
    'Stack (bb)', 'Board', 'Preflop', 'Flop', 'Turn', 'River', 'Pot (bb)', 'Result (bb)', 'Result ($)', 'Folded', 'Showdown', 'Winner',
    'Shown cards', 'Decisions graded', 'Mistakes', 'bb lost to mistakes', 'Worst mistake', 'Avg think (s)', 'Learn mode', 'Opponents', 'App version'],
  Sessions: ['Time (UTC)', 'Player', 'Name', 'Session', 'Date', 'Game', 'Table', 'Players', 'Hands', 'Result ($)', 'Result (bb)', 'Finish',
    'Place', 'Prize', 'VPIP %', 'PFR %', '3-bet %', 'Went to showdown %', 'Opponents', 'App version'],
  Raw: ['Received (UTC)', 'Player', 'Session', 'Hand #', 'JSON']
};
var MAX_BODY = 2000000, MAX_HANDS = 60, MAX_CELL = 49000;

/** Run once from the editor (select setup, press Run). Creates and formats the tabs and asks for permission. */
function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  Object.keys(TABS).forEach(function (name) {
    var sh = tab_(ss, name);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, sh.getLastColumn()).setFontWeight('bold').setBackground('#1f3b2d').setFontColor('#ffffff').setWrap(true);
  });
  var hands = ss.getSheetByName('Hands');
  [15, 16, 17, 18, 32].forEach(function (c) { hands.setColumnWidth(c, 320); });
  if (!hands.getFilter()) hands.getRange(1, 1, Math.max(2, hands.getMaxRows()), hands.getLastColumn()).createFilter();
  var def = ss.getSheetByName('Sheet1');
  if (def && def.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(def);
  ss.setActiveSheet(hands);
  Logger.log('Tracker ready. Now Deploy > New deployment > Web app.');
}

function doGet() {
  return json_({ ok: true, service: 'poker-tracker', hands: Math.max(0, tab_(SpreadsheetApp.getActiveSpreadsheet(), 'Hands').getLastRow() - 1) });
}

function doPost(e) {
  var body = e && e.postData && e.postData.contents;
  if (!body || body.length > MAX_BODY) return json_({ ok: false, error: 'empty or too large' });
  var d;
  try { d = JSON.parse(body); } catch (err) { return json_({ ok: false, error: 'bad json' }); }
  if (!d || d.format !== 'poker-tracker-v1') return json_({ ok: false, error: 'bad format' });
  var hands = (Array.isArray(d.hands) ? d.hands : []).slice(0, MAX_HANDS).filter(function (h) { return h && h.row && typeof h.row === 'object'; });
  var sessions = (Array.isArray(d.sessions) ? d.sessions : []).slice(0, 10).filter(function (s) { return s && typeof s === 'object'; });
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet(), now = Utilities.formatDate(new Date(), 'UTC', 'yyyy-MM-dd HH:mm:ss');
    append_(ss, 'Hands', hands.map(function (h) { return h.row; }));
    append_(ss, 'Sessions', sessions);
    append_(ss, 'Raw', hands.map(function (h) {
      return { 'Received (UTC)': now, 'Player': h.row['Player'], 'Session': h.row['Session'], 'Hand #': h.row['Hand #'], 'JSON': String(h.raw || '').slice(0, MAX_CELL) };
    }));
  } finally { lock.releaseLock(); }
  return json_({ ok: true, hands: hands.length, sessions: sessions.length });
}

function tab_(ss, name) {
  var sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  if (sh.getLastRow() === 0) sh.getRange(1, 1, 1, TABS[name].length).setValues([TABS[name]]);
  return sh;
}

function append_(ss, name, objs) {
  if (!objs.length) return;
  var sh = tab_(ss, name), head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String), grew = false;
  objs.forEach(function (o) {
    Object.keys(o).forEach(function (k) {
      if (head.indexOf(k) < 0 && head.length < 80 && String(k).length <= 60) { head.push(k); grew = true; }
    });
  });
  if (grew) sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold');
  var rows = objs.map(function (o) {
    return head.map(function (k) {
      var v = o[k];
      if (v === undefined || v === null) return '';
      if (typeof v === 'object') v = JSON.stringify(v);
      if (typeof v === 'string') { v = v.slice(0, MAX_CELL); if ((/^[=+\-@]/.test(v) && isNaN(Number(v))) || /^\d+\/\d+/.test(v)) v = "'" + v; } // text stays text: no formulas, and blinds like 10/20 don't become dates
      return v;
    });
  });
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, head.length).setValues(rows);
}

function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
