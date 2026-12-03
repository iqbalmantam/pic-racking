/* Daftar temuan + tindak lanjut. Penyimpanan & pemeriksaan PIN ada di apps-script/Code.gs. */
const TL = { url: window.FOLLOWUP_URL || '', map: {}, filter: 'Aktif', current: null, error: '', upload: false, photo: '', busy: false };
const findingId = (r, key) => `${r.rak}|${r.waktu}|${key}`;
const statusOf = id => (TL.map[id] && TL.map[id].status) || 'Open';
const safeLinks = text => (String(text || '').match(/https:\/\/[^\s,]+/g) || []);
const linkList = (text, name) => safeLinks(text).map((u, i, a) =>
    `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${name}${a.length > 1 ? ' ' + (i + 1) : ''}</a>`).join(' ');

function evidence(r, key) {
    const parts = [];
    if (r.ket[key]) parts.push(esc(r.ket[key]));
    if (r.lain) parts.push(esc(r.lain));
    if (safeLinks(r.foto).length) parts.push(linkList(r.foto, 'Lihat foto'));
    return parts.length ? `<span class="ket">${parts.join(' | ')}</span>` : '';
}

function findings() {
    return sortDesc(state.ranged).flatMap(r => DEFECTS.filter(d => d.test(r)).map(d => ({ r, d, id: findingId(r, d.key) })));
}

// Kode lokasi di keterangan, mis. "D02-04-34-b" atau "d02 05 29".
function locationCodes(text) {
    const re = /\b([A-D]\d{2})[- ](\d{2})[- ](\d{2})(?:-?([a-z])\b)?/gi;
    return [...String(text || '').matchAll(re)].map(m => m.slice(1).filter(Boolean).join('-').toUpperCase());
}

// Temuan yang muncul pada 3 tanggal berbeda atau lebih (per lokasi; tanpa kode lokasi dihitung per area).
function repeatGroups(list) {
    const groups = new Map();
    list.forEach(({ r, d }) => {
        let codes = locationCodes(r.ket[d.key]);
        if (!codes.length) codes = locationCodes(r.lain);
        [...new Set(codes.length ? codes : [''])].forEach(code => {
            const key = `${r.rak}|${d.key}|${code}`;
            const g = groups.get(key) || { rak: r.rak, d, code, days: new Set(), last: '' };
            if (r.ymd) { g.days.add(r.ymd); if (r.ymd > g.last) g.last = r.ymd; }
            groups.set(key, g);
        });
    });
    return [...groups.values()].filter(g => g.days.size >= 3).sort((a, b) => b.days.size - a.days.size || b.last.localeCompare(a.last));
}

function renderRepeats(all) {
    const top = repeatGroups(all).slice(0, 8);
    $('rp-list').innerHTML = top.length ? top.map(g => `<li class="rp-item">
            <span class="rp-count num">${g.days.size}<small>hari</small></span>
            <div><strong>${esc(g.d.label)}</strong><span class="ket">${g.code ? 'Lokasi ' + esc(g.code) + ', ' : ''}${esc(rakLabel(g.rak))}</span><span class="ket">Terakhir ${esc(g.last)}</span></div>
        </li>`).join('')
        : '<li class="tl-empty">Belum ada temuan yang berulang di 3 tanggal pada rak dan rentang ini.</li>';
}

function whatsappText(open) {
    const MAX = 15;
    const unique = [...new Set(open.map(f => {
        let note = (f.r.ket[f.d.key] || f.r.lain || '').replace(/\s+/g, ' ').trim().slice(0, 80);
        if (/^(tidak( ada)?|aman|sesuai|-)$/i.test(note)) note = '';       // isian pengisi, bukan keterangan
        return `${rakLabel(f.r.rak)}: ${f.d.label} (${f.r.ymd}${TL.url ? ', ' + statusOf(f.id) : ''})${note ? ' - ' + note : ''}`;
    }))];                                                                  // laporan ganda ditulis sekali
    const lines = unique.slice(0, MAX).map((t, i) => `${i + 1}. ${t}`);
    return [`*Temuan racking yang belum selesai: ${open.length}*`, ...lines,
        unique.length > MAX ? `dan ${unique.length - MAX} baris lainnya, lihat di dashboard.` : '',
        `Mohon ditindaklanjuti: ${location.origin}${location.pathname}`].filter(Boolean).join('\n');
}
const openFindings = () => findings().filter(f => !TL.url || statusOf(f.id) !== 'Solved');
function sendWhatsapp() {
    const open = openFindings();
    if (!open.length) return showMsg('Tidak ada temuan yang perlu dikirim pada rak dan rentang tanggal ini.', 'info');
    window.open('https://wa.me/?text=' + encodeURIComponent(whatsappText(open)), '_blank', 'noopener');
}

function renderFindings() {
    const all = findings();
    renderRepeats(all);
    const count = s => all.filter(f => statusOf(f.id) === s).length;
    const tabs = TL.url
        ? [['Aktif', count('Open') + count('Proses')], ['Open', count('Open')], ['Proses', count('Proses')], ['Solved', count('Solved')], ['Semua', all.length]]
        : [];
    $('tl-filter').style.display = tabs.length ? '' : 'none';
    $('tl-filter').innerHTML = tabs.map(([n, c]) => `<button type="button" data-f="${n}" class="${TL.filter === n ? 'on' : ''}" aria-pressed="${TL.filter === n}">${n} <span class="num">${c}</span></button>`).join('');
    $('tl-sub').textContent = !TL.url ? `${all.length} temuan. Pencatatan status belum diaktifkan.`
        : TL.error ? 'Status tindak lanjut gagal dimuat. Klik Sinkronkan Data untuk mencoba lagi.'
        : `${all.length} temuan, ${count('Solved')} selesai (${all.length ? Math.round(count('Solved') / all.length * 100) : 0}%)`;

    const shown = !TL.url ? all : all.filter(f => {
        const s = statusOf(f.id);
        return TL.filter === 'Semua' || (TL.filter === 'Aktif' ? s !== 'Solved' : s === TL.filter);
    });
    const today = toYMD(new Date());
    $('tl-list').innerHTML = shown.length ? shown.slice(0, 100).map(f => {
        const s = statusOf(f.id), t = TL.map[f.id];
        const age = f.r.ymd ? Math.max(0, Math.round((Date.parse(today) - Date.parse(f.r.ymd)) / 86400000)) : null;
        const late = TL.url && s !== 'Solved' && (t && t.target ? t.target < today : age > 3);
        const note = t ? [t.catatan, t.petugas && 'oleh ' + t.petugas, t.target && 'target ' + t.target, t.selesai && 'selesai ' + t.selesai].filter(Boolean).map(esc).join(', ') : '';
        return `<li class="tl-item" data-s="${esc(TL.url ? s : 'Open')}">
            <div>
                <div class="flex flex-wrap items-center gap-2"><strong>${esc(f.d.label)}</strong><span class="rak">${esc(rakLabel(f.r.rak))}</span></div>
                <span class="ket">${esc(f.r.ymd || disp(f.r.tanggal))}, ${esc(disp(f.r.shift))}</span>
                ${evidence(f.r, f.d.key) || '<span class="ket">Tanpa keterangan di form</span>'}
                ${note ? `<span class="ket">Tindakan: ${note} ${linkList(t.foto, 'Foto sesudah')}</span>` : ''}
            </div>
            <div class="tl-side">
                <div class="flex gap-2 flex-wrap">${late ? `<span class="chip chip-bad">${t && t.target ? 'Lewat target' : age + ' hari'}</span>` : ''}
                ${TL.url ? `<span class="chip chip-${{ Open: 'bad', Proses: 'warn', Solved: 'ok' }[s] || 'muted'}">${esc(s)}</span>` : ''}</div>
                ${TL.url && f.r.waktu ? `<button type="button" class="btn no-print" data-id="${esc(f.id)}">Tindak lanjuti</button>` : ''}
            </div></li>`;
    }).join('') + (shown.length > 100 ? `<li class="tl-empty">Menampilkan 100 dari ${shown.length}. Persempit rak atau tanggal.</li>` : '')
        : `<li class="tl-empty">${all.length ? 'Tidak ada temuan dengan status ini.' : 'Tidak ada temuan pada rak dan tanggal terpilih.'}</li>`;
}

async function loadFollowUps() {
    if (!TL.url) return;
    try {
        const res = await fetch(TL.url + '?t=' + Date.now());
        const body = await res.json();
        if (!body.ok) throw new Error(body.error);
        TL.map = Object.fromEntries(body.items.map(x => [x.id, x]));
        TL.error = '';
        TL.upload = body.upload === true;     // true bila Apps Script versi baru sudah di-deploy
    } catch (e) { console.warn('Tindak lanjut gagal dimuat:', e); TL.error = e.message; }
    renderFindings();
}

// Perkecil foto di perangkat (sisi terpanjang 1280 px, JPEG) agar cepat terkirim.
async function shrinkPhoto(file) {
    const url = URL.createObjectURL(file);
    try {
        const img = new Image();
        img.src = url;
        await img.decode();
        const k = Math.min(1, 1280 / Math.max(img.naturalWidth, img.naturalHeight));
        const c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        return c.toDataURL('image/jpeg', 0.72);
    } finally { URL.revokeObjectURL(url); }
}

function setPhoto(dataUrl) {
    TL.photo = dataUrl;
    $('tl-preview').hidden = !dataUrl;
    if (dataUrl) $('tl-preview-img').src = dataUrl; else $('tl-preview-img').removeAttribute('src');
}

function openFollowUp(id) {
    const f = findings().find(x => x.id === id);
    if (!f) return;
    const t = TL.map[id] || {}, form = $('tl-form');
    TL.current = f;
    form.reset();
    setPhoto('');
    $('tl-upload').hidden = !TL.upload;
    form.elements.status.value = t.status || 'Open';
    ['catatan', 'target', 'foto'].forEach(n => form.elements[n].value = t[n] || '');
    form.elements.petugas.value = t.petugas || picByRak[f.r.rak] || '';
    $('tl-info').textContent = `${f.d.label}, ${rakLabel(f.r.rak)}, ${f.r.ymd}`;
    $('tl-error').classList.remove('show');
    $('tl-modal').classList.add('open');
    form.elements.catatan.focus();
}
const closeFollowUp = () => $('tl-modal').classList.remove('open');

document.addEventListener('DOMContentLoaded', () => {
    $('tl-filter').addEventListener('click', e => { const b = e.target.closest('[data-f]'); if (b) { TL.filter = b.dataset.f; renderFindings(); } });
    $('tl-list').addEventListener('click', e => { const b = e.target.closest('[data-id]'); if (b) openFollowUp(b.dataset.id); });
    $('tl-modal').addEventListener('click', e => { if (e.target === $('tl-modal')) closeFollowUp(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') closeFollowUp(); });
    $('tl-form').addEventListener('submit', async e => {
        e.preventDefault();
        const el = e.target.elements, f = TL.current, btn = $('tl-save');
        const fail = m => { $('tl-error').textContent = m; $('tl-error').classList.add('show'); };
        if (TL.busy) return fail('Foto masih diproses. Tunggu sebentar.');
        const data = { fotoData: TL.photo.split(',')[1] || '', rak: f.r.rak, waktu: f.r.waktu, jenis: f.d.key, status: el.status.value,
            catatan: el.catatan.value.trim(), petugas: el.petugas.value.trim(), target: el.target.value, foto: el.foto.value.trim(), pin: el.pin.value.trim() };
        if (data.status === 'Solved' && !data.catatan) return fail('Isi catatan tindakan sebelum menandai Solved.');
        if (data.foto && !data.foto.startsWith('https://')) return fail('Link foto harus diawali https://');
        if (!data.pin) return fail('Isi PIN PIC rak.');
        btn.disabled = true; btn.textContent = 'Menyimpan…';
        try {
            // text/plain agar browser tidak mengirim preflight yang tidak didukung Apps Script
            const res = await fetch(TL.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(data) });
            const body = await res.json();
            if (!body.ok) return fail(body.error || 'Gagal menyimpan.');
            TL.map[body.item.id] = body.item;
            closeFollowUp(); renderFindings(); showMsg('Tindak lanjut tersimpan.', 'ok');
        } catch (err) {
            fail('Tidak bisa menghubungi penyimpanan. Periksa koneksi lalu coba lagi.');
        } finally { btn.disabled = false; btn.textContent = 'Simpan'; }
    });
    ['tl-camera', 'tl-gallery'].forEach(id => $(id).addEventListener('change', async e => {
        const file = e.target.files[0];
        e.target.value = '';
        if (!file) return;
        TL.busy = true;
        $('tl-error').classList.remove('show');
        try { setPhoto(await shrinkPhoto(file)); }
        catch (err) { $('tl-error').textContent = 'Foto tidak bisa dibaca. Coba ambil ulang atau pilih format JPG/PNG.'; $('tl-error').classList.add('show'); }
        finally { TL.busy = false; }
    }));
    $('tl-remove').addEventListener('click', () => setPhoto(''));
    $('tl-wa').addEventListener('click', sendWhatsapp);
    loadFollowUps();
    setInterval(() => { if (!document.hidden) loadFollowUps(); }, 5 * 60 * 1000);
});
