"""
SERVER BRIDGING WEB -> ARDUINO
Sistem Peringatan Dini Cuaca Nelayan

Fungsi:
- Membuka koneksi Serial Arduino SATU KALI saat server mulai.
- Menerima perintah dari website melalui HTTP.
- Meneruskan command ke Arduino tanpa menahan koneksi 10 detik.
- Koneksi Serial tetap terbuka selama server berjalan.

Format command:
    CUACA,0
    CUACA,1
    CUACA,2
    CUACA,3

Contoh:
    http://127.0.0.1:5000/trigger?cmd=CUACA%2C2
"""

import sys
import io
import json
import time
import serial
import serial.tools.list_ports
import re
import urllib.request

from http.server import HTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs

# ============================================================
# KONFIGURASI
# ============================================================

PORT_HTTP = 5000
BAUD_RATE = 9600

arduino_serial = None
arduino_port = None

# Proxy cuaca BMKG (browser tidak bisa memanggil BMKG langsung karena CORS)
BMKG_URL = "https://api.bmkg.go.id/publik/prakiraan-cuaca?adm4="
CACHE_DETIK = 60
cache_cuaca = {}

# JSON peringatan dini (EWS) dari server BMKG Maritim.
# Format isi: {"kategori": 0-3, "keterangan": "teks peringatan"}
EWS_URL = "https://marine-weather.info/sarana/json/info_ews.json"
EWS_CACHE_DETIK = 30
EWS_HOST_DIIZINKAN = "marine-weather.info"     # hanya domain BMKG yang boleh diambil
cache_ews = {}

# ============================================================
# DETEKSI PORT ARDUINO
# ============================================================

def deteksi_port_arduino():
    ports = serial.tools.list_ports.comports()

    keywords = [
        "arduino",
        "ch340",
        "cp210",
        "ftdi",
        "atmega",
        "usb serial"
    ]

    for p in ports:
        desc = (
            (p.description or "") +
            " " +
            (p.manufacturer or "")
        ).lower()

        if any(k in desc for k in keywords):
            return p.device

    return ports[0].device if ports else None


# ============================================================
# HUBUNGKAN ARDUINO
# ============================================================

def hubungkan_arduino():
    global arduino_serial
    global arduino_port

    arduino_port = deteksi_port_arduino()

    if not arduino_port:
        print("[Server] ERROR: Arduino tidak ditemukan.")
        return False

    try:
        print(f"[Server] Menghubungkan ke Arduino di {arduino_port}...")

        arduino_serial = serial.Serial(
            arduino_port,
            BAUD_RATE,
            timeout=1
        )

        # Saat COM dibuka, Arduino bisa melakukan auto-reset.
        print("[Server] Menunggu Arduino siap...")
        time.sleep(2.0)

        # Bersihkan data startup yang mungkin masih ada.
        arduino_serial.reset_input_buffer()

        print("[Server] Arduino TERHUBUNG dan SIAP.")
        return True

    except serial.SerialException as e:
        print(f"[Server] GAGAL menghubungkan Arduino: {e}")
        arduino_serial = None
        return False


# ============================================================
# KIRIM COMMAND KE ARDUINO
# ============================================================

def kirim_ke_arduino(cmd_string):
    global arduino_serial

    if not cmd_string:
        return False

    cmd_string = cmd_string.strip()

    if not cmd_string.endswith("\n"):
        cmd_string += "\n"

    # Kalau koneksi belum ada, coba sambungkan.
    if arduino_serial is None or not arduino_serial.is_open:
        print("[Server] Koneksi Arduino belum tersedia. Mencoba reconnect...")

        if not hubungkan_arduino():
            return False

    try:
        print(f"[Server] → Arduino: {cmd_string.strip()}")

        arduino_serial.write(cmd_string.encode("utf-8"))
        arduino_serial.flush()

        return True

    except serial.SerialException as e:
        print(f"[Server] ERROR saat mengirim ke Arduino: {e}")

        try:
            arduino_serial.close()
        except Exception:
            pass

        arduino_serial = None

        return False

# ============================================================
# PROXY CUACA BMKG
# ============================================================

def ambil_cuaca_bmkg(adm4):
    """Ambil prakiraan cuaca BMKG lewat Python (bebas CORS).
    Hasil disimpan sebentar (CACHE_DETIK) agar BMKG tidak dibebani."""

    sekarang = time.time()
    tersimpan = cache_cuaca.get(adm4)

    if tersimpan and (sekarang - tersimpan[0]) < CACHE_DETIK:
        return True, tersimpan[1]

    try:
        req = urllib.request.Request(
            BMKG_URL + adm4,
            headers={"User-Agent": "Mozilla/5.0 (Sistem Peringatan Dini)"}
        )

        with urllib.request.urlopen(req, timeout=15) as resp:
            isi = resp.read()

        json.loads(isi)          # pastikan benar-benar JSON

        cache_cuaca[adm4] = (sekarang, isi)
        return True, isi

    except Exception as e:
        print(f"[Server] Gagal ambil cuaca BMKG: {e}")
        return False, json.dumps({"error": str(e)}).encode("utf-8")

def url_ews_valid(url):
    """Hanya izinkan https dan domain BMKG (cegah server dipakai sebagai proxy bebas)."""
    try:
        u = urlparse(url)
    except Exception:
        return False

    host = (u.hostname or "").lower()

    return (
        u.scheme == "https"
        and (host == EWS_HOST_DIIZINKAN or host.endswith("." + EWS_HOST_DIIZINKAN))
    )


def normalisasi_ews(mentah):
    """Validasi isi JSON EWS. Mengembalikan dict bersih atau melempar ValueError."""
    data = json.loads(mentah)

    if not isinstance(data, dict):
        raise ValueError("JSON EWS bukan object")

    try:
        kategori = int(data.get("kategori"))
    except (TypeError, ValueError):
        raise ValueError("field 'kategori' tidak ada / bukan angka")

    if kategori < 0 or kategori > 3:
        raise ValueError(f"kategori {kategori} di luar rentang 0-3")

    keterangan = str(data.get("keterangan") or "").strip()

    return {"kategori": kategori, "keterangan": keterangan}


def ambil_ews(url=EWS_URL):
    """Ambil JSON EWS lewat Python (bebas CORS), cache singkat.
    Mengembalikan (sukses, bytes_json)."""

    sekarang = time.time()
    tersimpan = cache_ews.get(url)

    if tersimpan and (sekarang - tersimpan[0]) < EWS_CACHE_DETIK:
        return True, tersimpan[1]

    try:
        req = urllib.request.Request(
            url,
            headers={"User-Agent": "Mozilla/5.0 (Sistem Peringatan Dini)"}
        )

        with urllib.request.urlopen(req, timeout=15) as resp:
            mentah = resp.read()

        ews = normalisasi_ews(mentah)
        ews["sumber"] = url
        ews["diambil"] = time.strftime("%Y-%m-%dT%H:%M:%S%z")

        isi = json.dumps(ews, ensure_ascii=False).encode("utf-8")

        cache_ews[url] = (sekarang, isi)
        return True, isi

    except Exception as e:
        print(f"[Server] Gagal ambil EWS: {e}")
        return False, json.dumps({"error": str(e)}).encode("utf-8")
    
# ============================================================
# HTTP HANDLER
# ============================================================

class ArduinoHTTPHandler(BaseHTTPRequestHandler):

    def _send_cors_headers(self):
        self.send_header(
            "Access-Control-Allow-Origin",
            "*"
        )

        self.send_header(
            "Access-Control-Allow-Methods",
            "GET, OPTIONS"
        )

        self.send_header(
            "Access-Control-Allow-Headers",
            "*"
        )

    def do_OPTIONS(self):
        self.send_response(200)

        self._send_cors_headers()

        self.end_headers()

    def do_GET(self):

        parsed = urlparse(self.path)
        params = parse_qs(parsed.query)

        if parsed.path == "/ews":

            url = params.get("url", [EWS_URL])[0]

            if not url_ews_valid(url):

                self.send_response(400)
                self._send_cors_headers()
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(
                    b'{"error": "url harus https dan berdomain marine-weather.info"}'
                )
                return

            sukses, isi = ambil_ews(url)

            self.send_response(200 if sukses else 502)
            self._send_cors_headers()
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(isi)
            return
        # ====================================================
        # STATUS
        # ====================================================

        if parsed.path == "/status":

            online = (
                arduino_serial is not None
                and arduino_serial.is_open
            )

            response = {
                "status": "online" if online else "offline",
                "arduino_port": arduino_port
            }

            self.send_response(200)

            self._send_cors_headers()

            self.send_header(
                "Content-Type",
                "application/json"
            )

            self.end_headers()

            self.wfile.write(
                json.dumps(response).encode("utf-8")
            )

            return

        # ====================================================
        # TRIGGER
        # ====================================================

        if parsed.path == "/trigger":

            cmd = params.get(
                "cmd",
                ["CUACA,0"]
            )[0]

            sukses = kirim_ke_arduino(cmd)

            self.send_response(
                200 if sukses else 500
            )

            self._send_cors_headers()

            self.send_header(
                "Content-Type",
                "application/json"
            )

            self.end_headers()

            response = {
                "status": "ok" if sukses else "error",
                "cmd": cmd
            }

            self.wfile.write(
                json.dumps(response).encode("utf-8")
            )

            return

        # ====================================================
        # CUACA (PROXY BMKG)
        # ====================================================

        if parsed.path == "/cuaca":

            adm4 = params.get("adm4", [""])[0]

            # Hanya angka dan titik (mis. 35.07.30.2001)
            if not re.fullmatch(r"[0-9.]{5,20}", adm4):

                self.send_response(400)
                self._send_cors_headers()
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(b'{"error": "adm4 tidak valid"}')
                return

            sukses, isi = ambil_cuaca_bmkg(adm4)

            self.send_response(200 if sukses else 502)
            self._send_cors_headers()
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(isi)
            return

        # ====================================================
        # 404
        # ====================================================

        self.send_response(404)
        self.end_headers()

    def log_message(self, format, *args):
        print(f"[Web Request] {args[0]}")

# ============================================================
# SERVER
# ============================================================

def run_server():

    global arduino_serial

    print("=" * 60)
    print("[SERVER] SERVER WEB-TO-ARDUINO AKTIF!")
    print("[SERVER] Mendengarkan: http://localhost:5000")
    print("=" * 60)

    # Hubungkan Arduino SEKALI saat server mulai.
    if not hubungkan_arduino():

        print(
            "[SERVER] WARNING: Arduino belum terhubung."
        )

        print(
            "[SERVER] Server tetap berjalan dan akan mencoba reconnect."
        )

    server_address = (
        "127.0.0.1",
        PORT_HTTP
    )

    httpd = HTTPServer(
        server_address,
        ArduinoHTTPHandler
    )

    print(
        f"[SERVER] Arduino: {arduino_port or 'Tidak terdeteksi'}"
    )

    print(
        "[SERVER] Tekan Ctrl+C untuk menghentikan server."
    )

    print("=" * 60)

    try:

        httpd.serve_forever()

    except KeyboardInterrupt:

        print("\n[SERVER] Server dihentikan.")

    finally:

        httpd.server_close()

        if (
            arduino_serial is not None
            and arduino_serial.is_open
        ):
            arduino_serial.close()

            print(
                "[SERVER] Arduino ditutup."
            )


# ============================================================
# MAIN
# ============================================================

if __name__ == "__main__":
    run_server()