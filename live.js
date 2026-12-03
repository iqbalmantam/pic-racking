/* Baca data langsung dari Google Sheet PIC (JSONP gviz, tanpa token).
 * Logika kolom & koreksi tanggal sama dengan scripts/build_data.py - bila salah satu diubah, ubah juga yang lain.
 * data.json tetap dipakai sebagai cadangan untuk sheet yang gagal dibaca.
 */
(function (root) {
    const HEADER = ["Rak_PIC", "Timestamp", "Tanggal", "Shift", "Pallet_Rusak", "Segel_Baik", "Produk_Penyok", "Label_Baik",
        "Nonor_Serbuk", "Debu_Kotoran", "Wrapping",
        "Ket_Pallet", "Ket_Segel", "Ket_Penyok", "Ket_Label", "Ket_Nonor", "Ket_Debu", "Ket_Wrapping",
        "Foto", "Ket_Lain"];
    const DATE_OK = /^(\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[\/-]\d{1,2}[\/-]\d{4})/;
    const MAX_SELISIH_HARI = 2, MAX_SUSULAN_HARI = 90, DAY = 86400000;
    const rakKey = n => String(n).split(' - ')[0].trim();
    const pad = n => String(n).padStart(2, '0');

    // Tanggal dari gviz disimpan sebagai Date UTC (tanpa pergeseran zona waktu).
    const fmtDate = d => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
    const fmtDateTime = d => `${fmtDate(d)} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;

    function cellValue(cell) {
        if (!cell || cell.v == null) return '';
        const v = cell.v;
        if (typeof v === 'string' && v.startsWith('Date(')) {
            const [y, m, d, h = 0, mi = 0, s = 0] = v.match(/-?\d+/g).map(Number);
            return new Date(Date.UTC(y, m, d, h, mi, s));
        }
        return v;
    }

    function parseTable(table) {
        let labels = table.cols.map(c => (c.label || '').trim());
        let rows = table.rows.map(r => r.c.map(cellValue));
        if (!labels.some(Boolean) && rows.length) {
            labels = rows[0].map(x => String(x).trim());
            rows = rows.slice(1);
        }
        return { labels, rows };
    }

    function makeDate(y, m, d) {
        const x = new Date(Date.UTC(y, m - 1, d));
        return x.getUTCFullYear() === y && x.getUTCMonth() === m - 1 && x.getUTCDate() === d ? x : null;
    }
    function toDate(v) {
        if (v instanceof Date) return makeDate(v.getUTCFullYear(), v.getUTCMonth() + 1, v.getUTCDate());
        const t = String(v).trim();
        let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
        if (m) return makeDate(+m[1], +m[2], +m[3]);
        m = t.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})/);
        return m ? makeDate(+m[3], +m[2], +m[1]) : null;
    }

    function buildRows(name, labels, rows) {
        const header = labels.map(h => String(h).toLowerCase().trim());
        const find = (...kw) => header.findIndex(h => kw.some(k => h.includes(k)));
        let iTgl = find('tanggal', 'date');
        if (iTgl === -1) iTgl = find('waktu', 'timestamp');
        const iTs = find('timestamp', 'waktu');
        const idx = [find('shift'), find('pallet'), find('segel'), find('penyok'), find('label')];
        const pick = (r, i) => i === -1 ? '-' : (i < r.length ? r[i] : '');
        const hasTs = iTs !== -1 && iTs !== iTgl;

        const iNew = [find('nonor', 'serbuk'), find('debu', 'kotoran'), find('wrapping')];
        const iFoto = find('foto', 'dokumentasi'), iLain = find('jika ditemukan ketidaksesuaian terhadap');
        // kolom "Keterangan" tepat setelah pertanyaannya
        const ketIdx = i => i !== -1 && i + 1 < header.length && header[i + 1].startsWith('keterangan') ? i + 1 : -1;
        const iText = [...[idx[1], idx[2], idx[3], idx[4], ...iNew].map(ketIdx), iFoto, iLain];
        const asVal = v => v instanceof Date ? fmtDateTime(v) : v;
        const text = (r, i) => i === -1 ? '' : String(asVal(pick(r, i))).trim();
        const stamp = v => {                         // waktu isi form, dipakai sebagai penanda laporan
            if (v instanceof Date) return fmtDateTime(v);
            const m = String(v).trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4}) (\d{1,2}):(\d{2}):(\d{2})/);
            return m ? `${m[3]}-${pad(+m[2])}-${pad(+m[1])} ${pad(+m[4])}:${m[5]}:${m[6]}` : String(v).trim();
        };

        const out = [];
        for (const r of rows) {
            if (!r.map(String).join('').trim()) continue;
            let tgl = iTgl !== -1 ? pick(r, iTgl) : (r.length && r[0] !== '' ? r[0] : '-');
            if (tgl instanceof Date) tgl = fmtDate(tgl);
            if (!DATE_OK.test(String(tgl).trim()) && hasTs) {
                const ts = pick(r, iTs);
                if (ts !== '' && ts !== '-') tgl = ts instanceof Date ? fmtDate(ts) : ts;
            }
            if (hasTs) {
                const td = toDate(tgl), sd = toDate(pick(r, iTs));
                if (td && sd && (td > sd || (sd - td) / DAY > MAX_SELISIH_HARI)) {
                    let fix = null;
                    const day = td.getUTCDate(), month = td.getUTCMonth() + 1;
                    if (day !== month && day <= 12) {           // hari & bulan mungkin tertukar
                        const sw = makeDate(td.getUTCFullYear(), day, month);
                        if (sw && sw <= sd && (sd - sw) / DAY <= MAX_SELISIH_HARI) fix = sw;
                    }
                    if (!fix && td <= sd && (sd - td) / DAY <= MAX_SUSULAN_HARI) fix = td;
                    tgl = fmtDate(fix || sd);
                }
            }
            const vals = [...idx, ...iNew].map(i => asVal(pick(r, i)));
            const waktu = iTs !== -1 ? stamp(pick(r, iTs)) : '';
            out.push([name, waktu, tgl, ...vals, ...iText.map(i => text(r, i))]);
        }
        return out;
    }

    let seq = 0;
    function fetchSheet(src, timeout = 15000) {
        return new Promise((resolve, reject) => {
            const cb = `__gviz_${Date.now()}_${seq++}`;
            const el = document.createElement('script');
            const done = (err, val) => {
                clearTimeout(timer);
                el.remove();
                root[cb] = () => {};                 // respons yang terlambat diabaikan
                err ? reject(err) : resolve(val);
            };
            const timer = setTimeout(() => done(new Error('timeout')), timeout);
            root[cb] = res => {
                try {
                    if (!res || res.status === 'error' || !res.table) throw new Error('gviz error');
                    const t = parseTable(res.table);
                    done(null, buildRows(src.name, t.labels, t.rows));
                } catch (e) { done(e); }
            };
            el.onerror = () => done(new Error('gagal memuat sheet'));
            el.src = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(src.id)}/gviz/tq` +
                `?tqx=out:json;responseHandler:${cb}&gid=${encodeURIComponent(src.gid)}&headers=1&_=${Date.now()}`;
            document.head.appendChild(el);
        });
    }

    // base = isi data.json (boleh null). Hasil: payload sama formatnya + info jumlah sheet yang live.
    async function load(base, concurrency = 8) {
        const res = await fetch('scripts/sources.json?t=' + Date.now(), { cache: 'no-store' });
        if (!res.ok) throw new Error('daftar sheet tidak terbaca (HTTP ' + res.status + ')');
        const sources = await res.json();
        const previous = {};
        ((base && base.data) || []).slice(1).forEach(r => (previous[rakKey(r[0])] ||= []).push(r));

        const results = new Array(sources.length), failed = [];
        let next = 0;
        await Promise.all(Array.from({ length: concurrency }, async () => {
            while (next < sources.length) {
                const i = next++, src = sources[i];
                try { results[i] = await fetchSheet(src); }
                catch (e) {
                    failed.push(rakKey(src.name));
                    results[i] = (previous[rakKey(src.name)] || []).map(r => [src.name, ...r.slice(1)]);
                }
            }
        }));
        if (failed.length === sources.length) throw new Error('semua sheet gagal dibaca');
        return { raks: sources.map(s => s.name), data: [HEADER, ...results.flat()], total: sources.length, failed };
    }

    const api = { load, buildRows, parseTable };
    if (typeof module !== 'undefined') module.exports = api; else root.LiveSheets = api;
})(typeof window !== 'undefined' ? window : globalThis);
