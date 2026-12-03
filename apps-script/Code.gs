/**
 * Tindak lanjut temuan racking. Tempel di Apps Script milik SATU Google Sheet baru ("Tindak Lanjut Racking").
 * 1) Jalankan fungsi setup() sekali -> tab PIN, TindakLanjut, Riwayat dibuat, PIN acak 6 digit per rak.
 * 2) Deploy > New deployment > Web app: Execute as "Me", Who has access "Anyone".
 * 3) Salin URL /exec ke config.js di repo.
 * Foto: jalankan setupFoto() sekali (beri izin Drive), lalu Deploy > Manage deployments > Edit > Version: New version.
 * Sheet ini JANGAN dibagikan publik, karena berisi PIN.
 */
const RAKS = ['Rak A01', 'Rak A02 & A03', 'Rak A04 & A05', 'Rak A06 & A07', 'Rak A08 & A09', 'Rak A10 & A11', 'Rak A12', 'Rak A13', 'Rak A14',
  'Rak B01 & B02', 'Rak B03 & B04', 'Rak B05 & B06', 'Rak B07 & B08', 'Rak B09 & B10', 'Rak B11 & B12', 'Rak B13 & B14',
  'Rak C01', 'Rak C02', 'Rak C03', 'Rak C04', 'Rak C05', 'Rak C06', 'Rak C07', 'Rak C08', 'Rak C09', 'Rak C10',
  'Rak D01', 'Rak D02', 'Rak D03', 'Rak D04', 'Rak D05', 'Rak D06', 'Rak D07', 'Rak D08', 'Rak D09'];
const COLS = ['id', 'rak', 'waktu', 'jenis', 'status', 'catatan', 'petugas', 'target', 'foto', 'selesai', 'diubah'];
const JENIS = ['pallet', 'segel', 'penyok', 'label', 'nonor', 'debu', 'wrap'];
const STATUS = ['Open', 'Proses', 'Solved'];
const MAKS_SALAH = 5, KUNCI_DETIK = 900;

function setup() {
  const ss = SpreadsheetApp.getActive();
  const tab = (name, head) => {
    let s = ss.getSheetByName(name);
    if (!s) { s = ss.insertSheet(name); s.getRange('A:K').setNumberFormat('@'); s.appendRow(head); s.setFrozenRows(1); }
    return s;
  };
  const pin = tab('PIN', ['rak', 'pin']);
  const ada = pin.getDataRange().getDisplayValues().map(r => r[0]);
  RAKS.filter(r => ada.indexOf(r) === -1).forEach(r => {
    const n = parseInt(Utilities.getUuid().replace(/-/g, '').slice(0, 8), 16) % 900000 + 100000;
    pin.appendRow([r, String(n)]);
  });
  tab('TindakLanjut', COLS);
  tab('Riwayat', COLS);
}

const FOLDER = 'Foto Tindak Lanjut Racking';
const MAKS_FOTO = 3000000; // panjang base64, kira-kira 2 MB

function folderFoto() {
  const props = PropertiesService.getScriptProperties(), id = props.getProperty('folderFoto');
  if (id) { try { const f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (e) {} }
  const baru = DriveApp.createFolder(FOLDER);
  props.setProperty('folderFoto', baru.getId());
  return baru;
}

function setupFoto() { folderFoto(); }

// Hanya JPEG (sudah diperkecil oleh dashboard). Foto bisa dilihat siapa saja yang punya link.
function simpanFoto(b64, nama) {
  const blob = Utilities.newBlob(Utilities.base64Decode(b64), 'image/jpeg', nama + '.jpg');
  const file = folderFoto().createFile(blob);
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return file.getUrl();
}

function reply(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function readItems() {
  const v = SpreadsheetApp.getActive().getSheetByName('TindakLanjut').getDataRange().getDisplayValues();
  return v.slice(1).map(r => Object.fromEntries(COLS.map((c, i) => [c, r[i]])));
}

function doGet() {
  try { return reply({ ok: true, upload: true, items: readItems() }); }
  catch (e) { return reply({ ok: false, error: 'Penyimpanan belum disiapkan. Jalankan setup().' }); }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    const d = JSON.parse(e.postData.contents);
    const text = (v, max) => String(v || '').trim().slice(0, max);
    const rak = text(d.rak, 40), waktu = text(d.waktu, 30), jenis = text(d.jenis, 10);
    if (STATUS.indexOf(d.status) === -1 || JENIS.indexOf(jenis) === -1 || !waktu) return reply({ ok: false, error: 'Data tidak lengkap.' });
    lock.waitLock(15000);

    const cache = CacheService.getScriptCache(), key = 'salah_' + rak;
    const salah = Number(cache.get(key) || 0);
    if (salah >= MAKS_SALAH) return reply({ ok: false, error: 'Terlalu banyak PIN salah. Coba lagi 15 menit lagi.' });
    const ss = SpreadsheetApp.getActive();
    const row = ss.getSheetByName('PIN').getDataRange().getDisplayValues().slice(1).find(r => r[0] === rak);
    if (!row || !row[1] || row[1] !== text(d.pin, 12)) {
      cache.put(key, String(salah + 1), KUNCI_DETIK);
      return reply({ ok: false, error: 'PIN salah untuk ' + rak + '.' });
    }
    cache.remove(key);

    const catatan = text(d.catatan, 500), fotoData = String(d.fotoData || '');
    let foto = text(d.foto, 300);
    if (fotoData && (fotoData.length > MAKS_FOTO || !/^\/9j\/[A-Za-z0-9+\/]+=*$/.test(fotoData))) return reply({ ok: false, error: 'Foto tidak valid atau terlalu besar.' });
    if (d.status === 'Solved' && !catatan) return reply({ ok: false, error: 'Catatan wajib diisi untuk Solved.' });
    if (foto && foto.indexOf('https://') !== 0) return reply({ ok: false, error: 'Link foto harus diawali https://' });

    const now = Utilities.formatDate(new Date(), 'Asia/Jakarta', 'yyyy-MM-dd HH:mm:ss');
    const id = [rak, waktu, jenis].join('|');
    if (fotoData) {
      try { foto = simpanFoto(fotoData, rak + ' ' + jenis + ' ' + now.replace(/:/g, '-')); }
      catch (e) { return reply({ ok: false, error: 'Foto gagal disimpan ke Drive. Jalankan setupFoto() di Apps Script.' }); }
    }
    const sheet = ss.getSheetByName('TindakLanjut');
    const items = readItems(), at = items.findIndex(x => x.id === id);
    const lama = at === -1 ? {} : items[at];
    const item = { id: id, rak: rak, waktu: waktu, jenis: jenis, status: d.status, catatan: catatan,
      petugas: text(d.petugas, 60), target: text(d.target, 10), foto: foto,
      selesai: d.status === 'Solved' ? (lama.selesai || now.slice(0, 10)) : '', diubah: now };
    // awalan apostrof mencegah isian dibaca sebagai rumus
    const cells = COLS.map(c => /^[=+\-@]/.test(item[c]) ? "'" + item[c] : item[c]);
    const n = at === -1 ? sheet.getLastRow() + 1 : at + 2;
    sheet.getRange(n, 1, 1, COLS.length).setNumberFormat('@').setValues([cells]);
    const log = ss.getSheetByName('Riwayat');
    log.getRange(log.getLastRow() + 1, 1, 1, COLS.length).setNumberFormat('@').setValues([cells]);
    return reply({ ok: true, item: item });
  } catch (err) {
    return reply({ ok: false, error: 'Gagal menyimpan. Coba lagi.' });
  } finally {
    lock.releaseLock();
  }
}
