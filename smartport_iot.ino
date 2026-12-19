#include <SoftwareSerial.h>
#include <Servo.h>
#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <DHT.h>

// Pin Tanimlari (Devre Semasi ile Birebir Ayni)
#define TRIG_PIN 2
#define ECHO_PIN 3
#define DHT_PIN 4
#define SERVO_PIN 5
#define LED_YESIL 6
#define LED_SARI 7
#define LED_KIRMIZI 8
#define LED_FENER 9
#define BUZZER_PIN 10
#define BT_RX 11
#define BT_TX 12
#define LDR_PIN A0

#define DHTTYPE DHT11

SoftwareSerial btSerial(BT_RX, BT_TX);
Servo bariyerServo;
LiquidCrystal_I2C lcd(0x27, 16, 2);
DHT dht(DHT_PIN, DHTTYPE);

// Durum Degiskenleri
bool fenerOtoMod = true;
bool fenerManuelDurum = false;
bool buzzerSusturuldu = false;
int bariyerAci = 0;

unsigned long sonVeriZamani = 0;
unsigned long sonBipZamani = 0;
bool bipDurum = false;

void setup() {
  Serial.begin(9600);    // PC Web Serial (Chrome/Edge) baglantisi icin
  btSerial.begin(9600);  // HC-05 Bluetooth baglantisi icin

  pinMode(TRIG_PIN, OUTPUT);
  pinMode(ECHO_PIN, INPUT);
  pinMode(LED_YESIL, OUTPUT);
  pinMode(LED_SARI, OUTPUT);
  pinMode(LED_KIRMIZI, OUTPUT);
  pinMode(LED_FENER, OUTPUT);
  pinMode(BUZZER_PIN, OUTPUT);

  bariyerServo.attach(SERVO_PIN);
  bariyerServo.write(bariyerAci);

  dht.begin();
  lcd.init();
  lcd.backlight();
  lcd.setCursor(0, 0);
  lcd.print("SmartPort IoT");
  lcd.setCursor(0, 1);
  lcd.print("Sistem Hazir...");
  delay(1500);
  lcd.clear();
}

long mesafeOlc() {
  digitalWrite(TRIG_PIN, LOW);
  delayMicroseconds(2);
  digitalWrite(TRIG_PIN, HIGH);
  delayMicroseconds(10);
  digitalWrite(TRIG_PIN, LOW);

  long sure = pulseIn(ECHO_PIN, HIGH, 30000);
  if (sure == 0) return 99;
  return sure * 0.034 / 2;
}

void komutUygula(String komut) {
  komut.trim();
  if (komut == "F1") {
    fenerOtoMod = false;
    fenerManuelDurum = true;
  } else if (komut == "F0") {
    fenerOtoMod = false;
    fenerManuelDurum = false;
  } else if (komut == "FA") {
    fenerOtoMod = true;
  } else if (komut == "S1") {
    buzzerSusturuldu = true;
    noTone(BUZZER_PIN);
  } else if (komut == "S0") {
    buzzerSusturuldu = false;
  } else if (komut.startsWith("A")) {
    int yeniAci = constrain(komut.substring(1).toInt(), 0, 90);
    bariyerAci = yeniAci;
    bariyerServo.write(bariyerAci);
  }
}

void komutlariOku() {
  if (Serial.available()) {
    komutUygula(Serial.readStringUntil('\n'));
  }
  if (btSerial.available()) {
    komutUygula(btSerial.readStringUntil('\n'));
  }
}

void loop() {
  komutlariOku();

  long mesafe = mesafeOlc();
  int ldrHam = analogRead(LDR_PIN);
  int isikYuzde = map(ldrHam, 0, 1023, 0, 100);
  unsigned long simdi = millis();

  // 1) Deniz Feneri Kontrolu
  bool fenerAcik = fenerOtoMod ? (isikYuzde < 35) : fenerManuelDurum;
  digitalWrite(LED_FENER, fenerAcik ? HIGH : LOW);

  // 2) Yesil / Sari / Kirmizi LED ve 2 Kademeli Buzzer
  String bolge = "YESIL";
  if (mesafe > 25) {
    bolge = "YESIL";
    digitalWrite(LED_YESIL, HIGH);
    digitalWrite(LED_SARI, LOW);
    digitalWrite(LED_KIRMIZI, LOW);
    noTone(BUZZER_PIN);
  } else if (mesafe >= 15 && mesafe <= 25) {
    bolge = "SARI";
    digitalWrite(LED_YESIL, LOW);
    digitalWrite(LED_SARI, HIGH);
    digitalWrite(LED_KIRMIZI, LOW);

    // Sari Bolge: Az / yavas uyari sesi
    if (!buzzerSusturuldu && (simdi - sonBipZamani >= 600)) {
      sonBipZamani = simdi;
      bipDurum = !bipDurum;
      if (bipDurum) tone(BUZZER_PIN, 900, 100);
    }
  } else {
    bolge = "KIRMIZI";
    digitalWrite(LED_YESIL, LOW);
    digitalWrite(LED_SARI, LOW);
    digitalWrite(LED_KIRMIZI, HIGH);

    // Kirmizi Bolge: Sik / yuksek alarm sesi
    if (!buzzerSusturuldu && (simdi - sonBipZamani >= 180)) {
      sonBipZamani = simdi;
      bipDurum = !bipDurum;
      if (bipDurum) tone(BUZZER_PIN, 2000, 120);
      else noTone(BUZZER_PIN);
    }
  }

  // 3) Her 500 ms'de LCD Guncelle + Hem USB Serial Hem Bluetooth Veri Gonder
  if (simdi - sonVeriZamani >= 500) {
    sonVeriZamani = simdi;
    float sicaklik = dht.readTemperature();
    float nem = dht.readHumidity();
    if (isnan(sicaklik)) sicaklik = 24.0;
    if (isnan(nem)) nem = 60.0;

    lcd.setCursor(0, 0);
    lcd.print("MESAFE: ");
    lcd.print(mesafe);
    lcd.print(" cm   ");
    lcd.setCursor(0, 1);
    if (bolge == "KIRMIZI") lcd.print("TEHLIKE! DUR!   ");
    else if (bolge == "SARI") lcd.print("DIKKAT YAKLASIYR");
    else lcd.print("YANASMA UYGUN   ");

    String paket = String(mesafe) + "," +
                   String(sicaklik, 1) + "," +
                   String((int)nem) + "," +
                   String(isikYuzde) + "," +
                   String(fenerAcik ? 1 : 0) + "," +
                   bolge;

    Serial.println(paket);    // Web panel (USB/COM) icin
    btSerial.println(paket);  // HC-05 Bluetooth icin
  }
}
