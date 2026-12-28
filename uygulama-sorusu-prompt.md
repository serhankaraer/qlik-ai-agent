# Uygulama sorusu ayırıcı prompt'u

Mesajda "uygulama", "rapor", "dashboard" gibi bir kelime ve soru kelimesi varsa tek ve kısa bir LLM çağrısıyla sorunun uygulamaların kendisiyle mi, veriyle mi ilgili olduğu belirlenir (`llm.steps.appQuestion`). Diğer sorularda çağrılmaz. LLM yoksa ya da hata verirse kod açık kalıplara bakar.

Yer tutucular: `{{previous}}`, `{{question}}`. Çıktı şeması (null / union yok): `{"kind": string, "topic": string}`

Servis bu metnin kopyasını `config/prompts/uygulama-sorusu.txt` dosyasından okur (bundle içinde). Değiştirirseniz ikisini birlikte güncelleyin.

````text
Kullanıcı, birden çok Qlik uygulamasındaki verilere soru sorabildiği bir asistanla konuşuyor. Mesajın UYGULAMALARIN KENDİSİNİ mi, yoksa veriyi mi sorduğuna karar ver.
SADECE şu biçimde tek bir JSON nesnesi döndür: {"kind": "list"|"find"|"none", "topic": "<konu ya da boş metin>"}

- "list": hangi uygulamaları görebildiğini / kullanabildiğini soruyor. "Hangi uygulamalara yetkim var?", "Uygulamaları listele". topic "".
- "find": bir konunun, ölçünün ya da alanın hangi uygulamada olduğunu soruyor. "İzin verisi hangi uygulamada?" → topic "izin". "Çözüm süresine hangi rapordan bakabilirim?" → topic "çözüm süresi".
- "none": diğer her şey:
  * veri sorusu ("Satış uygulamasında geçen ay ciro ne kadar?", "Hangi uygulamada en çok olay açıldı?": burada uygulama, verideki bir alandır),
  * tek bir uygulamanın içeriği ("Bu uygulamada neler sorabilirim?", "Bu uygulamada hangi ölçüler var?").
Emin değilsen "none" yaz.

ÖNCEKİ SORU: {{previous}}
MESAJ: {{question}}
````
