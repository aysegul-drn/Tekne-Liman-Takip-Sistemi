# SmartPort IoT — Mimari, 7 Aşamalı Bildirim & PWA Kuralları

## 1. Platform Desteği
- **Bilgisayar (Windows/Mac, Chrome/Edge):** Doğrudan USB/COM (Web Serial) + PWA kurulumu.
- **Android (Chrome):** PWA olarak ana ekrana/uygulama çekmecesine kurulabilir.
- **iOS (Safari):** "Paylaş -> Ana Ekrana Ekle" ile tam ekran uygulama gibi açılır.

## 2. 7 Aşamalı Bildirim Akışı
1. Tekne limana yaklaştı (`mesafe <= 40 cm`)
2. Giriş izin aşamaları onaylandı
3. Bağlama yeri atandı (ör. `C2`)
4. Güvenli uzaklıkta (`YESIL`, > 25 cm)
5. Yaklaşıyor (`SARI`, 15–25 cm, yavaş ikaz)
6. Tehlikeli mesafede (`KIRMIZI`, < 15 cm, hızlı alarm)
7. Güvenle bağlandı / Acil müdahale (bariyer `0°`)

## 3. Arduino Protokolü (9600 baud)
- **Gelen (500 ms):** `mesafe,sicaklik,nem,isikYuzde,fener(0/1),bolge`
- **Giden (`\n`):** `F1`, `F0`, `FA`, `S1`, `S0`, `A0`–`A90`
