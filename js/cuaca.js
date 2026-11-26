// ============================================================
// ============================================================

// ===== LOKASI CUACA PUJIHARJO =====
const LOKASI_CUACA_KENJERAN = {
    nama: "Pujiharjo",
    wilayah: "Perairan Pujiharjo",
    kab: "Malang",
    kecamatan: "Tirtoyudo",
    adm4: "35.07.30.2001",
    lat: -8.3814,
    lon: 112.8967
};

const DAFTAR_PELABUHAN = [LOKASI_CUACA_KENJERAN];

// ===== KONSTANTA =====
const RADIUS_60_MIL_METER = 60 * 1852; // 60 mil laut = 111,120 meter
const REFRESH_INTERVAL_MS = 600000; // 10 menit

const WEATHER_BURUK_CODES = [60, 61, 63, 65, 80, 95, 97];
const KEYWORD_BURUK = [
    "hujan lebat", "hujan petir", "badai", "hujan deras",
    "hujan sangat lebat", "petir", "guntur",
    "hujan sedang", "hujan ringan", "hujan lokal",
];

// ===== VARIABEL GLOBAL =====
let cuacaAllData = []; // Data semua pelabuhan (termasuk aman)
let cuacaMarkerGroup = null;
let radiusLayerGroup = null;
let pelabuhanMarkerGroup = null;
let lastAlarmLevel = null;
let alarmMuted = localStorage.getItem('cuacaAlarmMuted') === 'true';
let audioCtx = null;

// ===== INISIALISASI LAYER =====
function initCuacaLayers() {
    cuacaMarkerGroup = L.layerGroup().addTo(map);
    radiusLayerGroup = L.layerGroup().addTo(map);
    pelabuhanMarkerGroup = L.layerGroup().addTo(map);
    renderWilayahKerja();
    renderPelabuhanMarkers();
}

// ===== RENDER WILAYAH KERJA DARI DATA WILMETOS (embedded JS) =====
function renderWilayahKerja() {
    radiusLayerGroup.clearLayers();

    if (typeof KENJERAN_AREA === 'undefined') {
        console.error('[Kenjeran] Data area Kenjeran belum tersedia.');
        return;
    }

    L.geoJSON(KENJERAN_AREA, {
        style: {
            color: '#00e5ff',
            weight: 2,
            dashArray: '6, 4',
            fillColor: '#00bcd4',
            fillOpacity: 0.10,
            opacity: 0.9
        },

        onEachFeature: function (feature, layer) {
            const prop = feature.properties || {};

            const namaPerairan =
                prop.perairan ||
                prop.PERAIRAN ||
                prop.name ||
                'Perairan Pujiharjo';

            layer.bindTooltip(
                `<div style="
                    font-family:'Segoe UI',sans-serif;
                    font-size:11px;
                    font-weight:700;
                    color:#00e5ff;
                ">
                    🌊 ${namaPerairan}
                </div>`,
                {
                    sticky: true,
                    className: 'wilmetos-tooltip',
                    opacity: 0.95
                }
            );
        }
    }).addTo(radiusLayerGroup);
}

// ===== CEK CUACA BURUK =====
function isCuacaBuruk(item) {
    const desc = (item.weather_desc || "").toLowerCase();
    const kode = item.weather || 0;
    const ws = item.ws || 0; // km/jam dari BMKG

    for (const kw of KEYWORD_BURUK) {
        if (desc.includes(kw)) return true;
    }
    if (WEATHER_BURUK_CODES.includes(kode)) return true;
    if (ws >= 40) return true;

    return false;
}

// ===== LEVEL BAHAYA KHUSUS NELAYAN =====
function getTingkatNelayan(item) {
    const desc = (item.weather_desc || "").toLowerCase();
    const ws = item.ws || 0;     // km/jam
    const vs = item.vs || 99999; // meter

    if (ws > 60 || desc.includes("petir") || desc.includes("badai") || desc.includes("sangat lebat")) {
        return {
            level: "BAHAYA", label: "TIDAK AMAN MELAUT",
            color: "#dc3545", bg: "rgba(220,53,69,0.12)",
            icon: "🔴", cuacaIcon: "⛈️",
            pesan: "Segera kembali ke pelabuhan!",
        };
    }
    if (ws > 40 || desc.includes("hujan lebat") || desc.includes("hujan deras")) {
        return {
            level: "WASPADA", label: "PERHATIKAN CUACA BURUK",
            color: "#ff6b00", bg: "rgba(255,107,0,0.12)",
            icon: "🟠", cuacaIcon: "🌧️",
            pesan: "Kembali ke pelabuhan!",
        };
    }
    if (ws > 20 || desc.includes("hujan")) {
        return {
            level: "HATI-HATI", label: "HATI-HATI MELAUT",
            color: "#ffc107", bg: "rgba(255,193,7,0.12)",
            icon: "🟡", cuacaIcon: "🌦️",
            pesan: "Pantau perubahan cuaca",
        };
    }
    return {
        level: "AMAN", label: "AMAN MELAUT",
        color: "#4caf50", bg: "rgba(76,175,80,0.12)",
        icon: "🟢", cuacaIcon: "☀️",
        pesan: "Kondisi cuaca mendukung",
    };
}

// ===== FETCH DATA DARI BMKG API =====
async function fetchCuacaKenjeran() {
    const sekarang = new Date();

    try {
        const lokasi = LOKASI_CUACA_KENJERAN;

        const url =
            `http://127.0.0.1:5000/cuaca?adm4=${lokasi.adm4}`;

        const res = await fetch(url, {
            signal: AbortSignal.timeout(20000)
        });

        if (!res.ok) {
            throw new Error(`HTTP ${res.status}`);
        }

        const json = await res.json();

        const dataLokasi = json.data?.[0];

        if (!dataLokasi) {
            throw new Error("Data cuaca Kenjeran tidak tersedia");
        }

        const allCuaca = dataLokasi.cuaca?.flat() || [];

        // Ambil data prakiraan terdekat dengan waktu sekarang
        let terdekat = null;
        let selisihTerdekat = Infinity;

        for (const item of allCuaca) {
            if (!item.utc_datetime) continue;

            // Pastikan dibaca sebagai UTC (bukan waktu lokal)
            const rawWaktu = item.utc_datetime;
            const isoWaktu = /Z|[+-]\d\d:?\d\d$/.test(rawWaktu)
                ? rawWaktu
                : rawWaktu.replace(' ', 'T') + 'Z';
            const waktuData = new Date(isoWaktu);

            if (isNaN(waktuData.getTime())) {
                console.warn("[CUACA] Waktu tidak valid:", item.utc_datetime);
                continue;
            }

            const selisihJam =
                (waktuData - sekarang) / 3600000;

            if (selisihJam < -3 || selisihJam > 12) {
                continue;
            }

            const abs = Math.abs(selisihJam);

            if (abs < selisihTerdekat) {
                selisihTerdekat = abs;
                terdekat = item;
            }
        }

        if (!terdekat) {
            throw new Error("Prakiraan Kenjeran tidak ditemukan");
        }

        const tingkat = getTingkatNelayan(terdekat);

        return {
            ...lokasi,

            cuacaDesc:
                terdekat.weather_desc || "-",

            tingkat,

            angin:
                terdekat.ws ?? null,

            arahAngin:
                terdekat.wd ?? "-",

            jarakPandang:
                terdekat.vs ?? "-",

            suhu:
                terdekat.t ?? null,

            kelembapan:
                terdekat.hu ?? null,

            waktuLokal:
                terdekat.local_datetime || null,

            weather:
                terdekat.weather ?? null,

            isBuruk:
                isCuacaBuruk(terdekat),

            tidakAdaData: false
        };

    } catch (error) {

        console.error(
            "[Cuaca Kenjeran]",
            error
        );

        return {
            ...LOKASI_CUACA_KENJERAN,
            cuacaDesc: "Data tidak tersedia",
            tingkat: getTingkatNelayan({}),
            angin: null,
            arahAngin: "-",
            jarakPandang: "-",
            suhu: null,
            kelembapan: null,
            waktuLokal: null,
            weather: null,
            isBuruk: false,
            tidakAdaData: true
        };
    }
}

// ===== RENDER PANEL UTAMA =====
function renderPanelNelayan(data) {
    const panel = document.getElementById('cuacaPanelContent');
    if (!panel) return;

    const bahaya = data.find(d => d.isBuruk);

    if (!bahaya) {
        panel.innerHTML = `
            <div style="text-align:center; padding: 8px 0;">
                <div style="font-size: 32px; margin-bottom: 4px;">☀️</div>
                <div style="font-size: 13px; font-weight: 700; color: #00e676; margin-bottom: 2px;">Cuaca Kondusif</div>
                <div style="font-size: 11px; color: var(--text-sub);">Tidak ada cuaca buruk terdeteksi</div>
            </div>
            <div style="
                background: rgba(0, 230, 118, 0.12); border: 1.5 solid #00e676;
                border-radius: 8px; padding: 10px; margin-top: 8px;
                text-align: center;
            ">
                <div style="font-size: 13px; font-weight: 900; color: #00e676;">🟢 AMAN MELAUT</div>
                <div style="font-size: 10px; color: #b9f6ca; margin-top: 2px;">Kondisi cuaca mendukung untuk pelayaran</div>
            </div>`;
        return;
    }

    const t = bahaya.tingkat;
    const selisihMenit = Math.round(Math.abs(bahaya.selisihJam) * 60);
    const keteranganWaktu = bahaya.selisihJam < 0
        ? `${selisihMenit} menit lalu`
        : `${selisihMenit} menit ke depan`;

    panel.innerHTML = `
        <div style="display: flex; gap: 10px; align-items: flex-start;">
            <div style="
                background: ${t.color}; color: white; border-radius: 8px;
                padding: 8px 10px; text-align: center; min-width: 60px;
                flex-shrink: 0; box-shadow: 0 0 15px ${t.color}60;
            ">
                <div style="font-size: 22px;">${t.cuacaIcon}</div>
                <div style="font-size: 8px; font-weight: 900; margin-top: 3px; letter-spacing: 0.5px;">${t.level}</div>
            </div>
            <div style="flex: 1; min-width: 0;">
                <div style="font-size: 13px; font-weight: 700; color: ${t.color}; margin-bottom: 2px;">
                    ${bahaya.cuacaDesc}
                </div>
                <div style="font-size: 10px; color: var(--text-sub);">⏱ ${keteranganWaktu}</div>
                <div style="font-size: 11px; color: #fff; margin-top: 4px;">
                    📍 <b>${bahaya.nama}</b>, ${bahaya.kab}
                </div>
            </div>
        </div>

        <div style="
            background: rgba(255, 255, 255, 0.05); border: 1px solid rgba(255, 255, 255, 0.08); border-radius: 6px; padding: 8px 10px;
            margin-top: 8px; display: grid; grid-template-columns: 1fr 1fr;
            gap: 4px 12px; font-size: 11px; color: #e6edf3;
        ">
            <div>💨 <b style="color:var(--text-sub);">Angin</b></div>
            <div style="font-weight:700; color: ${(bahaya.angin || 0) >= 40 ? '#ff5252' : '#00e5ff'};">
                ${bahaya.angin != null ? bahaya.angin.toFixed(0) + ' km/h ' + bahaya.arahAngin : '-'}
            </div>
            <div>👁️ <b style="color:var(--text-sub);">Pandang</b></div>
            <div style="font-weight:700;">${bahaya.jarakPandang}</div>
            <div>🌡️ <b style="color:var(--text-sub);">Suhu</b></div>
            <div style="font-weight:700;">${bahaya.suhu != null ? bahaya.suhu + '°C' : '-'}</div>
            <div>💧 <b style="color:var(--text-sub);">Lembap</b></div>
            <div style="font-weight:700;">${bahaya.kelembapan != null ? bahaya.kelembapan + '%' : '-'}</div>
        </div>

        <div style="
            background: ${t.bg}; border: 1px solid ${t.color};
            border-radius: 8px; padding: 8px 10px; margin-top: 8px;
            text-align: center;
            ${t.level === 'BAHAYA' ? 'animation: reko-flash 1s ease-in-out infinite;' : ''}
        ">
            <div style="font-size: 13px; font-weight: 900; color: ${t.color};">
                ${t.icon} ${t.label}
            </div>
            <div style="font-size: 10px; color: ${t.color}; margin-top: 2px; opacity:0.9;">
                ${t.pesan}
            </div>
        </div>`;
}

// ===== RENDER DAFTAR SEMUA PELABUHAN =====
function renderDaftarPelabuhan(data) {
    const el = document.getElementById('cuacaListContent');
    const badge = document.getElementById('cuacaCountBadge');
    if (!el) return;

    const bahayaCount = data.filter(d => d.isBuruk).length;
    if (badge) {
        badge.textContent = bahayaCount;
        badge.style.display = bahayaCount > 0 ? 'inline-flex' : 'none';
    }

    if (!data || data.length === 0) {
        el.innerHTML = `<div style="font-size:11px; color:var(--text-sub); text-align:center; padding:8px;">Memuat data...</div>`;
        return;
    }

    el.innerHTML = data.map(item => {
        const t = item.tingkat;
        const anginTxt = item.angin != null ? `${item.angin.toFixed(0)} km/h` : '-';
        return `
        <div class="cuaca-list-item" onclick="focusCuacaItem(${item.lat}, ${item.lon})" style="
            display:flex; align-items:center; gap:6px;
            padding:6px 8px; border-radius:6px; margin-bottom:4px;
            cursor:pointer; background: rgba(255,255,255,0.04);
            border-left:3px solid ${t.color}; border-top:1px solid rgba(255,255,255,0.05); transition:all 0.15s;
        " onmouseover="this.style.background='rgba(0,229,255,0.1)'" onmouseout="this.style.background='rgba(255,255,255,0.04)'">
            <div style="font-size:12px; flex-shrink:0;">${t.icon}</div>
            <div style="flex:1; min-width:0;">
                <div style="font-size:11px; font-weight:700; color:#f0f6fc; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${item.nama}</div>
                <div style="font-size:9px; color:var(--text-sub);">${item.cuacaDesc} · 💨${anginTxt}</div>
            </div>
            <div style="
                background:${t.color}; color:white; font-size:7px; font-weight:900;
                padding:2px 5px; border-radius:3px; white-space:nowrap; flex-shrink:0;
            ">${t.level}</div>
        </div>`;
    }).join('');
}

// ===== RENDER BAR STATUS ATAS =====
function renderStatusBar(data) {
    let bar = document.getElementById('cuacaStatusBar');
    if (!bar) return;

    if (typeof _satAnalysisResults !== 'undefined' && _satAnalysisResults.length > 0) {
        const hasSatAlert = _satAnalysisResults.some(r => r.level === 'waspada' || r.level === 'bahaya');
        if (hasSatAlert) return; // Satelit sudah menampilkan bar peringatan
    }

    const bahayaList = data.filter(d => d.isBuruk);
    const count = bahayaList.length;

    if (count === 0) {
        bar.style.display = 'none';
        return;
    }

    const terparah = bahayaList[0]?.tingkat;
    bar.style.display = 'flex';
    bar.style.background = terparah.level === 'BAHAYA'
        ? 'linear-gradient(135deg, #b71c1c, #d32f2f)'
        : terparah.level === 'WASPADA'
            ? 'linear-gradient(135deg, #e65100, #f57c00)'
            : 'linear-gradient(135deg, #f9a825, #fbc02d)';

    const muteIcon = alarmMuted ? '🔇' : '🔔';
    bar.innerHTML = `
        <div style="display:flex; align-items:center; gap:8px; flex:1;">
            <span style="font-size:16px; ${terparah.level === 'BAHAYA' ? 'animation:reko-flash 0.8s infinite;' : ''}">⚠️</span>
            <span style="font-size:12px; font-weight:700;">
                PERINGATAN CUACA — ${count} Lokasi Terdampak
            </span>
        </div>
        <div style="display:flex; align-items:center; gap:6px;">

            <button id="muteAlarmBtn" onclick="toggleMuteAlarm()" style="
                background:rgba(255,255,255,0.15); border:1px solid rgba(255,255,255,0.3);
                color:white; border-radius:6px; padding:4px 8px; cursor:pointer;
                font-size:11px; font-weight:600; display:flex; align-items:center; gap:4px;
            ">${muteIcon} ${alarmMuted ? 'Unmute' : 'Mute'}</button>
        </div>`;
}

// ===== RENDER CUACA MARKERS DI PETA =====
function renderCuacaMarkersPeta(data) {
    if (cuacaMarkerGroup) cuacaMarkerGroup.clearLayers();
}

// ===== SISTEM AUDIO PERINGATAN (SIRENE MP3 + TTS NARASI) =====

// --- Preload objek Audio sirene ---
const _sirenAudio = {
    dilarang: new Audio('doorbell_waspada.mp3'),
    berbahaya: new Audio('doorbell_waspada.mp3'),
    waspada: new Audio('doorbell_waspada.mp3'),
};
Object.values(_sirenAudio).forEach(a => { a.volume = 0.85; a.preload = 'auto'; });

function getAudioContext() {
    if (!audioCtx) {
        audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    }
    if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => { });
    }
    return audioCtx;
}

function unlockAudio() {
    const ctx = getAudioContext();
    if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => { });
}
window.addEventListener('click', unlockAudio, { passive: true });
window.addEventListener('touchstart', unlockAudio, { passive: true });
window.addEventListener('keydown', unlockAudio, { passive: true });

/**
 * Memutar file sirene MP3 dengan batas durasi maksimal (default 2.5 detik).
 * Mengembalikan Promise yang resolve setelah sirene selesai atau dipotong.
 * @param {'dilarang'|'berbahaya'|'waspada'} level
 * @param {number} maxMs - Durasi batas sirene dalam milidetik (default 2500ms)
 */
function playSireneMp3Limit(level, maxMs = 2500) {
    if (alarmMuted) return Promise.resolve();
    return new Promise((resolve) => {
        const audio = _sirenAudio[level];
        if (!audio) { resolve(); return; }
        try { audio.pause(); audio.currentTime = 0; } catch (e) { }

        let done = false;
        const finish = () => {
            if (done) return;
            done = true;
            audio.removeEventListener('ended', finish);
            audio.removeEventListener('error', finish);
            resolve();
        };

        audio.addEventListener('ended', finish);
        audio.addEventListener('error', finish);
        audio.play().catch(() => { finish(); });

        setTimeout(finish, maxMs);
    });
}

function playSireneMp3(level) {
    return playSireneMp3Limit(level, 2500);
}

function playBeep(freq, duration, count, gap) {
    if (alarmMuted) return;
    const ctx = getAudioContext();
    let startTime = ctx.currentTime;
    for (let i = 0; i < count; i++) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.35, startTime);
        gain.gain.exponentialRampToValueAtTime(0.01, startTime + duration);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(startTime);
        osc.stop(startTime + duration);
        startTime += duration + gap;
    }
}

function playSirene() {
    if (alarmMuted) return;
    const ctx = getAudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(440, ctx.currentTime);
    osc.frequency.linearRampToValueAtTime(880, ctx.currentTime + 1);
    osc.frequency.linearRampToValueAtTime(440, ctx.currentTime + 2);
    osc.frequency.linearRampToValueAtTime(880, ctx.currentTime + 3);
    gain.gain.setValueAtTime(0.25, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 3.5);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(ctx.currentTime);
    osc.stop(ctx.currentTime + 3.5);
}

function getAffectedAreaIndices() {
    const indices = [];
    (cuacaAllData || []).forEach(item => {
        if (item.isBuruk) {
            const idx = DAFTAR_PELABUHAN.findIndex(p => p.nama === item.nama || p.adm4 === item.adm4);
            if (idx !== -1 && !indices.includes(idx)) {
                indices.push(idx);
            }
        }
    });
    return indices;
}

/**
 * Buat teks narasi TTS ringkas TANPA nama wilayah.
 * Contoh: "Perhatian, terjadi cuaca ekstrim, status waspada."
 * @param {string} levelTerparah - 'DILARANG'|'BERBAHAYA'|'WASPADA'
 * @returns {string} Teks narasi
 */
function buatTeksNarasi10Detik(levelTerparah, bahayaItems) {
    if (levelTerparah === 'BAHAYA') {
        return `Perhatian, terjadi cuaca ekstrim, status bahaya.`;
    } else if (levelTerparah === 'WASPADA') {
        return `Perhatian, perhatikan cuaca buruk, status waspada.`;
    } else { // HATI-HATI
        return `Perhatian, perhatikan perubahan cuaca, status hati-hati.`;
    }
}

// ===== TEXT-TO-SPEECH (TTS) BROWSER — VOICE SYNTHESIZER =====
let _selectedTtsVoice = null;
let _ttsVoicesLoaded = false;

function loadBestTtsVoice() {
    if (_ttsVoicesLoaded) return;
    const voices = window.speechSynthesis ? window.speechSynthesis.getVoices() : [];
    if (voices.length === 0) return;
    _ttsVoicesLoaded = true;

    const priority = [
        v => v.name.toLowerCase().includes('google') && v.lang.startsWith('id'),
        v => v.name.toLowerCase().includes('microsoft') && v.lang.startsWith('id'),
        v => v.name.toLowerCase().includes('indonesia'),
        v => v.lang.startsWith('id'),
    ];
    for (const cond of priority) {
        const match = voices.find(cond);
        if (match) {
            _selectedTtsVoice = match;
            console.log(`[TTS Voice] Menggunakan suara: "${match.name}" (${match.lang})`);
            return;
        }
    }
    console.warn('[TTS Voice] Tidak ada suara Bahasa Indonesia ditemukan, menggunakan suara default browser.');
}

if ('speechSynthesis' in window) {
    window.speechSynthesis.addEventListener('voiceschanged', loadBestTtsVoice);
    setTimeout(loadBestTtsVoice, 500);
}

function speakTextTTS(teks, onStartCallback, onEndCallback) {
    if (!('speechSynthesis' in window)) {
        if (typeof onStartCallback === 'function') onStartCallback();
        if (typeof onEndCallback === 'function') onEndCallback();
        return;
    }
    try {
        loadBestTtsVoice();
        window.speechSynthesis.cancel();

        const utterance = new SpeechSynthesisUtterance(teks);
        utterance.lang = 'id-ID';
        utterance.rate = 1.0;     // Kecepatan normal agar pas ~6 detik bicara
        utterance.pitch = 1.0;
        utterance.volume = 1.0;

        if (_selectedTtsVoice) utterance.voice = _selectedTtsVoice;

        let startFired = false;
        utterance.onstart = () => {
            startFired = true;
            if (typeof onStartCallback === 'function') onStartCallback();
        };
        utterance.onend = () => {
            if (typeof onEndCallback === 'function') onEndCallback();
        };
        utterance.onerror = () => {
            if (!startFired && typeof onStartCallback === 'function') onStartCallback();
            if (typeof onEndCallback === 'function') onEndCallback();
        };

        window.speechSynthesis.speak(utterance);

        setTimeout(() => {
            if (!startFired) {
                startFired = true;
                if (typeof onStartCallback === 'function') onStartCallback();
            }
        }, 300);
    } catch (e) {
        if (typeof onStartCallback === 'function') onStartCallback();
        if (typeof onEndCallback === 'function') onEndCallback();
    }
}

/**
 * Urutan audio presisi:
 * MODE NORMAL (isDemo=false) — Total 8 Detik:
 *   T=0.0s : Sirene & Arduino mulai bersamaan
 *   T=3.0s : Sirene selesai (dipotong max 3s)
 *   T=3.2s : TTS Narasi mulai (~4.8s)
 *   T=8.0s : Master Hard-Timer mematikan audio/TTS
 *
 * MODE DEMO (isDemo=true) — Total 5 Detik:
 *   T=0.0s : Sirene & Arduino mulai bersamaan
 *   T=1.0s : Sirene selesai (dipotong max 1s)
 *   T=1.2s : TTS Narasi mulai (~3s)
 *   T=5.0s : Master Hard-Timer mematikan segalanya
 */
window._isAlarmPlaying = false;

function playSireneKemudianNarasi(
    teks,
    sirenLevel,
    arduinoCmd,
    onDone,
    isDemo = false
) {

    // ========================================================
    // CEK MUTE
    // ========================================================

    if (alarmMuted) {
        if (typeof onDone === 'function') {
            onDone();
        }
        return;
    }


    // ========================================================
    // CEGAH DOUBLE BROADCAST
    // ========================================================

    if (window._isAlarmPlaying) {
        console.warn('[Alarm] Broadcast masih berjalan.');

        if (typeof onDone === 'function') {
            onDone();
        }

        return;
    }


    window._isAlarmPlaying = true;

    unlockAudio();


    let finished = false;


    // ========================================================
    // CLEANUP
    // Dipanggil ketika audio/narasi benar-benar selesai
    // ========================================================

    const cleanup = () => {

        if (finished) return;

        finished = true;

        window._isAlarmPlaying = false;


        // ----------------------------------------------------
        // MATIKAN PTT / RELAY
        // ----------------------------------------------------
        // ----------------------------------------------------
        // (DINONAKTIFKAN) Dulu: matikan PTT/relay dengan CUACA,0.
        // Di proyek ini Arduino 2 tidak punya relay, dan CUACA,0
        // berarti "AMAN" sehingga menimpa status BAHAYA setelah 5-10 detik.
        // ----------------------------------------------------
        // if (typeof sendCommandToArduino === 'function') {
        //     console.log('[Arduino] Broadcast selesai → CUACA,0');
        //     sendCommandToArduino('CUACA,0');
        // }


        // ----------------------------------------------------
        // HENTIKAN TTS
        // ----------------------------------------------------

        try {

            if (
                'speechSynthesis' in window
            ) {

                window.speechSynthesis.cancel();
            }

        } catch (e) {
            console.warn(
                '[TTS] Gagal menghentikan TTS:',
                e
            );
        }


        // ----------------------------------------------------
        // CALLBACK
        // ----------------------------------------------------

        if (typeof onDone === 'function') {
            onDone();
        }
    };


    // ========================================================
    // MASTER TIMER
    //
    // Pengaman kalau TTS error / browser tidak memanggil
    // callback onend.
    //
    // Maksimal broadcast 10 detik.
    // ========================================================

    const maxAlarmDuration = isDemo ? 5000 : 10000;

    const masterTimer = setTimeout(() => {

        console.warn(
            `[Alarm] Master timer aktif → CUACA,0 (${maxAlarmDuration} ms)`
        );

        cleanup();

    }, maxAlarmDuration);


    // ========================================================
    // PTT / RELAY ON
    // Dikirim tepat saat broadcast dimulai
    // ========================================================

    if (
        arduinoCmd &&
        typeof sendCommandToArduino === 'function'
    ) {

        console.log(
            `[Arduino] Broadcast mulai → ${arduinoCmd}`
        );

        sendCommandToArduino(arduinoCmd);
    }


    // ========================================================
    // SIRENE
    // ========================================================

    playSireneMp3Limit(
        sirenLevel,
        isDemo ? 1000 : 2500
    )

        .then(() => {

            if (finished) return;


            // ----------------------------------------------------
            // Jeda kecil sebelum TTS
            // ----------------------------------------------------

            setTimeout(() => {

                if (finished) return;


                // ------------------------------------------------
                // TTS
                // ------------------------------------------------

                speakTextTTS(
                    teks,
                    null,
                    () => {

                        console.log(
                            '[TTS] Narasi selesai'
                        );


                        clearTimeout(
                            masterTimer
                        );


                        cleanup();

                    }
                );

            }, 200);

        })

        .catch((error) => {

            console.warn(
                '[Audio] Sirene gagal:',
                error
            );


            // Kalau sirene gagal,
            // tetap lanjutkan narasi.

            speakTextTTS(
                teks,
                null,
                () => {

                    clearTimeout(
                        masterTimer
                    );

                    cleanup();

                }
            );

        });
}

/**
 * Fungsi terpadu: Sirene MP3 + Arduino (T=0) → TTS Narasi (setelah sirene)
 * isDemo=true : sirene 1 detik + TTS ~3 detik = total 5 detik
 * isDemo=false : sirene 3 detik + TTS ~5 detik = total 8 detik (default)
 */
function speakAndBroadcastNotification(
    teks,
    levelNum,
    dataCuaca,
    isDemo = false
) {
    const sirenMap = {
        1: 'waspada',
        2: 'berbahaya',
        3: 'dilarang'
    };

    const sirenLevel = sirenMap[levelNum] || 'waspada';

    // ==========================================
    // DATA CUACA KENJERAN
    // ==========================================

    const suhu = dataCuaca?.suhu ?? '-';
    const kelembapan = dataCuaca?.kelembapan ?? '-';
    const angin = dataCuaca?.angin ?? '-';

    // Alasan untuk LCD baris 2. Kalau data cuaca BMKG tidak ada,
    // pakai alasan dari analisis satelit (alarm ini memang dipicu awan).
    const adaCuaca = dataCuaca && !dataCuaca.tidakAdaData && dataCuaca.cuacaDesc;
    const kondisi = (adaCuaca ? dataCuaca.cuacaDesc : 'Awan konvektif terdeteksi')
        .replace(/,\s*/g, ' ');


    // ==========================================
    // FORMAT DATA UNTUK ARDUINO
    // ==========================================
    const cmdStr =
        `CUACA,${levelNum},${LOKASI_CUACA_KENJERAN.wilayah},${suhu},${kelembapan},${angin},${kondisi}`;

    console.log(
        `[Notification] T=0: Sirene '${sirenLevel}'`
    );

    console.log(
        `[Arduino] Mengirim: ${cmdStr}`
    );

    console.log(
        `[Notification] Mode: ${isDemo ? 'DEMO 5 detik' : 'NORMAL 8 detik'}`
    );

    // ==========================================
    // JALANKAN AUDIO + ARDUINO
    // ==========================================

    playSireneKemudianNarasi(
        teks,
        sirenLevel,
        cmdStr,
        null,
        isDemo
    );
}

function triggerAlarm(levelTerparah) {
    if (alarmMuted) return;

    // EWS sebagai sumber utama: alarm otomatis dari prakiraan cuaca ditahan
    if (typeof ewsSumberUtamaAktif === 'function' && ewsSumberUtamaAktif()) return;

    if (alarmMuted) return;

    if (lastAlarmLevel === levelTerparah) return;

    lastAlarmLevel = levelTerparah;

    const levelNumMap = {
        'BAHAYA': 3,
        'WASPADA': 2,
        'HATI-HATI': 1
    };

    const lvlNum = levelNumMap[levelTerparah];

    if (!lvlNum) return;

    const bahayaItems =
        (cuacaAllData || []).filter(d => d.isBuruk);

    const dataCuaca =
        bahayaItems[0] || cuacaAllData[0];

    const teksWarn =
        buatTeksNarasi10Detik(
            levelTerparah,
            bahayaItems
        );

    speakAndBroadcastNotification(
        teksWarn,
        lvlNum,
        dataCuaca,
        false
    );
}

function toggleMuteAlarm() {
    unlockAudio();
    alarmMuted = !alarmMuted;
    localStorage.setItem('cuacaAlarmMuted', alarmMuted);
    if (!alarmMuted) {
        playBeep(880, 0.15, 1, 0);
    }
    renderStatusBar(cuacaAllData);
}

// ===== FOKUS PETA =====
function focusCuacaItem(lat, lon) {
    map.setView([lat, lon], 10, { animate: true, duration: 0.8 });
}

// ===== TOGGLE LAYER =====
function toggleCuacaMarkers() {
    const chk = document.getElementById('chkCuacaMarker');
    if (!cuacaMarkerGroup) return;
    chk && chk.checked ? cuacaMarkerGroup.addTo(map) : map.removeLayer(cuacaMarkerGroup);
}

function toggleRadiusLayer() {
    const chk = document.getElementById('chkRadius60');
    if (!radiusLayerGroup) return;
    chk && chk.checked ? radiusLayerGroup.addTo(map) : map.removeLayer(radiusLayerGroup);
}

// ===== COLLAPSE PANEL SATELIT =====
function toggleSatPerairanPanel() {
    const content = document.getElementById('satPerairanContent');
    const arrow = document.getElementById('satPerairanArrow');
    if (!content) return;
    if (content.style.display === 'none') {
        content.style.display = 'block';
        if (arrow) arrow.textContent = '▲';
    } else {
        content.style.display = 'none';
        if (arrow) arrow.textContent = '▼';
    }
}

// ===== COLLAPSE PANEL CUACA (LEGACY COMPAT) =====
function toggleCuacaList() {
    toggleSatPerairanPanel();
}

// ===== FUNGSI UPDATE UTAMA =====
async function updateCuacaSystem() {
    const loadingEl = document.getElementById('cuacaLastUpdate');

    if (loadingEl) {
        loadingEl.innerHTML =
            '<span style="color:#888; font-size:9px;">Terakhir diperbarui: 🔄 Memperbarui data...</span>';
    }

    try {
        // Ambil data cuaca khusus Kenjeran dari BMKG
        const data = await fetchCuacaKenjeran();

        // Simpan data terbaru ke variabel global
        cuacaAllData = [data];

        // Update tampilan website
        renderPanelNelayan(cuacaAllData);
        renderCuacaMarkersPeta(cuacaAllData);
        renderStatusBar(cuacaAllData);

        // Cek apakah ada cuaca buruk
        const terparah = cuacaAllData.find(d => d.isBuruk);

        if (terparah) {
            triggerAlarm(terparah.tingkat.level);
        } else {
            lastAlarmLevel = null;
        }

        // Kirim kondisi terbaru ke Arduino tiap pembaruan (tiap 10 menit)
        if (typeof kirimKondisiAsliKeArduino === 'function') {
            kirimKondisiAsliKeArduino();
        }

        // Update waktu terakhir
        if (loadingEl) {
            const now = new Date();

            loadingEl.innerHTML =
                `<span style="color:#555; font-size:9px; font-weight:600;">
                    Terakhir diperbarui:
                    <span style="color:#2e7d32;">
                        ✓ ${now.toLocaleTimeString('id-ID', {
                    hour: '2-digit',
                    minute: '2-digit',
                    timeZone: 'Asia/Jakarta'
                })} WIB
                    </span>
                </span>`;
        }

    } catch (e) {

        console.error("[Cuaca Kenjeran] Gagal update:", e);

        if (loadingEl) {
            loadingEl.innerHTML =
                '<span style="color:#dc3545; font-size:9px;">Terakhir diperbarui: ⚠️ Gagal memuat</span>';
        }
    }
}

// ===== INISIALISASI =====
document.addEventListener('DOMContentLoaded', () => {
    const style = document.createElement('style');
    style.textContent = `
        @keyframes cuaca-pulse {
            0%, 100% { transform: translateY(0) scale(1); }
            50% { transform: translateY(-3px) scale(1.08); }
        }
        @keyframes reko-flash {
            0%, 100% { opacity: 1; }
            50% { opacity: 0.5; }
        }
        .wilmetos-tooltip {
            background: rgba(0, 20, 30, 0.88) !important;
            border: 1px solid #00e5ff !important;
            border-radius: 6px !important;
            box-shadow: 0 0 10px rgba(0,229,255,0.3) !important;
            color: #00e5ff !important;
            padding: 5px 10px !important;
            font-family: 'Segoe UI', sans-serif !important;
        }
        .wilmetos-tooltip::before {
            border-top-color: #00e5ff !important;
        }
    `;
    document.head.appendChild(style);

    initCuacaLayers();
    updateCuacaSystem();
    setInterval(updateCuacaSystem, REFRESH_INTERVAL_MS);

    setInterval(() => {
        if (!alarmMuted && lastAlarmLevel === "BAHAYA") playSireneMp3('dilarang');
    }, 300000);
    setInterval(() => {
        if (!alarmMuted && lastAlarmLevel === "WASPADA") playSireneMp3('berbahaya');
    }, 600000);
});

function renderPelabuhanMarkers() {
    pelabuhanMarkerGroup.clearLayers();
    fetch('pelabuhan_jatim.json')
        .then(r => r.json())
        .then(geo => {
            L.geoJSON(geo, {
                pointToLayer: (f, latlng) => L.marker(latlng, {
                    icon: L.divIcon({
                        html: '<div style="font-size:18px;">⚓</div>',
                        className: '', iconSize: [18, 18], iconAnchor: [9, 9]
                    })
                }),
                onEachFeature: (f, layer) =>
                    layer.bindTooltip(f.properties.name || 'Pelabuhan')
            }).addTo(pelabuhanMarkerGroup);
        })
        .catch(err => console.error('[Pelabuhan] Gagal memuat:', err));
}

function togglePelabuhanLayer() {
    const chk = document.getElementById('chkPelabuhanIkan');
    if (!pelabuhanMarkerGroup) return;
    chk && chk.checked ? pelabuhanMarkerGroup.addTo(map) : map.removeLayer(pelabuhanMarkerGroup);
}