#include <SoftwareSerial.h>

// =====================================================
// KOMUNIKASI KE ARDUINO 2
// =====================================================

// Arduino 1
// D3 = RX
// D4 = TX
SoftwareSerial arduino2(3, 4);

// =====================================================
// SERIAL USB KE PC
// =====================================================

#define BAUD_PC 9600
#define BAUD_ARDUINO2 9600

String inputBuffer = "";

// =====================================================
// SETUP
// =====================================================

void setup() {

  Serial.begin(BAUD_PC);

  arduino2.begin(BAUD_ARDUINO2);

  Serial.println(F("[ARDUINO 1] MASTER READY"));
  Serial.println(F("[ARDUINO 1] Menunggu data dari WEB..."));
}

// =====================================================
// LOOP
// =====================================================

void loop() {

  while (Serial.available() > 0) {

    char c = Serial.read();

    if (c == '\n' || c == '\r') {

      inputBuffer.trim();

      if (inputBuffer.length() > 0) {

        prosesDataWeb(inputBuffer);

        inputBuffer = "";
      }

    } else {

      if (c >= 32) {
        inputBuffer += c;
      }
    }
  }
}

// =====================================================
// PROSES DATA DARI WEB
// =====================================================

void prosesDataWeb(String data) {

  Serial.print(F("[WEB → ARDUINO 1] "));
  Serial.println(data);

  // Pastikan format diawali CUACA
  if (!data.startsWith("CUACA,")) {

    Serial.println(F("[ERROR] Format data tidak dikenali."));
    return;
  }

  // Teruskan seluruh informasi ke Arduino 2
  arduino2.println(data);

  Serial.print(F("[ARDUINO 1 → ARDUINO 2] "));
  Serial.println(data);
}