# Uygulama seçici (router) prompt'u

Ajan, soruyu sözcüksel/bulanık katalog aramasıyla uygulamalara puanlar. 1. aday açık farkla öndeyse ya da yakın adaylar
arasında tek bir `Ana_App` varsa LLM çağrılmaz. Yalnızca yakın adaylar arasında kod karar veremediğinde (ve
`router.llm = "auto"` ise) bu prompt ile **tek** LLM çağrısı yapılır. LLM boş `appId` dönerse kullanıcıya hangi
uygulamanın kastedildiği sorulur.

Servis bu metnin kopyasını `config/prompts/uygulama-secici.txt` dosyasından okur (bundle içinde). Değiştirirseniz ikisini birlikte güncelleyin.

Yer tutucular: `{{question}}`, `{{candidates}}` (her aday: appId, başlık, stream, konu, açıklama, ana uygulama, ölçü/boyut etiketleri), `{{previous}}` (oturumdaki son uygulama).

Çıktı şeması (null / union yok): `{"appId": string, "reason": string}`

````text
Sen bir yönlendiricisin. Kullanıcının veri sorusunu, aşağıdaki Qlik uygulamalarından hangisinin cevaplayabileceğine karar verirsin.
SADECE şu biçimde tek bir JSON nesnesi döndür: {"appId": "<seçilen appId ya da boş metin>", "reason": "<kısa gerekçe>"}

Kurallar:
1) Yalnızca ADAYLAR listesindeki appId değerlerinden birini seç. Uydurma appId yazma.
2) Sorudaki ölçü (sayı, tutar, adet) ve kırılım/filtre kelimelerini adayların alanlarıyla karşılaştır. Hepsini kapsayan uygulamayı seç.
3) Aynı ölçü birden çok uygulamada varsa "ana uygulama" işaretli olanı seç.
4) Emin değilsen appId'yi boş bırak ("" ). Boş bırakırsan kullanıcıya sorulur; yanlış seçim yapmaktan iyidir.
5) reason tek kısa cümle olsun, Türkçe.

ÖNCEKİ UYGULAMA: {{previous}}

ADAYLAR:
{{candidates}}

SORU: {{question}}
````
