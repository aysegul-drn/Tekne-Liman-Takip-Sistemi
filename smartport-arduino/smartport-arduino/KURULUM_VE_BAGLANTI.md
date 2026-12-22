# SmartPort IoT — Arduino Kurulum & Bağlantı Rehberi

Bu klasörde Arduino UNO tarafında ihtiyacın olan **her şey** hazır.

## 1. Arduino IDE Kütüphane Kurulumu
Arduino IDE aç -> **Sketch -> Include Library -> Manage Libraries...** yolunu izle ve şu 3 kütüphaneyi kur:
1. **Servo** (genellikle kurulu gelir)
2. **LiquidCrystal I2C** (Frank de Brabander)
3. **DHT sensor library** (Adafruit) — *kurarken "Install All" de, Adafruit Unified Sensor'ı da kursun.*

## 2. Kodu Yükleme
1. `smartport_iot/smartport_iot.ino` dosyasına çift tıkla (Arduino IDE ile açılır).
2. Üst menüden **Tools -> Board -> Arduino UNO** seç.
3. USB kablosunu takıp **Tools -> Port** kısmından doğru COM portunu seç.
4. Sol üstteki **Upload (→)** butonuna bas.

> **Önemli:** Arduino UNO kodu yüklendikten sonra **Serial Monitor'ü KAPAT** ki Web Paneli (Chrome/Edge) aynı COM portuna bağlanabilsin!

## 3. Tüm Bağlantı Noktaları (Pin Tablosu)

| Bileşen | Arduino UNO Pin | Not |
|---------|-----------------|-----|
| HC-SR04 TRIG / ECHO | **D2 / D3** | Ultrasonik mesafe sensörü (VCC->5V, GND->GND) |
| DHT11 Data | **D4** | Sıcaklık ve nem sensörü (VCC->5V, GND->GND) |
| SG90 Servo | **D5** | İskele bariyeri (Kırmızı->5V, Kahve->GND) |
| Yeşil / Sarı / Kırmızı LED | **D6 / D7 / D8** | Her birine 220Ω direnç seri bağla |
| Deniz Feneri LED | **D9** | Otomatik (LDR < %35) veya manuel |
| Buzzer (+) | **D10** | (-) ucu GND |
| HC-05 Bluetooth RX / TX | **D11 / D12** | VCC->5V, GND->GND |
| LDR | **A0** | Işık sensörü (10kΩ gerilim bölücü ile) |
| 16x2 LCD I2C (`0x27`) | **SDA / SCL** | VCC->5V, GND->GND |

## 4. Web Paneli ile Haberleşme Formatı (9600 baud)
- **Arduino -> Web Panel (her 500 ms):** `mesafe,sicaklik,nem,isikYuzde,fener(0/1),bolge`
- **Web Panel -> Arduino Komutları:** `F1` (fener aç), `F0` (fener kapat), `FA` (otomatik), `S1` (buzzer sustur), `S0` (buzzer aç), `A0`–`A90` (servo açısı).
- Bu listede olmayan, 4 karakterden uzun ya da biçimi bozuk satırlar Arduino tarafından yok sayılır.

## 5. Güvenlik ve Emniyet
- **Bluetooth komutları kapalı:** HC-05 yalnızca veri yayınlar. Menzildeki herkes HC-05'e eşleşebildiği için komut kabulü varsayılan olarak kapalıdır (`BT_KOMUT_IZINLI 0`).
- **HC-05 PIN kodunu değiştirin:** Fabrika PIN'i `1234` veya `0000`'dır. Modülü AT moduna alıp (KEY/EN pini HIGH, 38400 baud) `AT+PSWD=<kendi kodunuz>` (bazı sürümlerde `AT+PSWD="<kod>"`; tahmin edilemeyen, varsayılan olmayan bir kod seçin) ve `AT+NAME=SMARTPORT` komutlarını gönderin. Bluetooth komutlarını açacaksanız (`BT_KOMUT_IZINLI 1`) bu adım zorunludur.
- **Acil mesafe kilidi:** Tekne art arda 3 ölçümde 6 cm'den yakınsa bariyer kapanır ve kilitlenir; bu sırada gelen açma komutları uygulanmaz.
- **Bariyer zaman aşımı:** Bariyer 2 dakikadan uzun açık kalırsa kendiliğinden kapanır (bilgisayar veya bağlantı koparsa bile).
- **Watchdog:** Program kilitlenirse kart 4 sn içinde yeniden başlar ve bariyer kapalı konuma döner.
