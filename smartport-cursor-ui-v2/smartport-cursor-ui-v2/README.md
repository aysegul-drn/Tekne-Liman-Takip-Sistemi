# SmartPort IoT — Cursor Arayüz & PWA Paketi (Android + iOS + PC)

Bu paket **hem Android, hem iOS (iPhone/iPad), hem de Bilgisayarda (PC)** çalışıp kurulabilen (PWA) SmartPort IoT arayüzünü ve **7 aşamalı bildirim** rehberini içerir.

## 7 Aşamalı Bildirim Nasıl Çalışır?

1. **Arduino UNO** sensörlerden ölçüm alır ve her 500 ms'de şu paketi gönderir:
   ```text
   mesafe,sicaklik,nem,isikYuzde,fener(0/1),bolge
   ```
2. **Bilgisayarda (Chrome/Edge):** Web Serial (USB/COM) ile doğrudan Arduino'ya bağlanır; paket geldiğinde 7 aşamalı akış otomatik güncellenir ve her yeni aşamada **tarayıcı bildirimi (Notification API)** + **toast** + opsiyonel sesli ikaz verilir.
3. **Android ve iOS (Telefon):**
   - Dosyalar GitHub Pages'e yüklendiğinde Android Chrome'da **"Uygulamayı Yükle"**, iPhone Safari'de **"Paylaş -> Ana Ekrana Ekle"** diyerek uygulama gibi indirilir.
   - *Önemli Teknik Not:* Telefon tarayıcıları (özellikle iOS Safari) Arduino'nun USB/HC-05 Bluetooth portuna doğrudan bağlanamaz. Canlı Arduino verisini telefonda da anlık görmek için ileride araya bir **ESP32 (Wi-Fi/MQTT)** veya **küçük bir PC köprü betiği (Python Serial -> Firebase/WebSocket)** eklenir. Mevcut haliyle telefonda **Simülasyon Modu** ve PWA bildirimleri tam çalışır.

## Klasör Yapısı

- `.cursor/rules/smartport-ui.mdc` — Cursor otomatik kural dosyası
- `CURSOR_PROMPTLAR.md` — Faz faz kopyala-yapıştır promptlar
- `MIMARI_KURALLAR.md` — Donanım, protokol ve PWA kuralları
- `TODO_GENEL.md` — Master görev listesi
- `fazlar/faz-0.md` … `faz-5.md` — Adım adım geliştirme planı
- `proje/index.html`, `proje/manifest.json`, `proje/sw.js`, `proje/icon.svg` — PWA web uygulaması
