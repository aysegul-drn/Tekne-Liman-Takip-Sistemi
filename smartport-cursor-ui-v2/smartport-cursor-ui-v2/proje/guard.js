// GitHub Pages "frame-ancestors" başlığı gönderemediği için tıklama hırsızlığına (clickjacking) karşı sayfa başka bir sitenin çerçevesinde açılmaz.
if (window.top !== window.self) {
  document.documentElement.classList.add('framed');
  try { window.top.location.replace(window.location.href); } catch (e) {}
}
