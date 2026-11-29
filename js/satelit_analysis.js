// ============================================================
// ============================================================

// ===== KOORDINAT BATAS GAMBAR SATELIT EH =====
const SAT_BOUNDS = {
    north: 20.0,
    south: -20.0,
    west: 90.0,
    east: 150.0,
};
const SAT_LON_SPAN = SAT_BOUNDS.east - SAT_BOUNDS.west;   // 60 derajat
const SAT_LAT_SPAN = SAT_BOUNDS.north - SAT_BOUNDS.south; // 40 derajat

// ===== THRESHOLD PIXEL (ANALISIS WARNA RGB CITRA EH) =====

function classifyPixel(r, g, b, a) {
    if (a < 30) return 'transparent';

    // ----- MERAH / PINK (BAHAYA): merah pekat, merah terang, atau magenta/pink inti awan -----
    if (r >= 180 && g < 80 && b < 100) return 'merah';
    if (r >= 180 && g <= 110 && b <= 110 && (g - b) < 40 && (r - g) >= 100) return 'merah';
    if (r >= 160 && g < 60 && b >= 100) return 'merah';
    if (r >= 230 && g >= 220 && b >= 160 && b < 230) return 'merah';

    // ----- KUNING / ORANYE / PEACH (WASPADA) -----
    if (r >= 200 && g >= 80 && g < 200 && b < 80) return 'kuning';
    if (r >= 160 && g >= 60 && g < 140 && b < 60) return 'kuning';
    if (r >= 210 && g >= 140 && g < 210 && b < 60) return 'kuning';
    if (r >= 180 && g >= 180 && b < 100) return 'kuning';
    if (r >= 220 && g >= 140 && r > g && g > b && (r - b) >= 40) return 'kuning';

    // ----- HIJAU (HATI-HATI): termasuk hijau kekuningan / lime selama kanal hijau dominan -----
    if (g >= 120 && g > r && g > b) return 'hijau';

    // ----- BIRU (AWAN SEDANG): kanal biru dominan -----
    if (b >= 100 && r < 100 && b >= g) return 'biru';

    return 'aman';
}

// ===== KONVERSI KOORDINAT GEO → PIXEL GAMBAR =====
function geoToPixel(lat, lon, imgW, imgH) {
    const px = ((lon - SAT_BOUNDS.west) / SAT_LON_SPAN) * imgW;
    const py = ((SAT_BOUNDS.north - lat) / SAT_LAT_SPAN) * imgH;
    return { x: Math.round(px), y: Math.round(py) };
}

// ===== POINT-IN-POLYGON (RAY CASTING) =====
function pointInPolygon(px, py, polyPixels) {
    let inside = false;
    const n = polyPixels.length;
    for (let i = 0, j = n - 1; i < n; j = i++) {
        const xi = polyPixels[i].x, yi = polyPixels[i].y;
        const xj = polyPixels[j].x, yj = polyPixels[j].y;
        const intersect = ((yi > py) !== (yj > py)) &&
            (px < (xj - xi) * (py - yi) / (yj - yi) + xi);
        if (intersect) inside = !inside;
    }
    return inside;
}

// ===== KONVERSI RING KOORDINAT GEO → ARRAY PIXEL =====
function ringToPixels(ring, imgW, imgH) {
    return ring.map(([lon, lat]) => geoToPixel(lat, lon, imgW, imgH));
}

// ===== ANALISIS SATU FEATURE WILMETOS =====
function analyzeFeature(feature, imageData, imgW, imgH) {
    const geom = feature.geometry;
    const prop = feature.properties || {};
    const namaPerairan = prop.perairan || prop.PERAIRAN || 'Wilayah Perairan';
    const idMar = prop.ID_MAR || '';

    let rings = [];
    if (geom.type === 'Polygon') {
        rings = [geom.coordinates[0]]; // Hanya outer ring
    } else if (geom.type === 'MultiPolygon') {
        rings = geom.coordinates.map(poly => poly[0]);
    } else {
        return null;
    }

    let totalPixel = 0;
    let merahPixel = 0;
    let kuningPixel = 0;
    let hijauPixel = 0;
    let biruPixel = 0;

    for (const ring of rings) {
        const polyPx = ringToPixels(ring, imgW, imgH);

        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (const p of polyPx) {
            if (p.x < minX) minX = p.x;
            if (p.x > maxX) maxX = p.x;
            if (p.y < minY) minY = p.y;
            if (p.y > maxY) maxY = p.y;
        }

        minX = Math.max(0, minX);
        maxX = Math.min(imgW - 1, maxX);
        minY = Math.max(0, minY);
        maxY = Math.min(imgH - 1, maxY);

        const step = 2;
        for (let py = minY; py <= maxY; py += step) {
            for (let px = minX; px <= maxX; px += step) {
                if (!pointInPolygon(px, py, polyPx)) continue;

                totalPixel++; // Hitung semua pixel sebagai 100% luas wilayah

                const idx = (py * imgW + px) * 4;
                const r = imageData.data[idx];
                const g = imageData.data[idx + 1];
                const b = imageData.data[idx + 2];
                const a = imageData.data[idx + 3];

                const cls = classifyPixel(r, g, b, a);

                if (cls === 'merah' || cls === 'bahaya') merahPixel++;
                else if (cls === 'kuning' || cls === 'waspada') kuningPixel++;
                else if (cls === 'hijau') hijauPixel++;
                else if (cls === 'biru') biruPixel++;
            }
        }
    }

    if (totalPixel === 0) {
        return {
            namaPerairan, idMar,
            total: 0, merah: 0, kuning: 0, hijau: 0, biru: 0,
            pctMerah: 0, pctKuning: 0, pctHijau: 0, pctBiru: 0,
            hatiHati: 0, waspada: 0, bahaya: 0, pctHatiHati: 0, pctWaspada: 0, pctBahaya: 0,
            level: 'aman',
        };
    }

    const pctMerah = (merahPixel / totalPixel) * 100;
    const pctKuning = (kuningPixel / totalPixel) * 100;
    const pctHijau = (hijauPixel / totalPixel) * 100;
    const pctBiru = (biruPixel / totalPixel) * 100;

    const pctBahaya = pctMerah;
    const pctWaspada = pctKuning;
    const pctHatiHati = pctHijau;

    let level = 'aman';
    if (pctBahaya > 0.1) level = 'bahaya';
    else if (pctWaspada > 0.5) level = 'waspada';
    else if (pctHatiHati > 1.0) level = 'hati-hati';

    return {
        namaPerairan, idMar, total: totalPixel,
        merah: merahPixel, kuning: kuningPixel, hijau: hijauPixel, biru: biruPixel,
        pctMerah, pctKuning, pctHijau, pctBiru,
        hatiHati: hijauPixel, waspada: kuningPixel, bahaya: merahPixel,
        pctHatiHati, pctWaspada, pctBahaya, level
    };
}

// ===== STATE ANALISIS SATELIT =====
let _satAnalysisResults = [];
let _satAnalysisRunning = false;
let _satCanvas = null;
let _satCtx = null;
let _lastAlarmLevelSat = null;
let _wilmetosAlertLayerGroup = null;

// ===== LOAD GAMBAR SATELIT KE CANVAS OFFSCREEN =====
// ============================================================
// LOAD GAMBAR SATELIT LANGSUNG KE CANVAS
// Tanpa fetch(), supaya lebih sederhana dan menghindari
// masalah Failed to fetch
function loadSatImageToCanvas(imageUrl) {
    return new Promise(async (resolve, reject) => {

        try {
            console.log('[SatAnalysis] Mengambil gambar:', imageUrl);

            const response = await fetch(
                imageUrl + '?t=' + Date.now(),
                {
                    cache: 'no-store'
                }
            );

            if (!response.ok) {
                throw new Error(
                    `HTTP ${response.status} saat mengambil ${imageUrl}`
                );
            }

            const blob = await response.blob();

            console.log(
                '[SatAnalysis] Gambar berhasil diambil:',
                blob.type,
                blob.size,
                'bytes'
            );

            const blobUrl = URL.createObjectURL(blob);

            const img = new Image();

            img.onload = () => {

                try {

                    if (!_satCanvas) {
                        _satCanvas = document.createElement('canvas');

                        _satCtx = _satCanvas.getContext('2d', {
                            willReadFrequently: true
                        });
                    }

                    _satCanvas.width =
                        img.naturalWidth || img.width;

                    _satCanvas.height =
                        img.naturalHeight || img.height;

                    _satCtx.clearRect(
                        0,
                        0,
                        _satCanvas.width,
                        _satCanvas.height
                    );

                    _satCtx.drawImage(
                        img,
                        0,
                        0
                    );

                    URL.revokeObjectURL(blobUrl);

                    console.log(
                        `[SatAnalysis] Gambar berhasil dimuat ke canvas: ${_satCanvas.width} x ${_satCanvas.height}`
                    );

                    resolve({
                        ctx: _satCtx,
                        w: _satCanvas.width,
                        h: _satCanvas.height
                    });

                } catch (err) {

                    URL.revokeObjectURL(blobUrl);

                    reject(
                        new Error(
                            'Gagal menggambar gambar satelit ke canvas: ' +
                            err.message
                        )
                    );
                }
            };

            img.onerror = () => {

                URL.revokeObjectURL(blobUrl);

                reject(
                    new Error(
                        'Gagal membaca blob gambar satelit.'
                    )
                );
            };

            // Gunakan Blob URL agar canvas tetap origin-clean
            img.src = blobUrl;

        } catch (err) {

            console.error(
                '[SatAnalysis] Gagal mengambil gambar:',
                err
            );

            reject(err);
        }
    });
}

// ===== JALANKAN ANALISIS SEMUA WILMETOS =====
async function runSatelliteAnalysis() {
    if (_satAnalysisRunning) return;

    if (typeof KENJERAN_AREA === 'undefined') {
        console.warn('[SatAnalysis] Data area Kenjeran belum tersedia.');
        return;
    }

    _satAnalysisRunning = true;

    console.log(
        '[SatAnalysis] Memulai analisis pixel citra satelit EH...'
    );

    try {
        const { ctx, w, h } =
            await loadSatImageToCanvas('EH_latest.png');

        const imageData =
            ctx.getImageData(0, 0, w, h);

        const results = [];

        const res = analyzeFeature(
            KENJERAN_AREA,
            imageData,
            w,
            h
        );

        if (res) {
            results.push({
                ...res,
                feature: KENJERAN_AREA
            });
        }

        _satAnalysisResults = results;

        console.log(
            `[SatAnalysis] Selesai. ${results.length} wilayah dianalisis.`
        );

        renderSatAnalysisPanel(results);
        renderWilmotosAlerts(results);
        (window.triggerSatAlarm || triggerSatAlarm)(results);

    } catch (e) {
        console.error('[SatAnalysis] Error:', e.message);
        const panel = document.getElementById('satPerairanContent');
        if (panel) {
            panel.innerHTML = `<div style="font-size:11px; color:#ff5252; padding:10px; text-align:center;">⚠️ Gagal membaca pixel gambar satelit.<br><span style="font-size:9px; color:#888;">Pastikan file EH_latest.png ada dan server lokal berjalan (CORS).</span></div>`;
        }
    } finally {
        _satAnalysisRunning = false;
    }
}

// ===== HELPER: INFO LEVEL =====
function getSatLevelInfo(level) {
    if (level === 'bahaya') return {
        label: 'BAHAYA', icon: '🔴', color: '#ff1744', textColor: '#ffffff',
        bg: 'rgba(255,23,68,0.15)', borderColor: '#ff1744', suhu: '< -69°C',
    };
    if (level === 'waspada') return {
        label: 'WASPADA', icon: '🟠', color: '#ff9800', textColor: '#ffffff',
        bg: 'rgba(255,152,0,0.13)', borderColor: '#ff9800', suhu: '-41 s.d. -69°C',
    };
    if (level === 'hati-hati') return {
        label: 'HATI-HATI', icon: '🟡', color: '#ffc107', textColor: '#000000',
        bg: 'rgba(255,193,7,0.13)', borderColor: '#ffc107', suhu: '-35 s.d. -41°C',
    };
    return {
        label: 'AMAN', icon: '🟢', color: '#00e676', textColor: '#ffffff',
        bg: 'rgba(0,230,118,0.08)', borderColor: '#00e676', suhu: '> -35°C',
    };
}

// ===== RENDER PANEL SIDEBAR (STATUS PERAIRAN SATELIT) =====
function renderSatAnalysisPanel(results) {
    const panel = document.getElementById('satPerairanContent');
    const badge = document.getElementById('satPerairanBadge');
    if (!panel) return;

    const alertCount = results.filter(r => r.level !== 'aman').length;
    if (badge) {
        badge.textContent = alertCount;
        badge.style.display = alertCount > 0 ? 'inline-flex' : 'none';
    }

    if (results.length === 0) {
        panel.innerHTML = `<div style="font-size:11px; color:var(--text-sub); text-align:center; padding:12px;">🔄 Menunggu data analisis...</div>`;
        return;
    }

    const sorted = [...results].sort((a, b) => {
        const order = { bahaya: 0, waspada: 1, 'hati-hati': 2, aman: 3 };
        return (order[a.level] ?? 9) - (order[b.level] ?? 9);
    });

    const bahayaList = sorted.filter(r => r.level === 'bahaya');
    const waspadaList = sorted.filter(r => r.level === 'waspada');
    const hatiHatiList = sorted.filter(r => r.level === 'hati-hati');

    let summaryHtml = '';
    if (bahayaList.length === 0 && waspadaList.length === 0 && hatiHatiList.length === 0) {
        summaryHtml = `
        <div style="text-align:center; padding:10px 0 6px;">
            <div style="font-size:28px; margin-bottom:4px;">☁️</div>
            <div style="font-size:12px; font-weight:700; color:#00e676;">Langit Bersih</div>
            <div style="font-size:10px; color:var(--text-sub); margin-top:2px;">Tidak ada awan konvektif terdeteksi</div>
        </div>`;
    } else {
        const top = bahayaList[0] || waspadaList[0] || hatiHatiList[0];
        const info = getSatLevelInfo(top.level);
        summaryHtml = `
        <div style="background:${info.bg}; border:1px solid ${info.borderColor}; border-radius:8px; padding:8px 10px; margin-bottom:8px; display:flex; gap:10px; align-items:center;">
            <div style="font-size:24px;">${info.icon}</div>
            <div>
                <div style="font-size:12px; font-weight:800; color:${info.color};">${info.label} — ${alertCount} Perairan Terdampak</div>
                <div style="font-size:10px; color:var(--text-sub); margin-top:2px;">Ada awan konvektif aktif di ${alertCount} wilayah kerja</div>
            </div>
        </div>`;
    }

    const itemsHtml = sorted.map(r => {
        const info = getSatLevelInfo(r.level);
        const pctBVal = r.pctBahaya || 0;
        const pctWVal = r.pctWaspada || 0;
        const pctHVal = r.pctHatiHati ?? r.pctHijau ?? 0;
        const pctB = pctBVal.toFixed(1);
        const pctW = pctWVal.toFixed(1);
        const pctH = pctHVal.toFixed(1);

        const barParts = [];
        if (pctBVal > 0) barParts.push(`🔴${pctB}%`);
        if (pctWVal > 0) barParts.push(`🟠${pctW}%`);
        if (pctHVal > 0) barParts.push(`🟡${pctH}%`);

        const barHtml = (r.level !== 'aman') ? `
            <div style="margin-top:3px; display:flex; gap:3px; align-items:center;">
                ${pctBVal > 0 ? `<div style="height:4px; width:${Math.min(pctBVal * 5, 60)}px; background:#ff1744; border-radius:2px; flex-shrink:0;"></div>` : ''}
                ${pctWVal > 0 ? `<div style="height:4px; width:${Math.min(pctWVal * 2, 60)}px; background:#ff9800; border-radius:2px; flex-shrink:0;"></div>` : ''}
                ${pctHVal > 0 ? `<div style="height:4px; width:${Math.min(pctHVal * 2, 60)}px; background:#ffc107; border-radius:2px; flex-shrink:0;"></div>` : ''}
                <span style="font-size:9px; color:var(--text-sub); margin-left:3px;">
                    ${barParts.join(' ')}
                </span>
            </div>` : '';

        return `
        <div class="sat-perairan-item" onclick="focusSatItem('${r.idMar}')" style="
            display:flex; align-items:center; gap:6px;
            padding:5px 8px; border-radius:6px; margin-bottom:3px;
            cursor:pointer; background:rgba(255,255,255,0.03);
            border-left:3px solid ${info.borderColor};
            border-top:1px solid rgba(255,255,255,0.04);
            transition:background 0.15s;
        " onmouseover="this.style.background='rgba(0,229,255,0.07)'" onmouseout="this.style.background='rgba(255,255,255,0.03)'">
            <div style="font-size:11px; flex-shrink:0;">${info.icon}</div>
            <div style="flex:1; min-width:0;">
                <div style="font-size:10px; font-weight:700; color:#f0f6fc; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${r.namaPerairan}</div>
                <div style="font-size:9px; color:var(--text-sub);">${r.idMar}</div>
                ${barHtml}
            </div>
            <div style="
                background:${info.color}; color:${info.textColor}; font-size:7px; font-weight:900;
                padding:2px 5px; border-radius:3px; white-space:nowrap; flex-shrink:0;
            ">${info.label}</div>
        </div>`;
    }).join('');

    panel.innerHTML = summaryHtml + itemsHtml;
}

function renderWilmotosAlerts(results) {
    if (!_wilmetosAlertLayerGroup) {
        _wilmetosAlertLayerGroup = L.layerGroup().addTo(map);
    }

    _wilmetosAlertLayerGroup.clearLayers();

    if (typeof KENJERAN_AREA === 'undefined') {
        console.warn('[SatAnalysis] KENJERAN_AREA belum tersedia.');
        return;
    }

    // Cari hasil analisis untuk area Kenjeran
    const r = results.find(item =>
        item.idMar === 'PUJIHARJO'
    );

    const info = r
        ? getSatLevelInfo(r.level)
        : getSatLevelInfo('aman');

    // ========================================================
    // GAMBAR BATAS AREA KENJERAN
    // ========================================================

    const layer = L.geoJSON(KENJERAN_AREA, {

        style: function () {

            if (!r) {
                return {
                    color: '#00e5ff',
                    weight: 2,
                    dashArray: '6,4',
                    fillColor: '#00bcd4',
                    fillOpacity: 0.10,
                    opacity: 0.9
                };
            }

            if (r.level === 'bahaya') {
                return {
                    color: '#ff1744',
                    weight: 3,
                    fillColor: '#ff1744',
                    fillOpacity: 0.25,
                    opacity: 1
                };
            }

            if (r.level === 'waspada') {
                return {
                    color: '#ff9800',
                    weight: 2.5,
                    dashArray: '4,3',
                    fillColor: '#ff9800',
                    fillOpacity: 0.18,
                    opacity: 1
                };
            }

            if (r.level === 'hati-hati') {
                return {
                    color: '#ffc107',
                    weight: 2.5,
                    dashArray: '4,3',
                    fillColor: '#ffc107',
                    fillOpacity: 0.16,
                    opacity: 1
                };
            }

            return {
                color: '#00e5ff',
                weight: 2,
                dashArray: '6,4',
                fillColor: '#00bcd4',
                fillOpacity: 0.10,
                opacity: 0.9
            };
        },

        onEachFeature: function (feature, layer) {

            const namaPerairan =
                feature.properties?.perairan ||
                'Perairan Pujiharjo';

            if (!r) {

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

                return;
            }

            const pctB =
                (r.pctBahaya || 0).toFixed(1);

            const pctW =
                (r.pctWaspada || 0).toFixed(1);

            const pctH =
                (r.pctHatiHati ?? r.pctHijau ?? 0).toFixed(1);

            layer.bindTooltip(
                `<div style="
                    font-family:'Segoe UI',sans-serif;
                    font-size:11px;
                ">
                    <b style="color:${info.color};">
                        ${info.icon} ${namaPerairan}
                    </b>

                    <br>

                    <span style="font-size:10px;">
                        Status: <b>${info.label}</b>
                    </span>

                    <br>

                    <span style="font-size:9px;color:#aaa;">
                        🔴 Bahaya: ${pctB}% |
                        🟠 Waspada: ${pctW}% |
                        🟡 Hati-hati: ${pctH}%
                    </span>
                </div>`,
                {
                    sticky: true,
                    className: 'wilmetos-alert-tooltip',
                    opacity: 0.97
                }
            );

            layer.bindPopup(`
                <div style="
                    font-family:'Segoe UI',sans-serif;
                    min-width:240px;
                ">

                    <div style="
                        background:${info.color};
                        color:${info.textColor};
                        padding:8px;
                        border-radius:5px;
                        font-weight:800;
                        font-size:13px;
                    ">
                        ${info.icon} ${info.label}
                    </div>

                    <div style="
                        margin-top:8px;
                        font-size:12px;
                    ">
                        <b>${namaPerairan}</b>
                    </div>

                    <div style="
                        margin-top:8px;
                        font-size:11px;
                    ">
                        🔴 Area bahaya:
                        <b>${pctB}%</b>
                        <br>

                        🟠 Area waspada:
                        <b>${pctW}%</b>
                        <br>

                        🟡 Area hati-hati:
                        <b>${pctH}%</b>
                    </div>

                    <div style="
                        margin-top:8px;
                        font-size:9px;
                        color:#888;
                        text-align:center;
                    ">
                        Analisis Pixel Citra Satelit EH
                    </div>

                </div>
            `);
        }

    }).addTo(_wilmetosAlertLayerGroup);


    // ========================================================
    // LABEL STATUS DI TENGAH AREA KENJERAN
    // ========================================================

    if (r && r.level !== 'aman') {

        const ring =
            KENJERAN_AREA.geometry.coordinates[0];

        let lat = 0;
        let lon = 0;

        ring.forEach(([lng, latitude]) => {
            lon += lng;
            lat += latitude;
        });

        lat /= ring.length;
        lon /= ring.length;

        const labelIcon = L.divIcon({

            className: '',

            html: `
                <div style="
                    background:${info.bg};
                    border:1.5px solid ${info.borderColor};
                    color:${info.color};
                    border-radius:8px;
                    padding:5px 9px;
                    font-family:'Segoe UI',sans-serif;
                    font-size:10px;
                    font-weight:800;
                    white-space:nowrap;
                    box-shadow:0 2px 10px rgba(0,0,0,0.5);
                    text-align:center;
                ">

                    <div>
                        🌊 PERAIRAN PUJIHARJO
                    </div>

                    <div style="
                        font-size:11px;
                        margin-top:2px;
                    ">
                        ${info.icon} ${info.label}
                    </div>

                </div>
            `,

            iconAnchor: [80, 25]

        });

        L.marker(
            [lat, lon],
            {
                icon: labelIcon,
                interactive: false
            }
        ).addTo(_wilmetosAlertLayerGroup);
    }
}

// ===== FOKUS PETA KE WILAYAH BERDASARKAN ID =====
function focusSatItem(idMar) {

    if (typeof KENJERAN_AREA === 'undefined') {
        console.warn('[SatAnalysis] KENJERAN_AREA belum tersedia.');
        return;
    }

    if (idMar !== 'PUJIHARJO') {
        return;
    }

    const layer = L.geoJSON(KENJERAN_AREA);

    const bounds = layer.getBounds();

    map.fitBounds(bounds, {
        padding: [50, 50],
        maxZoom: 11,
        animate: true,
        duration: 0.9
    });
}

// ===== TRIGGER ALARM AUDIO BERBASIS ANALISIS SATELIT =====
function triggerSatAlarm(results) {
    const bahayaItems = results.filter(r => r.level === 'bahaya');
    const waspadaItems = results.filter(r => r.level === 'waspada');
    const hatiHatiItems = results.filter(r => r.level === 'hati-hati');

    const isDemo = (typeof _isDemoActive !== 'undefined' && _isDemoActive);
    const triggerBahaya = bahayaItems.some(r => r.pctBahaya > 5);
    const triggerWaspada = waspadaItems.some(r => r.pctWaspada > 20);
    const triggerHatiHati = hatiHatiItems.some(r =>
        isDemo || (r.pctHatiHati ?? r.pctHijau ?? 0) > 5 || r.pctWaspada > 20
    );

    let levelTerparah = null;
    if (triggerBahaya) levelTerparah = 'BAHAYA';
    else if (triggerWaspada) levelTerparah = 'WASPADA';
    else if (triggerHatiHati) levelTerparah = 'HATI-HATI';

    renderSatStatusBar(results, bahayaItems, waspadaItems, hatiHatiItems);

    if (!levelTerparah) {
        _lastAlarmLevelSat = null;
        return;
    }

    // EWS sebagai sumber utama: alarm otomatis dari analisis satelit ditahan (demo tetap jalan)
    if (!isDemo && typeof ewsSumberUtamaAktif === 'function' && ewsSumberUtamaAktif()) return;

    if (_lastAlarmLevelSat === levelTerparah) return;
    _lastAlarmLevelSat = levelTerparah;

    const profilDemo = isDemo ? (DEMO_PROFIL[DEMO_LEVEL] || DEMO_PROFIL[2]) : null;

    // Teks suara (TTS)
    let teksTTS;
    if (isDemo) {
        teksTTS = profilDemo.tts;
    } else if (levelTerparah === 'BAHAYA') {
        teksTTS = 'Perhatian, terjadi cuaca ekstrim, status bahaya.';
    } else if (levelTerparah === 'WASPADA') {
        teksTTS = 'Perhatian, perhatikan cuaca buruk, status waspada.';
    } else {
        teksTTS = 'Perhatian, perhatikan perubahan cuaca, status hati-hati.';
    }

    const levelNumMap = { 'BAHAYA': 3, 'WASPADA': 2, 'HATI-HATI': 1 };
    const lvlNum = isDemo ? DEMO_LEVEL : levelNumMap[levelTerparah];

    const dataCuaca = isDemo
        ? profilDemo.cuaca
        : ((typeof cuacaAllData !== 'undefined' && cuacaAllData[0]) || null);

    if (typeof speakAndBroadcastNotification === 'function') {
        speakAndBroadcastNotification(teksTTS, lvlNum, dataCuaca, isDemo);
    }
}


// ===== RENDER STATUS BAR ATAS (OVERRIDE DARI CUACA.JS) =====
function renderSatStatusBar(results, bahayaItems, waspadaItems, hatiHatiItems = []) {
    const bar = document.getElementById('cuacaStatusBar');
    if (!bar) return;

    const isDemo = (typeof _isDemoActive !== 'undefined' && _isDemoActive);
    const triggerBahaya = bahayaItems.some(r => r.pctBahaya > 5);
    const triggerWaspada = waspadaItems.some(r => r.pctWaspada > 20);
    const triggerHatiHati = hatiHatiItems.some(r =>
        isDemo || (r.pctHatiHati ?? r.pctHijau ?? 0) > 5 || r.pctWaspada > 20
    );

    if (!triggerBahaya && !triggerWaspada && !triggerHatiHati) {
        return;
    }

    const levelTerparah = triggerBahaya ? 'BAHAYA'
        : triggerWaspada ? 'WASPADA' : 'HATI-HATI';
    const count = triggerBahaya ? bahayaItems.length
        : triggerWaspada ? waspadaItems.length : hatiHatiItems.length;
    const muteIcon = (typeof alarmMuted !== 'undefined' && alarmMuted) ? '🔇' : '🔔';

    bar.style.display = 'flex';
    bar.style.background = triggerBahaya
        ? 'linear-gradient(135deg, #b71c1c, #d32f2f)'
        : triggerWaspada
            ? 'linear-gradient(135deg, #e65100, #f57c00)'
            : 'linear-gradient(135deg, #d97706, #f59e0b)';

    bar.innerHTML = `
        <div style="display:flex; align-items:center; gap:8px; flex:1;">
            <span style="font-size:16px; ${triggerBahaya ? 'animation:reko-flash 0.8s infinite;' : ''}">🛰️</span>
            <span style="font-size:12px; font-weight:700;">
                PERINGATAN AWAN — ${count} Perairan Terdampak (${levelTerparah})
            </span>
        </div>
        <div style="display:flex; align-items:center; gap:6px;">

            <button id="muteAlarmBtn" onclick="toggleMuteAlarm && toggleMuteAlarm()" style="
                background:rgba(255,255,255,0.15); border:1px solid rgba(255,255,255,0.3);
                color:white; border-radius:6px; padding:4px 8px; cursor:pointer;
                font-size:11px; font-weight:600; display:flex; align-items:center; gap:4px;
            ">${muteIcon} ${(typeof alarmMuted !== 'undefined' && alarmMuted) ? 'Unmute' : 'Mute'}</button>
        </div>`;
}

// ===== INISIALISASI & JADWAL ANALISIS =====
document.addEventListener('DOMContentLoaded', () => {
    const style = document.createElement('style');
    style.textContent = `
        .sat-wilmetos-label {
            transition: opacity 0.3s;
            min-width: 80px;
            max-width: 140px;
        }
        .sat-label-bahaya {
            animation: sat-label-pulse 1.5s ease-in-out infinite;
        }
        @keyframes sat-label-pulse {
            0%, 100% { box-shadow: 0 0 0 0 rgba(255,23,68,0.4); }
            50% { box-shadow: 0 0 0 8px rgba(255,23,68,0); }
        }
        .wilmetos-alert-tooltip {
            background: rgba(0, 10, 20, 0.92) !important;
            border: 1px solid rgba(255,120,0,0.6) !important;
            border-radius: 8px !important;
            color: #fff !important;
            font-family: 'Segoe UI', sans-serif !important;
            padding: 6px 10px !important;
        }
        .sat-perairan-item:hover {
            background: rgba(0,229,255,0.08) !important;
        }
        #satPerairanContent::-webkit-scrollbar { width: 3px; }
        #satPerairanContent::-webkit-scrollbar-track { background: rgba(0,0,0,0.2); }
        #satPerairanContent::-webkit-scrollbar-thumb { background: rgba(0,229,255,0.3); border-radius:2px; }
        
        /* Modal Riwayat Peringatan */
        #satRiwayatModal {
            position: fixed; top:0; left:0; width:100vw; height:100vh;
            background: rgba(3,7,18,0.80); backdrop-filter:blur(8px);
            z-index: 10001; display:none; align-items:center; justify-content:center;
        }
        #satRiwayatModal.active { display:flex; }
        .sat-riwayat-card {
            background: rgba(11,19,41,0.96);
            border: 1px solid rgba(0,229,255,0.35);
            border-radius: 14px; width: 92%; max-width: 720px;
            max-height: 80vh; display:flex; flex-direction:column;
            box-shadow: 0 20px 60px rgba(0,0,0,0.8), 0 0 20px rgba(0,229,255,0.15);
            color: #f0f6fc; overflow: hidden;
            animation: modal-fade 0.25s ease-out;
        }
        @keyframes modal-fade {
            from { opacity:0; transform:scale(0.95); }
            to   { opacity:1; transform:scale(1); }
        }
        .sat-riwayat-body { overflow-y:auto; flex:1; padding:10px 16px 16px; }
        .sat-riwayat-body::-webkit-scrollbar { width:4px; }
        .sat-riwayat-body::-webkit-scrollbar-thumb { background:rgba(0,229,255,0.3); border-radius:2px; }
        
        /* Demo mode badge */
        .demo-mode-badge {
            position: fixed; bottom: 70px; right: 15px;
            background: linear-gradient(135deg, #7b2ff7, #a855f7);
            color: white; border-radius: 20px; padding: 5px 12px;
            font-size: 11px; font-weight: 800; z-index: 1002;
            box-shadow: 0 0 15px rgba(123,47,247,0.5);
            animation: reko-flash 1.5s ease-in-out infinite;
            border: 1px solid rgba(168,85,247,0.5);
            letter-spacing: 0.5px;
        }
    `;
    document.head.appendChild(style);

    // Analisis awal saat halaman pertama dibuka (beri waktu 3.5 detik untuk load)
    // Analisis berikutnya akan dipicu otomatis oleh refreshSatelitImage() di satelit.js
    // setiap kali gambar satelit baru berhasil diunduh dan dimuat.
    setTimeout(runSatelliteAnalysis, 3500);
});

// ============================================================
// ===== SISTEM RIWAYAT PERINGATAN =====
// ============================================================

const RIWAYAT_KEY = 'sat_peringatan_riwayat';
const RIWAYAT_MAX = 200;

function simpanRiwayatPeringatan(results) {
    const alertResults = results.filter(r => r.level !== 'aman');
    if (alertResults.length === 0) return;

    let riwayat = [];
    try {
        riwayat = JSON.parse(localStorage.getItem(RIWAYAT_KEY) || '[]');
    } catch (e) { riwayat = []; }

    const now = new Date();
    const entry = {
        waktu: now.toISOString(),
        waktu_lokal: now.toLocaleString('id-ID', {
            day: '2-digit', month: 'short', year: 'numeric',
            hour: '2-digit', minute: '2-digit', second: '2-digit',
            timeZoneName: 'short'
        }),
        sat_time: window.METADATA_SAT_DATA?.sat_time || null,
        peringatan: alertResults.map(r => ({
            id_mar: r.idMar,
            nama_perairan: r.namaPerairan,
            level: r.level,
            pct_bahaya: parseFloat(r.pctBahaya.toFixed(2)),
            pct_waspada: parseFloat(r.pctWaspada.toFixed(2)),
            pct_hati_hati: parseFloat((r.pctHatiHati ?? r.pctHijau ?? 0).toFixed(2)),
            total_pixel: r.total,
        })),
        ringkasan: {
            jumlah_bahaya: alertResults.filter(r => r.level === 'bahaya').length,
            jumlah_waspada: alertResults.filter(r => r.level === 'waspada').length,
            jumlah_hati_hati: alertResults.filter(r => r.level === 'hati-hati').length,
        }
    };

    riwayat.unshift(entry); // tambah di awal (terbaru dulu)
    if (riwayat.length > RIWAYAT_MAX) riwayat = riwayat.slice(0, RIWAYAT_MAX);

    try {
        localStorage.setItem(RIWAYAT_KEY, JSON.stringify(riwayat));
    } catch (e) {
        console.warn('[Riwayat] Gagal simpan ke localStorage:', e.message);
    }
}

function tampilkanModalRiwayat() {
    let riwayat = [];
    try {
        riwayat = JSON.parse(localStorage.getItem(RIWAYAT_KEY) || '[]');
    } catch (e) { riwayat = []; }

    const modal = document.getElementById('satRiwayatModal');
    if (!modal) return;

    const body = modal.querySelector('.sat-riwayat-body');
    if (!body) return;

    if (riwayat.length === 0) {
        body.innerHTML = `
        <div style="text-align:center; padding:30px; color:var(--text-sub);">
            <div style="font-size:36px; margin-bottom:10px;">📭</div>
            <div style="font-size:13px;">Belum ada riwayat peringatan tersimpan.</div>
            <div style="font-size:11px; margin-top:5px;">Riwayat disimpan otomatis saat ada awan konvektif terdeteksi.</div>
        </div>`;
    } else {
        body.innerHTML = riwayat.map((entry, idx) => {
            const levelMax = entry.ringkasan.jumlah_bahaya > 0
                ? 'bahaya'
                : entry.ringkasan.jumlah_waspada > 0
                    ? 'waspada'
                    : 'hati-hati';
            const info = getSatLevelInfo(levelMax);
            const peringatanHtml = entry.peringatan.map(p => {
                const pi = getSatLevelInfo(p.level);
                return `<div style="display:flex; justify-content:space-between; align-items:center;
                    padding:4px 8px; background:${pi.bg}; border-radius:5px; margin-bottom:3px;
                    border-left:3px solid ${pi.borderColor}; font-size:10px;">
                    <span style="font-weight:700; color:${pi.color};">${pi.icon} ${p.nama_perairan}</span>
                    <span style="color:#aaa;">${p.id_mar}</span>
                    <div style="text-align:right;">
                        ${p.pct_bahaya > 0 ? `<span style="color:#ff1744;">🔴${p.pct_bahaya}%</span> ` : ''}
                        ${p.pct_waspada > 0.5 ? `<span style="color:#ff9800;">🟠${p.pct_waspada}%</span> ` : ''}
                        ${(p.pct_hati_hati || 0) > 0 ? `<span style="color:#ffc107;">🟡${p.pct_hati_hati}%</span>` : ''}
                    </div>
                </div>`;
            }).join('');

            return `
            <div style="margin-bottom:12px; border:1px solid rgba(255,255,255,0.07);
                border-radius:10px; overflow:hidden;">
                <div style="background:${info.bg}; border-bottom:1px solid ${info.borderColor}30;
                    padding:8px 12px; display:flex; align-items:center; justify-content:space-between;">
                    <div style="font-size:12px; font-weight:800; color:${info.color};">
                        ${info.icon} ${info.label}
                        — ${entry.peringatan.length} Perairan
                    </div>
                    <div style="font-size:10px; color:var(--text-sub);">${entry.waktu_lokal}</div>
                </div>
                <div style="padding:8px 12px;">${peringatanHtml}</div>
            </div>`;
        }).join('');
    }

    modal.classList.add('active');
}

function tutupModalRiwayat() {
    const modal = document.getElementById('satRiwayatModal');
    if (modal) modal.classList.remove('active');
}

function downloadRiwayatJSON() {
    let riwayat = [];
    try {
        riwayat = JSON.parse(localStorage.getItem(RIWAYAT_KEY) || '[]');
    } catch (e) { riwayat = []; }

    const now = new Date();
    const exportData = {
        ekspor_pada: now.toISOString(),
        sistem: 'BMKG Jatim - Analisis Pixel Citra Satelit EH',
        total_entri: riwayat.length,
        riwayat_peringatan: riwayat,
    };

    const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `riwayat_peringatan_${now.toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}

function hapusRiwayat() {
    if (!confirm('Hapus semua riwayat peringatan? Tindakan ini tidak dapat dibatalkan.')) return;
    localStorage.removeItem(RIWAYAT_KEY);
    tampilkanModalRiwayat(); // Refresh modal
}

const _origTriggerSatAlarm = triggerSatAlarm;
window.triggerSatAlarm = function (results) {
    simpanRiwayatPeringatan(results);
    _origTriggerSatAlarm(results);
};

// ============================================================
// ===== MODE DEMO (SIMULASI DATA CLOUD PIXEL) =====
// ============================================================

let _isDemoMode = false;
let _isDemoActive = false; // Flag global: demo sedang berjalan (untuk memperpendek TTS)
let _demoTimer = null;

// ===== PENGATURAN DEMO =====
// Level yang ditampilkan saat tombol Mode Demo Alarm ditekan:
//   1 = HATI-HATI, 2 = WASPADA, 3 = BAHAYA
const DEMO_LEVEL = 2;

const DEMO_PROFIL = {
    1: {
        namaLevel: 'HATI-HATI',
        level: 'hati-hati', pctBahaya: 2.0, pctWaspada: 30.0,     // hasil satelit tiruan
        tts: 'Hati-hati, perhatikan perubahan cuaca.',      // SUARA
        cuaca: {
            suhu: 27, kelembapan: 88, angin: 22,
            cuacaDesc: 'Hujan ringan disertai angin', tidakAdaData: false
        }
    },
    2: {
        namaLevel: 'WASPADA',
        level: 'waspada', pctBahaya: 18.5, pctWaspada: 41.2,
        tts: 'Waspada, perhatikan cuaca buruk.',
        cuaca: {
            suhu: 27, kelembapan: 92, angin: 45,
            cuacaDesc: 'Hujan lebat disertai angin kencang', tidakAdaData: false
        }
    },
    3: {
        namaLevel: 'BAHAYA',
        level: 'bahaya', pctBahaya: 35.0, pctWaspada: 60.0,
        tts: 'Bahaya, terjadi cuaca ekstrim.',
        cuaca: {
            suhu: 26, kelembapan: 95, angin: 60,
            cuacaDesc: 'Hujan petir disertai angin kencang', tidakAdaData: false
        }
    }
};

// Satu skenario demo: 1 lokasi BAHAYA untuk menampilkan pengumuman 5 detik
const _DEMO_SCENARIOS = [
    {
        label: 'Demo: BAHAYA — Perairan Pujiharjo',
        desc: 'Simulasi kondisi bahaya pada Perairan Pujiharjo',
        data: [
            {
                idMar: 'PUJIHARJO',
                level: 'bahaya',
                pctBahaya: 18.5,
                pctWaspada: 41.2
            }
        ]
    }
];
let _demoScenarioIdx = 0;

function aktivasiDemoMode() {
    _isDemoMode = true;
    _isDemoActive = true;
    _demoScenarioIdx = 0;

    let badge = document.getElementById('demoBadge');
    if (!badge) {
        badge = document.createElement('div');
        badge.id = 'demoBadge';
        badge.className = 'demo-mode-badge';
        badge.innerHTML = '🎭 MODE DEMO';
        document.body.appendChild(badge);
    }
    badge.style.display = 'block';

    jalankanDemoSkenario();
}

function jalankanDemoSkenario() {
    if (!_isDemoMode) return;

    const skenario = _DEMO_SCENARIOS[_demoScenarioIdx];

    if (!skenario) {
        nonaktifkanDemoMode();
        return;
    }

    console.log('====================================');
    console.log('[DEMO] BAHAYA PERAIRAN PUJIHARJO');
    console.log('====================================');

    // Pastikan area Kenjeran tersedia
    if (typeof KENJERAN_AREA === 'undefined') {
        console.error('[DEMO] KENJERAN_AREA tidak ditemukan.');
        alert('Data area Kenjeran belum tersedia.');
        return;
    }

    // ============================================
    // DATA SIMULASI
    // ============================================

    const profil = DEMO_PROFIL[DEMO_LEVEL] || DEMO_PROFIL[1];

    const mockResult = {
        namaPerairan: 'Perairan Pujiharjo',
        idMar: 'PUJIHARJO',
        feature: KENJERAN_AREA,

        total: 5000,

        waspada: Math.round(profil.pctWaspada * 50),
        bahaya: Math.round(profil.pctBahaya * 50),

        pctWaspada: profil.pctWaspada,
        pctBahaya: profil.pctBahaya,

        level: profil.level
    };

    const mockResults = [mockResult];

    console.log('[DEMO] Hasil simulasi:', mockResult);

    // Simpan sebagai hasil analisis sementara
    _satAnalysisResults = mockResults;

    // ============================================
    // WAKTU ANALISIS
    // ============================================

    const timeEl = document.getElementById('satAnalysisTime');

    if (timeEl) {
        const now = new Date();

        timeEl.textContent =
            '🎭 Demo ' +
            now.toLocaleTimeString('id-ID', {
                hour: '2-digit',
                minute: '2-digit'
            });
    }

    // ============================================
    // TAMPILKAN PANEL
    // ============================================

    renderSatAnalysisPanel(mockResults);

    // ============================================
    // TAMPILKAN AREA KENJERAN
    // ============================================

    renderWilmotosAlerts(mockResults);

    // ============================================
    // TRIGGER ALARM
    // ============================================

    triggerSatAlarm(mockResults);

    // ============================================
    // BADGE DEMO
    // ============================================

    const panel = document.getElementById('satPerairanContent');

    if (panel) {

        const infoDiv = document.createElement('div');

        infoDiv.style.cssText = `
            background:rgba(123,47,247,0.15);
            border:1px solid rgba(168,85,247,0.4);
            border-radius:7px;
            padding:8px 10px;
            margin-bottom:8px;
            font-size:10px;
            color:#c084fc;
            font-weight:600;
        `;

        infoDiv.innerHTML = `
            🎭 Demo: ${profil.namaLevel} — Perairan Pujiharjo
            <br>
            <span style="opacity:0.7;font-weight:400;">
                Simulasi kondisi ${profil.namaLevel.toLowerCase()}
            </span>
        `;

        panel.insertBefore(infoDiv, panel.firstChild);
    }

    console.log('[DEMO] Peta Kenjeran harus berubah menjadi BAHAYA.');
    console.log('[DEMO] Audio web harus berbunyi.');
    console.log('[DEMO] Arduino menerima status BAHAYA.');

    _demoScenarioIdx++;

    // Demo selesai setelah beberapa detik
    _demoTimer = setTimeout(nonaktifkanDemoMode, 10000);
}

// Setelah demo, kirim kondisi cuaca yang SEBENARNYA ke Arduino
function kirimKondisiAsliKeArduino() {
    if (typeof sendCommandToArduino !== 'function') return;
    if (typeof _isDemoActive !== 'undefined' && _isDemoActive) return;   // jangan menimpa demo

    const c = (typeof cuacaAllData !== 'undefined' && cuacaAllData[0]) || null;
    const adaCuaca = !!(c && !c.tidakAdaData);

    const peta = { AMAN: 0, 'HATI-HATI': 1, WASPADA: 2, BAHAYA: 3 };
    let level = adaCuaca ? (peta[c.tingkat?.level] ?? 0) : 0;
    let alasan = adaCuaca
        ? (level === 0 ? 'Cuaca aman untuk melaut' : (c.cuacaDesc || 'Waspadai cuaca buruk'))
        : '';

    // EWS sebagai sumber utama: kirim status dari EWS saja
    if (typeof ewsSumberUtamaAktif === 'function' && ewsSumberUtamaAktif()) {
        if (typeof kirimStatusEwsKeArduino === 'function') kirimStatusEwsKeArduino();
        return;
    }

    // Gabungkan dengan analisis satelit: ambil yang lebih parah
    const levelSat = _lastAlarmLevelSat === 'BAHAYA' ? 3
        : _lastAlarmLevelSat === 'WASPADA' ? 2
            : _lastAlarmLevelSat === 'HATI-HATI' ? 1 : 0;
    if (levelSat > level) { level = levelSat; alasan = 'Awan konvektif terdeteksi'; }

    // Gabungkan dengan peringatan dini EWS BMKG (JSON link luar, js/ews.js): ambil yang lebih parah
    const ews = (typeof getEwsUntukArduino === 'function') ? getEwsUntukArduino() : null;
    if (ews && ews.level > level) { level = ews.level; alasan = ews.alasan; }
    if (ews && level === 0 && !alasan) alasan = 'Cuaca aman untuk melaut';

    if (!adaCuaca && levelSat === 0 && !ews) return;   // tidak ada data nyata: jangan mengarang

    const angin = adaCuaca ? (c.angin ?? '-') : '-';
    sendCommandToArduino(`CUACA,${level},${alasan.replace(/,\s*/g, ' ')},${angin},-`);
}

function nonaktifkanDemoMode() {
    _isDemoMode = false;
    _isDemoActive = false;
    if (_demoTimer) { clearTimeout(_demoTimer); _demoTimer = null; }

    const badge = document.getElementById('demoBadge');
    if (badge) badge.style.display = 'none';

    _lastAlarmLevelSat = null;
    _satAnalysisResults = [];

    // Kembalikan Arduino ke kondisi cuaca yang sebenarnya
    kirimKondisiAsliKeArduino();

    console.log('[Demo] Mode demo selesai. Menjalankan analisis real...');
    runSatelliteAnalysis();
}

window.aktivasiDemoMode = aktivasiDemoMode;
window.nonaktifkanDemoMode = nonaktifkanDemoMode;
window.tampilkanModalRiwayat = tampilkanModalRiwayat;
window.tutupModalRiwayat = tutupModalRiwayat;
window.downloadRiwayatJSON = downloadRiwayatJSON;
window.hapusRiwayat = hapusRiwayat;
window.focusSatItem = focusSatItem;

