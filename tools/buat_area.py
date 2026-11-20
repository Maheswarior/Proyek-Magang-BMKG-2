import json
from pathlib import Path
from shapely.geometry import shape, box, mapping

BASE = Path(__file__).resolve().parent.parent     

FILE_SUMBER = BASE / "wilmetos.json"
FILE_HASIL  = BASE / "tools" / "kenjeran_area_baru.js"

# ======== BAGIAN YANG BOLEH KAMU UBAH ========
FILE_SUMBER   = "wilmetos.json"
ID_SUMBER     = "P.O.30"                         # polygon BMKG yang dipotong
KOTAK         = (112.85, -8.50, 112.95, -8.40)   # (barat, selatan, timur, utara)
NAMA_PERAIRAN = "Perairan Pujiharjo"
ID_BARU       = "PUJIHARJO"
FILE_HASIL    = "kenjeran_area_baru.js"
LUAS_KENJERAN = 0.00588                          # pembanding (derajat persegi)
# =============================================

# 1) Baca data BMKG dan ambil polygon sumber
data = json.load(open(FILE_SUMBER, encoding="utf-8"))
sumber = next((f for f in data["features"]
               if f["properties"]["ID_MAR"] == ID_SUMBER), None)
if sumber is None:
    raise SystemExit(f"ID {ID_SUMBER} tidak ditemukan di {FILE_SUMBER}")

poligon = shape(sumber["geometry"])
if not poligon.is_valid:
    poligon = poligon.buffer(0)                  # perbaiki polygon yang 'rusak'

# 2) Potong dengan kotak
hasil = poligon.intersection(box(*KOTAK))
if hasil.is_empty:
    raise SystemExit("Kotak tidak menyentuh polygon, geser angka KOTAK.")

# 3) Pastikan hasilnya satu Polygon (satelit_analysis.js butuh tipe Polygon)
if hasil.geom_type == "Polygon":
    bagian = [hasil]
else:
    bagian = [p for p in hasil.geoms if p.geom_type == "Polygon"]
hasil = max(bagian, key=lambda p: p.area)

# 4) Sederhanakan sedikit agar file kecil
hasil = hasil.simplify(0.0002)

# 5) Bungkus sebagai Feature seperti format KENJERAN_AREA
area = {
    "type": "Feature",
    "properties": {"ID_MAR": ID_BARU, "perairan": NAMA_PERAIRAN},
    "geometry": json.loads(json.dumps(mapping(hasil))),
}

def bulat(c):                                    # bulatkan koordinat ke 5 desimal
    if isinstance(c[0], (int, float)):
        return [round(c[0], 5), round(c[1], 5)]
    return [bulat(x) for x in c]
area["geometry"]["coordinates"] = bulat(area["geometry"]["coordinates"])

# 6) Tulis sebagai file JavaScript
with open(FILE_HASIL, "w", encoding="utf-8") as f:
    f.write("const KENJERAN_AREA = " + json.dumps(area, ensure_ascii=False, indent=4) + ";\n")

# 7) Ringkasan
c = hasil.centroid
print(f"Selesai  : {NAMA_PERAIRAN} ({ID_BARU})")
print(f"Luas     : {hasil.area:.5f} deg2  ({hasil.area/LUAS_KENJERAN:.1f}x Kenjeran)")
print(f"Titik    : {len(hasil.exterior.coords)}")
print(f"Pusat    : [{c.y:.4f}, {c.x:.4f}]   <- untuk center peta di main.js")
print(f"Tersimpan: {FILE_HASIL}")