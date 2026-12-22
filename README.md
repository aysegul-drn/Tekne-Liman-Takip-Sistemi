# SmartPort IoT – Akıllı Tekne Liman Takip Sistemi

Arduino UNO tabanlı akıllı liman sistemi ve web kontrol/radar paneli.

**Canlı site:** https://aysegul-drn.github.io/Tekne-Liman-Takip-Sistemi/

## Dosyalar

| Dosya / Klasör | Açıklama |
|----------------|----------|
| `index.html`, `app.js`, `guard.js`, `manifest.json`, `sw.js`, ikonlar | Yayındaki PWA web uygulaması (GitHub Pages) |
| `vendor/` | Depoda barındırılan kütüphaneler ve yazı tipi (Tailwind, Chart.js, MQTT.js, QR, Inter) |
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

## Güvenlik

### Canlı takip (bilgisayar → telefon)
- **Uçtan uca şifreleme:** Herkese açık MQTT sunucuları yalnızca AES-256-GCM ile şifrelenmiş paket taşır. Konu adı da anahtardan türetildiği için tahmin edilemez; sunucu işletmecisi dahil kimse içeriği okuyamaz.
- **İmzalı veri:** Radar, sensör ve harita paketleri Ana İstasyonun ECDSA P-256 anahtarıyla imzalanır. Telefon, imzası doğrulanamayan paketi yok sayar. İzleme bağlantısı olan biri bile sahte veri üretemez.
- **İki yetki seviyesi:** *İzleme bağlantısı* yalnızca okur. *Kontrol bağlantısı* komut da gönderebilir. İzleme bağlantısından komut anahtarı türetilemez.
- **Uzaktan kontrol varsayılan olarak kapalı:** Ana İstasyonda "Telefonlardan uzaktan kontrole izin ver" işaretlenmedikçe hiçbir telefon bariyer, fener, buzzer ya da harita komutu uygulatamaz.
- **Tekrar oynatma ve sel koruması:** Her komutta zaman damgası ve tek kullanımlık rastgele değer bulunur. 60 sn'den eski ya da daha önce görülmüş komutlar reddedilir. 10 sn'de en fazla 8 komut kabul edilir.
- **Anahtar yönetimi:** Anahtarlar bağlantının `#` kısmında taşınır (sunucuya hiç gitmez) ve açılır açılmaz adres çubuğundan silinir. "Anahtarları Yenile" eski bağlantıların hepsini anında iptal eder. Liman oluşturulmadan hiçbir veri buluta gönderilmez.
- **Kimlik doğrulama:** Ana İstasyon ve telefon aynı *Kimlik* kodunu (ör. `49F5-5786-236B`) göstermelidir.

### Web uygulaması
- İçerik Güvenlik Politikası (CSP): yalnızca sitenin kendi betikleri çalışır, bağlantılar yalnızca iki MQTT sunucusuna açıktır, satır içi betik, `eval`, form ve eklenti yasaktır.
- Tüm kütüphaneler ve yazı tipi depoda barındırılır; CDN ele geçirilse bile uygulama etkilenmez, Google Fonts'a IP sızmaz.
- Başka sitenin çerçevesinde açılma engellenir (clickjacking), `Referrer-Policy: no-referrer`.
- Arduino'dan, buluttan, JSON yedeğinden ve tarayıcı belleğinden gelen tüm veriler biçim ve aralık denetiminden geçer; ekrana yazılan metinler kaçışlanır.
- Service worker yalnızca bu sitenin kendi dosyalarını önbelleğe alır.

### Arduino
Bluetooth komutları kapalı, sıkı komut ayrıştırma, acil mesafe kilidi, 2 dakikalık bariyer zaman aşımı ve watchdog. Ayrıntılar: [`smartport-arduino/.../KURULUM_VE_BAGLANTI.md`](smartport-arduino/smartport-arduino/KURULUM_VE_BAGLANTI.md).

### Kalan riskler
- Bağlantıyı (QR veya link) ele geçiren kişi, o bağlantının yetkisine sahip olur. Şüphede "Anahtarları Yenile"ye basın.
- MQTT sunucusu şifreli trafiğin zamanlamasını ve boyutunu görebilir, sunucu kapanırsa canlı takip durur. Yerel kontrol bundan etkilenmez.
- Ana İstasyon bilgisayarını ele geçiren kişi limanı kontrol edebilir. Bilgisayarda ekran kilidi ve güncel tarayıcı kullanın.
