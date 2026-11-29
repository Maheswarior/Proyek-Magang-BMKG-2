const EWS_URL = 'https://marine-weather.info/sarana/json/info_ews.json';
const EWS_SERVER = 'http://127.0.0.1:5000/ews';
const EWS_REFRESH_MS = 60 * 1000;           // cek tiap 1 menit
const EWS_KADALUARSA_MS = 15 * 60 * 1000;   // data dianggap basi jika gagal diperbarui > 15 menit
const EWS_MAKS_KARAKTER_ARDUINO = 60;       // keterangan dipotong agar muat di LCD/serial Arduino
// EWS SEBAGAI SUMBER UTAMA
//   true  = status & alarm ke Arduino hanya berasal dari EWS. ...
//   false = perilaku lama (semua sumber ikut mengirim)
const EWS_SUMBER_UTAMA = false;

const EWS_LEVEL = {
    0: { label: 'AMAN', judul: 'AMAN MELAUT', warna: '#4caf50', bg: 'rgba(76,175,80,0.12)', ikon: '🟢', narasi: null },
    1: { label: 'HATI-HATI', judul: 'HATI-HATI MELAUT', warna: '#ffc107', bg: 'rgba(255,193,7,0.12)', ikon: '🟡', narasi: 'HATI-HATI' },
    2: { label: 'WASPADA', judul: 'PERHATIKAN CUACA BURUK', warna: '#ff6b00', bg: 'rgba(255,107,0,0.12)', ikon: '🟠', narasi: 'WASPADA' },
    3: { label: 'BAHAYA', judul: 'TIDAK AMAN MELAUT', warna: '#dc3545', bg: 'rgba(220,53,69,0.12)', ikon: '🔴', narasi: 'BAHAYA' },
};

window.EWS_STATE = {
    kategori: null,     // 0-3, atau null bila belum pernah berhasil
    keterangan: '',
    diambil: null,      // Date saat berhasil diambil
    error: null         // pesan error fetch terakhir (null bila sukses)
};
let _ewsKategoriTerakhir = null;   // kategori terakhir yang sudah diproses

function ewsEscapeHtml(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
}

function ewsTeksUntukArduino(teks) {
    let t = String(teks ?? '').replace(/[,\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (t.length > EWS_MAKS_KARAKTER_ARDUINO) {
        const potong = t.slice(0, EWS_MAKS_KARAKTER_ARDUINO);
        const spasi = potong.lastIndexOf(' ');
        t = (spasi > EWS_MAKS_KARAKTER_ARDUINO / 2 ? potong.slice(0, spasi) : potong).trimEnd();
    }
    return t;
}

function ewsDataSegar() {
    const s = window.EWS_STATE;
    return s.kategori !== null && s.diambil && (Date.now() - s.diambil.getTime()) <= EWS_KADALUARSA_MS;
}

function getEwsUntukArduino() {
    if (!ewsDataSegar()) return null;
    return { level: window.EWS_STATE.kategori, alasan: ewsKondisiUntukArduino() };
}
window.getEwsUntukArduino = getEwsUntukArduino;

// Teks kondisi (baris LCD Arduino) dari keterangan EWS yang asli.
function ewsKondisiUntukArduino() {
    const s = window.EWS_STATE;
    if (s.kategori === 0) return 'Cuaca aman untuk melaut';
    return ewsTeksUntukArduino(s.keterangan) || EWS_LEVEL[s.kategori].judul;
}

// Suhu / kelembapan / angin NYATA dari prakiraan BMKG (kalau ada).
function ewsDataCuacaNyata() {
    const d = (typeof cuacaAllData !== 'undefined' && cuacaAllData && cuacaAllData[0]) || null;
    if (!d || d.tidakAdaData) return { suhu: '-', kelembapan: '-', angin: '-' };
    return { suhu: d.suhu ?? '-', kelembapan: d.kelembapan ?? '-', angin: d.angin ?? '-' };
}

// true bila EWS sedang menjadi sumber utama
function ewsSumberUtamaAktif() {
    if (!EWS_SUMBER_UTAMA) return false;
    const s = window.EWS_STATE;
    if (s.kategori === null && !s.error) return true;
    return ewsDataSegar();
}
window.ewsSumberUtamaAktif = ewsSumberUtamaAktif;

// Kirim status EWS saat ini ke Arduino (tanpa sirene)
function kirimStatusEwsKeArduino() {
    if (typeof sendCommandToArduino !== 'function') return;
    if (typeof _isDemoActive !== 'undefined' && _isDemoActive) return;
    if (!ewsDataSegar()) return;

    const k = window.EWS_STATE.kategori;
    const wilayah = (typeof LOKASI_CUACA_KENJERAN !== 'undefined') ? LOKASI_CUACA_KENJERAN.wilayah : '-';
    const c = ewsDataCuacaNyata();

    sendCommandToArduino(`CUACA,${k},${wilayah},${c.suhu},${c.kelembapan},${c.angin},${ewsKondisiUntukArduino()}`);
}
window.kirimStatusEwsKeArduino = kirimStatusEwsKeArduino;

async function fetchEws() {
    const url = `${EWS_SERVER}?url=${encodeURIComponent(EWS_URL)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(20000) });

    let json = null;
    try { json = await res.json(); } catch (e) { /* ditangani di bawah */ }

    if (!res.ok) {
        throw new Error(json?.error || `HTTP ${res.status}`);
    }

    const kategori = Number(json?.kategori);
    if (!Number.isInteger(kategori) || kategori < 0 || kategori > 3) {
        throw new Error('Field "kategori" tidak valid');
    }

    return { kategori, keterangan: String(json?.keterangan ?? '').trim() };
}

function renderEwsPanel() {
    const el = document.getElementById('ewsPanelContent');
    const badge = document.getElementById('ewsBadge');
    const waktu = document.getElementById('ewsWaktu');
    if (!el) return;

    const s = window.EWS_STATE;

    // Belum pernah berhasil sama sekali
    if (s.kategori === null) {
        if (badge) badge.style.display = 'none';
        el.innerHTML = s.error
            ? `<div style="font-size:11px; color:#ff8a80; text-align:center; padding:10px;">
                   ⚠️ Gagal memuat EWS<br>
                   <span style="font-size:9px; color:var(--text-sub);">${ewsEscapeHtml(s.error)}</span><br>
                   <span style="font-size:9px; color:var(--text-sub);">Pastikan server_arduino.py berjalan.</span>
               </div>`
            : `<div style="font-size:11px; color:var(--text-sub); text-align:center; padding:10px;">🔄 Memuat peringatan dini...</div>`;
        return;
    }

    const t = EWS_LEVEL[s.kategori];
    const basi = !ewsDataSegar();

    if (badge) {
        badge.textContent = s.kategori;
        badge.style.display = s.kategori > 0 ? 'inline-flex' : 'none';
        badge.style.background = t.warna;
        badge.style.color = s.kategori === 1 ? '#000' : '#fff';
    }

    const keterangan = s.keterangan
        ? ewsEscapeHtml(s.keterangan)
        : '<i style="color:var(--text-sub);">Tidak ada keterangan.</i>';

    let peringatanKoneksi = '';
    if (basi) {
        peringatanKoneksi = `<div style="font-size:10px; color:#ff8a80; margin-top:6px;">
            ⚠️ Data sudah basi (gagal diperbarui &gt; ${EWS_KADALUARSA_MS / 60000} menit) — tidak dikirim ke Arduino.</div>`;
    } else if (s.error) {
        peringatanKoneksi = `<div style="font-size:10px; color:#ffb74d; margin-top:6px;">
            ⚠️ Pembaruan terakhir gagal, menampilkan data sebelumnya.</div>`;
    }

    el.innerHTML = `
        <div style="display:flex; gap:10px; align-items:flex-start;">
            <div style="
                background:${t.warna}; color:${s.kategori === 1 ? '#000' : '#fff'}; border-radius:8px;
                padding:8px 10px; text-align:center; min-width:58px; flex-shrink:0;
                box-shadow:0 0 15px ${t.warna}60;
                ${s.kategori === 3 && !basi ? 'animation: reko-flash 1s ease-in-out infinite;' : ''}">
                <div style="font-size:8px; font-weight:700; letter-spacing:0.5px;">KATEGORI</div>
                <div style="font-size:24px; font-weight:900; line-height:1.1;">${s.kategori}</div>
                <div style="font-size:8px; font-weight:900; margin-top:2px;">${t.label}</div>
            </div>
            <div style="flex:1; min-width:0; font-size:11px; color:#e6edf3; line-height:1.45;
                        word-wrap:break-word;">${keterangan}</div>
        </div>
        <div style="background:${t.bg}; border:1px solid ${t.warna}; border-radius:8px;
                    padding:6px 10px; margin-top:8px; text-align:center;">
            <div style="font-size:12px; font-weight:900; color:${t.warna};">${t.ikon} ${t.judul}</div>
        </div>
        ${peringatanKoneksi}`;

    if (waktu && s.diambil) {
        const mode = !EWS_SUMBER_UTAMA ? '' : (ewsSumberUtamaAktif() ? ' • Sumber utama' : ' • Cadangan aktif');
        waktu.textContent = 'Diperbarui ' + s.diambil.toLocaleTimeString('id-ID', {
            hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta'
        }) + ' WIB' + mode;
    }
}

function toggleEwsPanel() {
    const content = document.getElementById('ewsPanelBody');
    const arrow = document.getElementById('ewsArrow');
    if (!content) return;
    const tutup = content.style.display !== 'none';
    content.style.display = tutup ? 'none' : 'block';
    if (arrow) arrow.textContent = tutup ? '▼' : '▲';
}
window.toggleEwsPanel = toggleEwsPanel;

function prosesPerubahanEws() {
    const k = window.EWS_STATE.kategori;
    if (k === null) return;

    // Jangan mengganggu mode demo
    if (typeof _isDemoActive !== 'undefined' && _isDemoActive) return;

    const sebelumnya = _ewsKategoriTerakhir;
    const naik = sebelumnya === null || k > sebelumnya;
    _ewsKategoriTerakhir = k;

    // Tidak berubah → tidak perlu apa-apa
    if (sebelumnya === k) return;

    const muted = (typeof alarmMuted !== 'undefined') && alarmMuted;

    if (k >= 1 && naik && !muted && typeof speakAndBroadcastNotification === 'function') {
        // Sirene + narasi + kirim CUACA,... ke Arduino sekaligus
        const levelNarasi = EWS_LEVEL[k].narasi;
        const teks = (typeof buatTeksNarasi10Detik === 'function')
            ? buatTeksNarasi10Detik(levelNarasi, [])
            : `Perhatian, terjadi cuaca ekstrim, status ${levelNarasi.toLowerCase()}.`;

        speakAndBroadcastNotification(teks, k, {
            ...ewsDataCuacaNyata(),
            cuacaDesc: ewsKondisiUntukArduino(),
            tidakAdaData: false
        }, false);
        return;
    }

    // Kategori turun / aman / alarm di-mute → hanya sinkronkan status ke Arduino, tanpa bunyi
    if (ewsSumberUtamaAktif()) {
        kirimStatusEwsKeArduino();
    } else if (typeof kirimKondisiAsliKeArduino === 'function') {
        kirimKondisiAsliKeArduino();
    }
}

async function updateEws() {
    try {
        const data = await fetchEws();
        window.EWS_STATE = {
            kategori: data.kategori,
            keterangan: data.keterangan,
            diambil: new Date(),
            error: null
        };
        console.log(`[EWS] Kategori ${data.kategori}: ${data.keterangan}`);
        renderEwsPanel();
        prosesPerubahanEws();
    } catch (e) {
        // Data lama dipertahankan (bukan dianggap aman).
        window.EWS_STATE.error = e.message || String(e);
        console.warn('[EWS] Gagal memuat:', window.EWS_STATE.error);
        renderEwsPanel();
    }
}
window.updateEws = updateEws;

document.addEventListener('DOMContentLoaded', () => {
    renderEwsPanel();
    updateEws();
    setInterval(updateEws, EWS_REFRESH_MS);
});