#include <SoftwareSerial.h>
#include <Servo.h>
#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <DHT.h>
#include <avr/wdt.h>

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

// ---- Guvenlik Ayarlari ----
// HC-05 menzilindeki herkes eslesip komut gonderebilir. Bluetooth yalnizca veri yayinlar;
// komut kabul etmesi icin 1 yapin ve HC-05 PIN kodunu mutlaka degistirin (KURULUM_VE_BAGLANTI.md).
#define BT_KOMUT_IZINLI 0
#define KOMUT_MAX_UZUNLUK 4              // En uzun gecerli komut: "A90"
#define KOMUT_MAX_KARAKTER_DONGU 32       // Tek dongude okunacak en fazla karakter (seri tasma korumasi)
#define ACIL_MESAFE_CM 6                  // Bu mesafenin altinda bariyer kapali tutulur
#define ACIL_ONAY_OLCUM 3                 // Gurultuye karsi art arda gereken olcum sayisi
#define BARIYER_MAX_ACIK_MS 120000UL      // Bariyer en fazla 2 dk acik kalir, sonra kendiliginden kapanir

SoftwareSerial btSerial(BT_RX, BT_TX);
Servo bariyerServo;
LiquidCrystal_I2C lcd(0x27, 16, 2);
DHT dht(DHT_PIN, DHTTYPE);

// Durum Degiskenleri
bool fenerOtoMod = true;
bool fenerManuelDurum = false;
bool buzzerSusturuldu = false;
int bariyerAci = 0;
unsigned long bariyerAcilisZamani = 0;
uint8_t acilSayac = 0;
bool acilKilit = false;

unsigned long sonVeriZamani = 0;
unsigned long sonBipZamani = 0;
bool bipDurum = false;

struct KomutTamponu {
  char veri[KOMUT_MAX_UZUNLUK + 1];
  uint8_t uzunluk;
  bool tasti;
};

KomutTamponu usbTampon = { {0}, 0, false };
KomutTamponu btTampon = { {0}, 0, false };

void setup() {
  MCUSR = 0;
  wdt_disable();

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

  // Program kilitlenirse 4 sn icinde kart yeniden baslar ve bariyer kapali konuma doner.
  wdt_enable(WDTO_4S);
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

void bariyerAyarla(int aci) {
  aci = constrain(aci, 0, 90);
  if (aci > 0 && acilKilit) aci = 0;
  if (aci > 0 && bariyerAci == 0) bariyerAcilisZamani = millis();
  bariyerAci = aci;
  bariyerServo.write(bariyerAci);
}

// Yalnizca bilinen komutlar kabul edilir: F1, F0, FA, S1, S0, A0..A90 (1-2 rakam).
void komutUygula(const char *komut) {
  if (strcmp(komut, "F1") == 0) {
    fenerOtoMod = false;
    fenerManuelDurum = true;
  } else if (strcmp(komut, "F0") == 0) {
    fenerOtoMod = false;
    fenerManuelDurum = false;
  } else if (strcmp(komut, "FA") == 0) {
    fenerOtoMod = true;
  } else if (strcmp(komut, "S1") == 0) {
    buzzerSusturuldu = true;
    noTone(BUZZER_PIN);
  } else if (strcmp(komut, "S0") == 0) {
    buzzerSusturuldu = false;
  } else if (komut[0] == 'A') {
    uint8_t n = strlen(komut);
    if (n < 2 || n > 3) return;
    int aci = 0;
    for (uint8_t i = 1; i < n; i++) {
      if (komut[i] < '0' || komut[i] > '9') return;
      aci = aci * 10 + (komut[i] - '0');
    }
    if (aci > 90) return;
    bariyerAyarla(aci);
  }
}

void karakterIsle(KomutTamponu &t, char c) {
  if (c == '\r') return;
  if (c == '\n') {
    if (!t.tasti && t.uzunluk > 0) {
      t.veri[t.uzunluk] = '\0';
      komutUygula(t.veri);
    }
    t.uzunluk = 0;
    t.tasti = false;
    return;
  }
  if (c == ' ' || c == '\t') return;
  if (t.uzunluk >= KOMUT_MAX_UZUNLUK) {
    t.tasti = true;
    return;
  }
  t.veri[t.uzunluk++] = c;
}

// Engellemesiz okuma: readStringUntil() gibi 1 sn beklemez, sensor ve alarm dongusu durmaz.
void komutlariOku() {
  uint8_t sayac = 0;
  while (Serial.available() && sayac++ < KOMUT_MAX_KARAKTER_DONGU) {
    karakterIsle(usbTampon, (char)Serial.read());
  }
  sayac = 0;
  while (btSerial.available() && sayac++ < KOMUT_MAX_KARAKTER_DONGU) {
    char c = (char)btSerial.read();
#if BT_KOMUT_IZINLI
    karakterIsle(btTampon, c);
#else
    (void)c;
#endif
  }
}

void emniyetKontrol(long mesafe, unsigned long simdi) {
  if (mesafe < ACIL_MESAFE_CM) {
    if (acilSayac < ACIL_ONAY_OLCUM) acilSayac++;
  } else {
    acilSayac = 0;
  }
  acilKilit = acilSayac >= ACIL_ONAY_OLCUM;

  if (bariyerAci > 0 && (acilKilit || simdi - bariyerAcilisZamani >= BARIYER_MAX_ACIK_MS)) {
    bariyerAci = 0;
    bariyerServo.write(0);
  }
}

void paketGonder(Stream &s, long mesafe, float sicaklik, float nem, int isikYuzde, bool fenerAcik, const char *bolge) {
  s.print(mesafe);
  s.print(',');
  s.print(sicaklik, 1);
  s.print(',');
  s.print((int)nem);
  s.print(',');
  s.print(isikYuzde);
  s.print(',');
  s.print(fenerAcik ? 1 : 0);
  s.print(',');
  s.println(bolge);
}

void loop() {
  wdt_reset();
  komutlariOku();

  long mesafe = mesafeOlc();
  int ldrHam = analogRead(LDR_PIN);
  int isikYuzde = map(ldrHam, 0, 1023, 0, 100);
  unsigned long simdi = millis();

  emniyetKontrol(mesafe, simdi);

  // 1) Deniz Feneri Kontrolu
  bool fenerAcik = fenerOtoMod ? (isikYuzde < 35) : fenerManuelDurum;
  digitalWrite(LED_FENER, fenerAcik ? HIGH : LOW);

  // 2) Yesil / Sari / Kirmizi LED ve 2 Kademeli Buzzer
  const char *bolge = "YESIL";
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
    if (acilKilit) lcd.print("ACIL! BARIYER KP");
    else if (strcmp(bolge, "KIRMIZI") == 0) lcd.print("TEHLIKE! DUR!   ");
    else if (strcmp(bolge, "SARI") == 0) lcd.print("DIKKAT YAKLASIYR");
    else lcd.print("YANASMA UYGUN   ");

    paketGonder(Serial, mesafe, sicaklik, nem, isikYuzde, fenerAcik, bolge);    // Web panel (USB/COM) icin
    paketGonder(btSerial, mesafe, sicaklik, nem, isikYuzde, fenerAcik, bolge);  // HC-05 Bluetooth icin
  }
}
