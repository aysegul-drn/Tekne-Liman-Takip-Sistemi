# SmartPort IoT – Akıllı Tekne Liman Takip Sistemi

Arduino UNO tabanlı akıllı liman sistemi ve web kontrol/radar paneli.

## Dosyalar

| Dosya | Açıklama |
|-------|----------|
| `index.html` | Web arayüzü (GitHub Pages ile yayınlanır) |
| `smartport_iot.ino` | Arduino UNO kodu |

## Web Paneli

- **Simülasyon modu:** Arduino bağlı değilken mesafe kaydırıcısıyla tüm sistem test edilebilir.
- **Arduino bağlantısı:** Bilgisayarda **Chrome** veya **Edge** ile siteyi açıp "Arduino Bağlan (USB/COM)" butonuna basın (Web Serial, 9600 baud).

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
