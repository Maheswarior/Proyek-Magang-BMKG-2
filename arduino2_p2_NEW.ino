#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <SoftwareSerial.h>

// =====================================================
// LCD 16x2 (I2C)
// =====================================================
LiquidCrystal_I2C lcd(0x27, 16, 2);

// =====================================================
// KOMUNIKASI DARI ARDUINO 1
// =====================================================
// Arduino 2: D3 = RX, D4 = TX
SoftwareSerial arduino1(3, 4);

// =====================================================
// PIN INDIKATOR
// =====================================================
#define LED_KUNING  5
#define LED_ORANGE 6
#define LED_MERAH  7
#define BUZZER     8

#define BAUD_ARDUINO1 9600

// =====================================================
// PENGATURAN WAKTU (boleh diubah)
// =====================================================
// LED menyala selama ini sejak pesan terakhir. Update datang tiap
// 10 menit, jadi diberi toleransi 2 menit agar LED tidak padam
// sebentar sebelum pesan berikutnya masuk.
#define MASA_AKTIF_MS      (12UL * 60UL * 1000UL)

#define JEDA_SCROLL_MS     350UL   // kecepatan teks berjalan
#define JEDA_AWAL_SCROLL   1500UL  // teks diam sebentar sebelum berjalan
#define JEDA_KEDIP_MS      500UL   // kedip LED kuning saat data lama
#define JARAK_ULANG_SCROLL 4       // spasi kosong antara akhir dan awal teks

// =====================================================
// POLA BUZZER (boleh diubah)
// =====================================================
// Dibedakan lewat RITME dan LAMA supaya mudah dikenali telinga:
//   HATI-HATI  : 1 bip pendek                  (sekitar 0,2 detik)
//   WASPADA   : 3 bip sedang, ada jeda        (sekitar 1,5 detik)
//   BAHAYA : bip cepat beruntun terus      (sekitar 4 detik)
struct PolaBuzzer {
  unsigned int frekuensi;  // Hz (berpengaruh pada buzzer pasif)
  unsigned int nyalaMs;    // lama tiap bip
  unsigned int matiMs;     // jeda antar bip
  byte jumlah;             // banyaknya bip
};

const PolaBuzzer POLA_HATI  = {1000, 200,   0,  1};
const PolaBuzzer POLA_WASPADA   = {1500, 300, 250,  3};
const PolaBuzzer POLA_BAHAYA = {2000, 100, 100, 20};

const PolaBuzzer* polaAktif = NULL;
byte bipKe = 0;
bool bipNyala = false;
unsigned long bipBerikutnya = 0;

// =====================================================
// KEADAAN SISTEM
// =====================================================
enum Keadaan { BELUM_ADA_DATA, AKTIF, KADALUARSA };
Keadaan keadaan = BELUM_ADA_DATA;

unsigned long aktifSampai = 0;     // batas waktu LED/status berlaku
unsigned long kedipTerakhir = 0;
bool kedipNyala = false;

// Teks baris 2 (bisa berjalan jika lebih dari 16 karakter)
char teksBaris2[64];
int  panjangTeks = 0;
int  posisiScroll = 0;
unsigned long scrollBerikutnya = 0;

// Buffer baris pesan dari Arduino 1
char barisMasuk[96];
int  panjangBaris = 0;

// =====================================================
// SETUP
// =====================================================
void setup() {

  Serial.begin(9600);
  arduino1.begin(BAUD_ARDUINO1);

  pinMode(LED_KUNING, OUTPUT);
  pinMode(LED_ORANGE, OUTPUT);
  pinMode(LED_MERAH, OUTPUT);
  pinMode(BUZZER, OUTPUT);

  matikanSemuaLED();
  noTone(BUZZER);

  lcd.init();
  lcd.backlight();

  tampilkanDuaBaris("SISTEM CUACA", "Menunggu data");

  Serial.println(F("[ARDUINO 2] RECEIVER READY"));
}

// =====================================================
// LOOP (tanpa delay, semua berbasis waktu)
// =====================================================
void loop() {

  bacaDariArduino1();
  perbaruiKeadaan();
  perbaruiScroll();
  perbaruiBuzzer();
}

// =====================================================
// BACA PESAN PER BARIS
// =====================================================
void bacaDariArduino1() {

  while (arduino1.available() > 0) {

    char c = arduino1.read();

    if (c == '\n' || c == '\r') {

      if (panjangBaris > 0) {
        barisMasuk[panjangBaris] = '\0';
        prosesPesan(barisMasuk);
        panjangBaris = 0;
      }

    } else if (c >= 32 && c <= 126) {

      // Karakter di luar ASCII dibuang (LCD tidak bisa menampilkannya)
      if (panjangBaris < (int)sizeof(barisMasuk) - 1) {
        barisMasuk[panjangBaris++] = c;
      }
    }
  }
}

// =====================================================
// PROSES PESAN
// =====================================================
// Format baru  : CUACA,<level>,<alasan>,<angin>,<gelombang>
//   contoh     : CUACA,2,Hujan lebat disertai petir,45,2.0
// Format lama  : CUACA,<level>,<lokasi>,<suhu>,<lembap>,<angin>,<kondisi>
// Minimal      : CUACA,0  atau  CUACA,<level>,<apa saja>
void prosesPesan(char* pesan) {

  Serial.print(F("[ARDUINO 2] Data diterima: "));
  Serial.println(pesan);

  if (strncmp(pesan, "CUACA,", 6) != 0) {
    Serial.println(F("[ERROR] Format tidak valid."));
    return;
  }

  // Pecah berdasarkan koma (koma diganti '\0' langsung di buffer)
  char* f[8];
  int n = 0;
  f[n++] = pesan;
  for (char* p = pesan; *p != '\0' && n < 8; p++) {
    if (*p == ',') {
      *p = '\0';
      f[n++] = p + 1;
    }
  }

  if (n < 2 || f[1][0] < '0' || f[1][0] > '9') {
    Serial.println(F("[ERROR] Level tidak valid."));
    return;
  }

  int level = atoi(f[1]);
  if (level < 0 || level > 3) {
    Serial.println(F("[ERROR] Level di luar 0-3."));
    return;
  }

  const char* alasan = "";
  const char* angin = "-";

  if (n == 5) {
    // Format baru
    alasan = f[2];
    angin  = f[3];
  } else if (n >= 7) {
    // Format lama dari web
    alasan = f[6];
    angin  = f[5];
  }
  // selain itu (format minimal): alasan kosong -> pakai teks bawaan

  Serial.print(F("Level   : "));
  Serial.println(level);
  Serial.print(F("Alasan  : "));
  Serial.println(alasan);
  Serial.print(F("Angin   : "));
  Serial.println(angin);

  tampilkanStatus(level, alasan);
}

// =====================================================
// TAMPILKAN STATUS
// =====================================================
void tampilkanStatus(int level, const char* alasan) {

  matikanSemuaLED();

  // Teks bawaan jika pesan tidak membawa alasan
  const char* bawaan = "";
  const char* baris1 = "";

    switch (level) {
    case 0:
      baris1 = "Status: AMAN";
      bawaan = "Cuaca aman";
      hentikanBuzzer();
      break;
    case 1:
      digitalWrite(LED_KUNING, HIGH);
      baris1 = "Status: HATI-HATI";
      bawaan = "Perhatikan perubahan cuaca";
      mulaiBuzzer(1);
      break;
    case 2:
      digitalWrite(LED_ORANGE, HIGH);
      baris1 = "Status: WASPADA";
      bawaan = "perhatikan cuaca buruk";
      mulaiBuzzer(2);
      break;
    case 3:
      digitalWrite(LED_MERAH, HIGH);
      baris1 = "BAHAYA";
      bawaan = "Terjadi cuaca ekstrim";
      mulaiBuzzer(3);
      break;
  }

  const char* isi = (alasan[0] != '\0') ? alasan : bawaan;

  lcd.clear();
  lcd.setCursor(0, 0);
  lcd.print(baris1);
  setTeksBaris2(isi);

  keadaan = AKTIF;
  aktifSampai = millis() + MASA_AKTIF_MS;
}

// =====================================================
// KEADAAN: cek apakah data sudah terlalu lama
// =====================================================
void perbaruiKeadaan() {

  unsigned long sekarang = millis();

  if (keadaan == AKTIF && (long)(sekarang - aktifSampai) >= 0) {

    // Tidak ada pesan baru -> jangan tampilkan status lama sebagai benar
    keadaan = KADALUARSA;
    matikanSemuaLED();
    hentikanBuzzer();
    lcd.clear();
    lcd.setCursor(0, 0);
    lcd.print("DATA LAMA");
    setTeksBaris2("Menunggu update");
    kedipTerakhir = sekarang;
    kedipNyala = true;
    digitalWrite(LED_KUNING, HIGH);
  }

  if (keadaan == KADALUARSA && (sekarang - kedipTerakhir) >= JEDA_KEDIP_MS) {
    kedipTerakhir = sekarang;
    kedipNyala = !kedipNyala;
    digitalWrite(LED_KUNING, kedipNyala ? HIGH : LOW);
  }
}

// =====================================================
// TEKS BARIS 2 (diam atau berjalan)
// =====================================================
void setTeksBaris2(const char* teks) {

  strncpy(teksBaris2, teks, sizeof(teksBaris2) - 1);
  teksBaris2[sizeof(teksBaris2) - 1] = '\0';
  panjangTeks = strlen(teksBaris2);
  posisiScroll = 0;

  gambarBaris2();
  scrollBerikutnya = millis() + JEDA_AWAL_SCROLL;
}

void gambarBaris2() {

  lcd.setCursor(0, 1);

  if (panjangTeks <= 16) {
    // Muat di layar: cetak lalu hapus sisa karakter lama
    for (int i = 0; i < 16; i++) {
      lcd.print(i < panjangTeks ? teksBaris2[i] : ' ');
    }
    return;
  }

  // Terlalu panjang: tampilkan jendela 16 karakter yang bergeser
  int total = panjangTeks + JARAK_ULANG_SCROLL;
  for (int i = 0; i < 16; i++) {
    int idx = (posisiScroll + i) % total;
    lcd.print(idx < panjangTeks ? teksBaris2[idx] : ' ');
  }
}

void perbaruiScroll() {

  if (panjangTeks <= 16) return;
  if ((long)(millis() - scrollBerikutnya) < 0) return;

  int total = panjangTeks + JARAK_ULANG_SCROLL;
  posisiScroll = (posisiScroll + 1) % total;
  gambarBaris2();

  // Berhenti sebentar tiap kali teks kembali ke awal
  scrollBerikutnya = millis() + (posisiScroll == 0 ? JEDA_AWAL_SCROLL : JEDA_SCROLL_MS);
}

// =====================================================
// BUZZER (tanpa delay)
// =====================================================
void mulaiBuzzer(int level) {

  // Pilih pola sesuai level (1 = hati-hati, 2 = waspada, 3 = bahaya)
  if (level == 1)      polaAktif = &POLA_HATI;
  else if (level == 2) polaAktif = &POLA_WASPADA;
  else if (level == 3) polaAktif = &POLA_BAHAYA;
  else { hentikanBuzzer(); return; }

  bipKe = 0;
  bipNyala = true;
  tone(BUZZER, polaAktif->frekuensi);
  bipBerikutnya = millis() + polaAktif->nyalaMs;
}

void hentikanBuzzer() {
  polaAktif = NULL;
  bipNyala = false;
  noTone(BUZZER);
}

void perbaruiBuzzer() {

  if (polaAktif == NULL) return;
  if ((long)(millis() - bipBerikutnya) < 0) return;

  if (bipNyala) {
    // Satu bip selesai
    noTone(BUZZER);
    bipNyala = false;
    bipKe++;
    if (bipKe >= polaAktif->jumlah) {
      polaAktif = NULL;                 // semua bip sudah dimainkan
      return;
    }
    bipBerikutnya = millis() + polaAktif->matiMs;
  } else {
    // Jeda selesai, bunyikan bip berikutnya
    tone(BUZZER, polaAktif->frekuensi);
    bipNyala = true;
    bipBerikutnya = millis() + polaAktif->nyalaMs;
  }
}

// =====================================================
// UTILITAS
// =====================================================
void tampilkanDuaBaris(const char* a, const char* b) {
  lcd.clear();
  lcd.setCursor(0, 0);
  lcd.print(a);
  lcd.setCursor(0, 1);
  lcd.print(b);
}

void matikanSemuaLED() {
  digitalWrite(LED_KUNING, LOW);
  digitalWrite(LED_ORANGE, LOW);
  digitalWrite(LED_MERAH, LOW);
}