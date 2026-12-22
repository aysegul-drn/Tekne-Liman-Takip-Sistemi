# SmartPort IoT – Akıllı Tekne Liman Takip Sistemi

Arduino UNO tabanlı akıllı liman sistemi ve web kontrol/radar paneli.

**Canlı site:** https://aysegul-drn.github.io/Tekne-Liman-Takip-Sistemi/

## Dosyalar

| Dosya / Klasör | Açıklama |
|----------------|----------|
| `index.html`, `manifest.json`, `sw.js`, ikonlar | Yayındaki PWA web uygulaması (GitHub Pages) |
| `smartport_iot.ino` | Arduino UNO kodu |
| `smartport-cursor-ui-v2/` | Arayüz kaynak paketi (`proje/`), faz planı ve Cursor kuralları |
| `smartport-arduino/` | Arduino kurulum ve bağlantı rehberi |

> Arayüz `smartport-cursor-ui-v2/.../proje/` içinde geliştirilir; yayın için bu klasördeki dosyalar depo köküne kopyalanır.

## Web Paneli

- **Simülasyon modu:** Arduino bağlı değilken mesafe kaydırıcısıyla tüm sistem test edilebilir.
- **Arduino bağlantısı:** Bilgisayarda **Chrome** veya **Edge** ile siteyi açıp "Arduino Bağlan (USB/COM)" butonuna basın (Web Serial, 9600 baud). "Bağlantıyı Kes" ile port güvenle kapatılır.
- **7 aşamalı bildirim:** Yaklaşma → izin → yer atama → yeşil → sarı → kırmızı → bağlandı/acil. Her aşama toast + sistem bildirimi + olay günlüğüne düşer.
- **Uygulama olarak kurulum (PWA):** Android/PC'de "Uygulamayı Kur", iPhone'da Safari → Paylaş → "Ana Ekrana Ekle".
- **Liman haritası:** A1–Z5 bağlama yerleri, JSON yedek alma/geri yükleme ve varsayılana sıfırlama.

### Otomatik yanaşma akışı

Hiçbir butona basmaya gerek yoktur; tekne yaklaştıkça sistem kendisi ilerler:

| Mesafe / Durum | Otomatik olan |
|----------------|---------------|
| ≤ 40 cm | **Adım 1** tekne algılandı |
| 1,5 sn sonra (yeni teknede 3,5 sn) | **Adım 2** giriş izni, **Adım 3** boş yer atama, bariyer açılır (`A90`) |
| > 25 cm | **Adım 4** yeşil, güvenli |
| 15–25 cm | **Adım 5** sarı, yavaş alarm sesi |
| < 15 cm | **Adım 6** kırmızı, hızlı alarm + titreşim |
| 5 sn sabit kalırsa | **Adım 7** bağlandı: bariyer kapanır (`A0`), buzzer susar (`S1`) |
| < 6 cm | **Adım 7** acil müdahale: bariyer kapanır (`A0`) |
| > 40 cm'de 5 sn | Akış sıfırlanır, sıradaki tekne beklenir (`S0`) |

Arduino yokken **"▶ Otomatik Tekne Yanaşma Demosu"** butonu tekneyi kendiliğinden yaklaştırır, bağlar, uzaklaştırır; her 3. turda acil durum senaryosu oynar.

### Uygulamayı indirme

"4. Uygulamayı İndir" sekmesinde Android / iPhone / Bilgisayar kurulum butonları ve telefonla okutulacak QR kod bulunur.

Arduino her 500 ms'de şu paketi gönderir:

```
mesafe,sicaklik,nem,isikYuzde,fener(0/1),bolge
```

Panelden Arduino'ya giden komutlar:

| Komut | İşlev |
|-------|-------|
| `F1` / `F0` / `FA` | Deniz feneri aç / kapat / otomatik (LDR) |
| `S1` / `S0` | Buzzer sustur / sesi aç |
| `A0` – `A90` | Bariyer servo açısı |

## Donanım Pinleri

| Bileşen | Pin |
|---------|-----|
| HC-SR04 TRIG / ECHO | D2 / D3 |
| DHT11 | D4 |
| SG90 Servo | D5 |
| LED Yeşil / Sarı / Kırmızı | D6 / D7 / D8 |
| Deniz Feneri LED | D9 |
| Buzzer | D10 |
| HC-05 RX / TX | D11 / D12 |
| LDR | A0 |
| LCD I2C (0x27) | SDA / SCL |

Gerekli Arduino kütüphaneleri: `Servo`, `LiquidCrystal I2C`, `DHT sensor library`.
