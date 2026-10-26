// ============================================================
// AREA MONITORING PERAIRAN KENJERAN
// Prototype pengembangan sistem monitoring nelayan
// Sumber geometri: GeoJSON yang dibuat melalui geojson.io
// ============================================================

const KENJERAN_AREA = {
    type: "Feature",
    properties: {
        ID_MAR: "KENJERAN",
        perairan: "Perairan Kenjeran"
    },
    geometry: {
        type: "Polygon",
        coordinates: [
            [
                [112.7779179, -7.2077012],
                [112.8052946, -7.249258],
                [112.8910531, -7.179231],
                [112.8646659, -7.162868],
                [112.843886, -7.165486],
                [112.781546, -7.160250],
                [112.7779179, -7.2077012]
            ]
        ]
    }
};