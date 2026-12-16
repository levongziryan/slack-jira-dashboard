// Приём отчёта и бэкапов от дашборда. Вставить в Расширения - Apps Script внутри таблицы.
// 1. Замените SECRET на свою длинную случайную строку (то же значение укажите в дашборде).
// 2. Развернуть - Новое развертывание - Веб-приложение: выполнять от своего имени, доступ у всех.
// При обновлении кода: Развернуть - Управление развертываниями - карандаш - Версия: Новая версия.
// Доступ к Диску для бэкапов: при выпуске версии Google его не запрашивает. Один раз выполните
// в редакторе функцию authorizeDrive (внизу) и разрешите полный доступ к Google Диску.
var SECRET = 'ЗАМЕНИТЕ_НА_СЛУЧАЙНУЮ_СТРОКУ';

function doPost(e) {
  try {
    var data = JSON.parse(e.postData.contents);
    if (!SECRET || SECRET.indexOf('ЗАМЕНИТЕ') === 0 || data.token !== SECRET) return out({ ok: false, error: 'forbidden' });
    if (data.action === 'backup') return saveBackup(data);
    var tab = String(data.tab || '').trim();
    var rows = data.rows;
    if (!/^[0-9.]{3,10}$/.test(tab) || !Array.isArray(rows) || rows.length === 0 || rows.length > 200) return out({ ok: false, error: 'bad request' });

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    if (ss.getSheetByName(tab)) return out({ ok: false, error: 'tab exists' });

    // Копия последней вкладки сохраняет оформление; данные ниже заголовка очищаются.
    var latest = ss.getSheets()[0];
    var sheet = latest.copyTo(ss).setName(tab);
    ss.setActiveSheet(sheet);
    ss.moveActiveSheet(1);
    var cols = Math.max(sheet.getLastColumn(), 7);
    if (sheet.getMaxRows() > 1) sheet.getRange(2, 1, sheet.getMaxRows() - 1, cols).clearContent();
    if (sheet.getMaxRows() < rows.length + 1) sheet.insertRowsAfter(sheet.getMaxRows(), rows.length + 1 - sheet.getMaxRows());

    var width = rows[0].length;
    var range = sheet.getRange(2, 1, rows.length, width);
    range.setNumberFormat('@'); // текст, чтобы даты не превращались в другой формат
    range.setValues(rows);
    return out({ ok: true, tab: tab, rows: rows.length, url: ss.getUrl() + '#gid=' + sheet.getSheetId() });
  } catch (err) {
    return out({ ok: false, error: String(err) });
  }
}

// Бэкап базы дашборда: файл в папку "Dashboard backups" на Диске, хранятся 30 последних.
var BACKUP_FOLDER = 'Dashboard backups';
var BACKUP_KEEP = 30;

function saveBackup(data) {
  var name = String(data.name || '');
  if (!/^[\w.-]{5,80}$/.test(name) || typeof data.data !== 'string' || data.data.length > 40000000) {
    return out({ ok: false, error: 'bad request' });
  }
  var folders = DriveApp.getFoldersByName(BACKUP_FOLDER);
  var folder = folders.hasNext() ? folders.next() : DriveApp.createFolder(BACKUP_FOLDER);
  var blob = Utilities.newBlob(Utilities.base64Decode(data.data), 'application/octet-stream', name);
  folder.createFile(blob);

  var files = [];
  var it = folder.getFiles();
  while (it.hasNext()) files.push(it.next());
  files.sort(function (a, b) { return b.getDateCreated() - a.getDateCreated(); });
  for (var i = BACKUP_KEEP; i < files.length; i++) files[i].setTrashed(true);
  return out({ ok: true, name: name, size: blob.getBytes().length, kept: Math.min(files.length, BACKUP_KEEP), folder: folder.getUrl() });
}

function out(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

// Запустить один раз в редакторе: Google спросит разрешение на запись на Диск (нужно для бэкапов).
// Тестовый файл сразу уходит в корзину.
function authorizeDrive() {
  DriveApp.createFile('auth-test.txt', 'ok').setTrashed(true);
}
