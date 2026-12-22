# Cursor İçin Hazır Promptlar (Android + iOS + PC PWA & 7 Aşamalı Bildirim)

## Faz 0 — Başlangıç ve PWA Kontrolü
```text
@MIMARI_KURALLAR.md ve @fazlar/faz-0.md dosyalarını oku.
proje/index.html, proje/manifest.json ve proje/sw.js dosyalarını inceleyip kısa bir kontrol listesi çıkar.
```

## Faz 1 — Web Serial & 7 Aşamalı Bildirim Motoru
```text
@fazlar/faz-1.md dosyasını uygula.
proje/index.html içinde Web Serial bağlantısına "Bağlantıyı Kes" butonu ve güvenli releaseLock() ekle.
7 aşamalı giriş/yanaşma akışındaki her adım değiştiğinde Notification API ile bildirim gönderen ve tekrar bildirim spamını önleyen kontrolü iyileştir.
```

## Faz 2 — Android, iOS ve PC Kurulum (PWA) İyileştirmeleri
```text
@fazlar/faz-2.md dosyasını uygula.
Üst bara Android/PC için "Uygulamayı Kur" (beforeinstallprompt) ve iOS Safari için "Ana Ekrana Ekle" bilgilendirme penceresi ekle.
manifest.json ve sw.js kayıtlarını doğrula.
```

## Faz 3 — Liman Haritası (A1–Z5) & Yedekleme
```text
@fazlar/faz-3.md dosyasını uygula.
Sadece Liman Haritası sekmesini (tab-map) güncelle: Varsayılana Sıfırla ve JSON Dışa/İçe Aktar ekle.
escapeHtml() ve localStorage (smartport_slots_v1) yapısını koru.
```

## Faz 4 — Sensörler & Bildirim / Olay Günlüğü
```text
@fazlar/faz-4.md dosyasını uygula.
Sensörler sekmesine son 20 olayı (7 aşama bildirimleri, alarmlar, gönderilen komutlar) gösteren Olay Günlüğü kartı ekle.
```

## Faz 5 — Final Mobil & Masaüstü Testi
```text
@fazlar/faz-5.md dosyasını uygula.
Telefon (Android/iOS) ve PC görünümünü, XSS güvenliğini ve konsol hatalarını kontrol et. TODO_GENEL.md dosyasını güncelle.
```
