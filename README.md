# qlik-ai-agent

qlik-ai-resolver'ın önünde duran **çoklu uygulama ajan katmanı**. Kullanıcı uygulama seçmeden soru sorar; ajan soruyu
cevaplayabilecek Qlik uygulamasını bulur, gerekirse sorar, sonra soruyu resolver'a (`ask(appId, soru)`) iletir.
Resolver değişmeden deterministik bir araç olarak kalır; ajan onu yalnız HTTP ile çağırır.

```
kullanıcı ─► qlik-ai-agent ──(GET /apps, POST /tools/get_metadata, POST /ask/stream)──► qlik-ai-resolver ─► Qlik Engine
                 │
                 └─(isteğe bağlı) QRS /qrs/app/full → uygulama listesi/reload zamanı ya da QMC özellikleriyle düzeltme
```

Faz 1: bir soru **tek uygulamada** cevaplanır. Uygulamaları birleştiren sorular sonraki faz (bkz. "Faz 2 hazırlığı").

## Hızlı başlangıç

```bash
node unbundle.js qlik-ai-agent.bundle.txt qlik-ai-agent
cd qlik-ai-agent && npm ci && npm test     # npm ci: lock dosyasındaki sürümler (resolver ile aynı); npm install daha yeni sürüm çekebilir

# Qlik/LLM olmadan (7 demo uygulama, sahte resolver):
RESOLVER_MODE=mock npx ts-node src/main.ts        # :3100

# Gerçek resolver'a karşı (QMC AI_Aktif kapısı için QRS adresi ve certs/ altında sertifikalar):
RESOLVER_URL=http://resolver-sunucu:3000 QRS_URL=https://qlik-sunucu:4242 npm run build && npm start
# kapısız (tüm uygulamalar): CATALOG_GATE=none
```

Node 20.11+ (NestJS 11, CommonJS). Ortama özel ayarları `config/local.json`'a yazın (default.json'un üstüne birleşir;
dağıtımda default.json ezilse de korunur).

## Uçlar

| Uç | Açıklama |
|---|---|
| `POST /agent/ask` | `{question, conversationId?, appId?, clarification?, action?, suggestions?, debug?, summarize?, maxRows?}` → resolver'ın cevabı + `app`, `agent` |
| `POST /agent/ask/stream` | Aynısı, SSE: ajan olayları (`stage`, `call`, `app`) + resolver olayları (`source:"resolver"`), sonda `result` / `error` |
| `POST /agent/ask/reset` | `{conversationId}` oturumu sil |
| `POST /agent/tools/find_app` | `{question, limit?}` → puanlı adaylar ve eşleşen kelimeler (araç olarak da kullanılabilir) |
| `GET /agent/apps` | Kullanıcının görebildiği, ajana açık uygulamalar (`?fields=1` alan etiketleriyle) |
| `GET /agent/apps/:appId/summary` | get_app_summary: başlık, stream, açıklama, konu, Ana_App, ölçü/boyut/tarih etiketleri (değerler yok) |
| `POST /agent/catalog/refresh` | `{appId?}` hasat cache'ini boşalt |
| `GET /health` | Durum + katalog istatistikleri |

Yanıt durumları: resolver'ınkiler (`answered`, `clarify`, `rejected`, …) ve ajanınkiler:
- `clarify` + `clarifyKind:"app"`: hangi uygulama? `options` uygulama adları. Kullanıcı adı, numarayı (1, 2…) ya da
  `clarification` alanında seçeneği gönderir; bekleyen soru seçilen uygulamada çalışır.
- `info` + `infoKind: "apps" | "find_app"`: uygulamaların kendisi soruldu (aşağıda). Oturumdaki uygulama değişmez.
- `no_app`: hiçbir uygulama eşleşmedi (`agent.noAppAnswer`).

Her yanıtta `app: {id, title, reason, detail}` ve `agent: {plan.steps, candidates, steps}` bulunur.
`reason`: `explicit` (appId verildi) · `suggestion` (devam önerisi) · `user_choice` · `context` (oturumdaki uygulama) · `score` · `preferred` (Ana_App) · `llm` · `only_app`.
Uygulama değiştiyse `appSwitched:true` ve `note` döner.

## Devam önerileri

Resolver yanıtındaki `turnId` ve `suggestions` olduğu gibi döner. Düğmeye basılınca istemci `action: {turnId, suggestionId}` ile
yanıttaki `app.id`'yi `appId` olarak gönderir. Ajan uygulama seçmez ve LLM çağırmaz; kullanıcının erişimini denetleyip isteği aynı
uygulamaya ve aynı resolver konuşmasına iletir. `appId` gelmezse oturumun son uygulaması kullanılır. `suggestions: false` da
resolver'a iletilir (kullanıcı önerileri kapattı).

## Uygulama soruları

"Hangi uygulamalara yetkim var?" ve "İzin verisi hangi uygulamada?" sorularını ajan cevaplar, resolver'a gitmez.

- **Tür:** mesajda uygulama/rapor/dashboard ve bir soru kelimesi varsa kısa bir LLM çağrısı karar verir (`llm.steps.appQuestion`); LLM yoksa açık kalıplara bakılır. "Satış uygulamasında geçen ay ciro" veri sorusu olarak kalır.
- **Bilgi:** yalnız kullanıcının erişebildiği ve ajana açık uygulamalar. Ad, açıklama, konu, stream, son yükleme katalogdan gelir. Açıklama yoksa "Açıklaması girilmemiş" yazılır.
- **Yazım:** LLM yazar (`llm.steps.appAnswer`), kod ad, açıklama, sayı ve tarihleri denetler. İkinci denemede de hatalıysa kodun metni gösterilir. `agent.appInfo.listRows` (20) üstündeki listelerde tabloyu kod yazar.
- **Yetki:** alan değerleri servis kimliğiyle toplandığı için kullanıcı kimliği iletiliyorsa (`resolver.forwardHeaders` doluysa) yalnız bir değerden eşleşen uygulama "hangi uygulamada" cevabına girmez.
- Oturumda uygulama yokken hiçbir uygulamaya uymayan "neler sorabilirim" ya da "veri ne zaman yüklendi" sorusuna uygulama listesiyle cevap verilir. Oturumda uygulama varsa soru o uygulamaya (resolver'a) gider.

## Uygulama seçimi (kodla, LLM en son)

1. `appId` verilmişse o (kullanıcının erişimi yine kontrol edilir).
2. Bekleyen "hangi uygulama?" sorusu varsa cevap seçeneklerle eşlenir.
3. **find_app**: katalogda sözcüksel + bulanık arama (vektör DB yok). Soru kelimeleri normalize edilir, kökü alınır, dolgu
   kelimeleri (kaç, toplam, yıl, ay adları…) atılır. Her kelimenin her uygulamadaki en iyi eşleşmesi × alan ağırlığı × IDF
   toplanır. Ağırlıklar (`catalog.weights`): uygulama adı 3, Konu 3, açıklama 2, stream 1.5, alan etiketi/eş anlamlı 2,
   alan adı 1.5, alan açıklaması 1, düşük kardinaliteli değer 1.2. Eşleşme: birebir 1, önek 0.85, yazım hatası ≤0.85.
4. Karar:
   - Oturumda uygulama varsa aynı uygulamada kalınır, şu durumlar hariç: başka bir uygulamanın puanı `minScore` üstünde ve
     öncekinin en az `switchRatio` (1.3) katıysa uygulama değişir. Soru ayırt edici değilse (en iyi puan `minScore` altı,
     ör. "peki geçen yıl?") ya da resolver son turda soru sorduysa kalınır (resolver sorduysa ve önceki uygulama soruyla hiç
     eşleşmiyorsa yine değişir). Kalma nedeni ve puanlar `app.detail`'de, tüm adaylar debug panelinde `find_app` yanıtında.
   - En iyi puan `minScore` altındaysa `no_app`.
   - 1. aday 2.'den `ratio` kat yüksekse seçilir.
   - Yakın adaylardan yalnız biri Ana_App ise o seçilir.
   - Hâlâ yakınsa ve `router.llm = "auto"` ise **tek** LLM çağrısı (prompt: `uygulama-secici-prompt.md`), boş/geçersiz
     cevapta kullanıcıya sorulur. `"never"`: LLM çağrılmaz, doğrudan sorulur.
5. **ask**: resolver `POST /ask/stream` (ya da `/ask`). Resolver konuşma kimliği `oturum~appId` olur; uygulama değişip
   geri dönülürse her uygulamanın kendi bağlamı korunur.

Sınırlar: `agent.maxSteps` (araç çağrısı sayısı), `agent.timeoutMs` (tüm tur). İstemci bağlantıyı kapatırsa ("Durdur")
resolver çağrısı da kesilir.

## Katalog

`CatalogSource` arayüzü (`src/catalog/catalog-source.ts`) ajanın katalogla tek temas noktasıdır: `listApps`, `search`
(find_app), `getAppSummary`, `refresh`. Şimdiki uygulaması **HarvestCatalogSource**:

- **Kapı: QMC'de AI_Aktif** (`catalog.gate`, varsayılan `qrs-property`). Yalnız QMC'de `AI_Aktif = Evet` özel özelliği
  olan uygulamalar taranır. Bunlar tek QRS çağrısıyla bulunur:
  `GET /qrs/app/full?filter=customProperties.definition.name eq 'AI_Aktif'`, sonra değer kodda kontrol edilir. Sonuç
  `qrs.ttlMs` (10 dk) cache'lenir. Work, QVD üretim ve kullanılmayan uygulamalar hiç açılmaz, `get_metadata` çağrılmaz.
  Özellik adı ve kabul edilen değerler `catalog.gateProperty` ayarında. QRS okunamazsa son sonuç kullanılır. Hiç sonuç
  yoksa hata verilir, kapı kapalı kalır. `qrs.url` (`QRS_URL`) ve sertifikalar (`certs/`) gerekir. Kapısız çalışmak için
  `catalog.gate = "none"` (`CATALOG_GATE=none`) kullanılır; bu durumda kullanıcının gördüğü tüm uygulamalar taranır.
  Mock modda kapı `fixtures/demo-catalog.json` içindeki `qmc` özelliklerinden okunur.
- **Uygulama bilgisi script'te** (kapıdan geçen uygulamalar için birincil kaynak). `vAI_Aktif = 'Hayır'` uygulamayı içeriden dışlar. Uygulamanın load script'ine `LET` ile yazılır (script tasarımcısı bunu üretir); resolver
  `get_metadata` yanıtında `appVariables` olarak döner, ajan hasatta okur:

  ```
  LET vAI_Aktif = 'Evet';          // Hayır: ajan bu uygulamayı kullanmaz (yoksa kullanır)
  LET vAI_Konu = 'Olay, Talep';    // virgülle birden çok konu
  LET vAI_Aciklama = 'Olay ve talep kayıtları, çalışan izinleri.';
  LET vAI_AnaApp = 'Olay Sayısı';  // aynı ölçü birden çok uygulamada: Evet (her soruda) ya da ölçü/konu adları (yalnız o kelime geçince)
  LET vAI_Sahip = 'AI ekibi';
  ```

  Adlar `catalog.variableNames` ile değiştirilebilir. Tam örnek: resolver reposundaki `test-app/qlik-test-app.qvs`.
- **QMC özellikleri (isteğe bağlı, üstüne yazar)** `catalog.propsSource`: `none` (varsayılan) | `file`
  (`config/app-props.json`, örnek `config/app-props.example.json`) | `qrs` (`GET /qrs/app/full`: açıklama + özel özellikler
  Konu, Sahip, AI_Aktif, Ana_App; adlar `catalog.propNames`). Bir değer hem script'te hem QMC/dosyada varsa QMC/dosya
  kazanır (script'e dokunmadan düzeltmek için). QRS okunamazsa uyarı loglanır, script bilgisiyle devam edilir.
- **Uygulama listesi ve reload zamanları** `catalog.appListSource`:
  - `resolver` (varsayılan): resolver `GET /apps` → Engine `GetDocList`. Uygulama açmaz, kullanıcının QMC yetkisiyle döner.
    `appListTtlMs` (60 sn) cache'lenir.
  - `qrs`: kapıdaki QRS çağrısının listesi (yalnız AI_Aktif uygulamalar, servis kullanıcısı). GetDocList pahalı olursa. `qrs.ttlMs` cache.
    Kullanıcı bazlı yetki geldiğinde liste kullanıcının erişimine ayrıca süzülmeli.
  `includeUnpublished`, `excludeStreams` ile daraltılır.
- **Alan düzeyi + değişkenler**: resolver `get_metadata` (etiket, eş anlamlı, açıklama, örnek değerler, `appVariables`).
  Listedeki **reload zamanı** değişmeyen uygulama yeniden okunmaz; değişen uygulama **arka planda** yeniden hasat edilir ve bu
  sırada eski bilgi kullanılır. Hasat `catalog.file`'a yazılır; yeniden başlatmada uygulamalar tekrar açılmaz.
  `fieldHarvest: background` (varsayılan) ilk isteği bekletmez (hasat bitene kadar ad/stream ile aranır), `sync` bekler,
  `off` hiç okumaz. `harvestConcurrency` eşzamanlı uygulama sayısı.
- `requireAiFlag:false` (varsayılan): kapıdan geçip `vAI_Aktif=Hayır` olmayanlar. `true`: ayrıca `vAI_Aktif=Evet` şartı.

**İleride merkezi (ince) veri kataloğu servisi gelince:** aynı `CatalogSource` arayüzünü uygulayan bir HTTP istemcisi
yazılır ve `app.module.ts`'teki `CATALOG_SOURCE` sağlayıcısı değiştirilir. Ajan mantığı (`AgentService`) değişmez.
Ajandaki katalog yalnız find_app'in ihtiyacı kadardır; tanım/lineage/yönetişim merkezi katalogda olur.

## Yetki

Resolver `identity.mode = static` ise herkes resolver'ın servis kullanıcısıyla çalışır. Resolver `qps` modundayken (Qlik virtual proxy oturum çerezi; ayrıntı resolver README'sinde "Kullanıcı kimliği ve section access") ajanda şunlar ayarlanır:

```json
{
  "server": { "corsOrigins": ["https://ai-asistan.sirket.local"] },
  "resolver": {
    "forwardHeaders": ["cookie"],
    "serviceHeaders": { "X-Ai-User": "INTERNAL\\sa_engine", "X-Ai-Secret": "<resolver identity.sharedSecret>" }
  }
}
```

- `forwardHeaders`: kullanıcı isteğindeki bu başlıklar resolver'a aynen iletilir. Tarayıcının Qlik çerezi resolver'a gider; uygulama listesi (QMC yetkisi) ve section access o kullanıcının oturumunda uygulanır. Ajan uygulama seçerken yalnız kullanıcının `GET /apps` listesindeki uygulamalara bakar.
- Kullanıcı anahtarı iletilen başlıkların SHA-256 özetidir, çerez düz metin olarak önbellek anahtarlarına girmez. Ajan oturumu (konuşma) `kullanıcı|conversationId` ile tutulur.
- `serviceHeaders`: katalog toplama (servis kullanıcısı) çağrılarına eklenir, resolver bunları gizli anahtarla doğrular.
- `corsOrigins`: verilirse CORS yalnız bu adreslere ve çerezli (credentials) açılır. Sohbet ekranı ajana çerezle bağlanır. Boşsa eski davranış geçerlidir: her yerden, çerezsiz.

Ortam değişkenleri: `RESOLVER_FORWARD_HEADERS` (virgüllü), `RESOLVER_SERVICE_HEADERS` (JSON), `CORS_ORIGINS` (virgüllü).

Not: alan hasadı servis kimliğiyle yapılır. Düşük kardinaliteli değerler yalnız puanlamada kullanılır, kullanıcıya gösterilmez (`summary` ucu değer döndürmez).

## LLM adaptörü (uygulama seçici ve uygulama soruları)

Ajan LLM'i yakın adaylar arasında karar gerektiğinde ve uygulama sorularında (tür + cevap yazımı) kullanır. `llm` ayarları resolver'dakiyle
aynıdır, ek olarak:

| Ayar | Anlamı |
|---|---|
| `responsePath` | Virgülle birden çok yol: `"content,result,choices.0.message.content"` |
| `errorPath` / `errorCodePath` | Kurum içi wrapper (`result, error, errorcode, content`): `error` doluysa çağrı hata sayılır, kod mesaja eklenir |
| `stream` | Yanıt akış olarak istenir (openai: `stream:true`, template: `{{stream}}`); SSE ve satır satır JSON okunur |
| `streamPath` | Akış parçasındaki metin yolu (varsayılan `choices.0.delta.content,…,content,response,token`) |
| `disableThinking` | Düşünme modu kapalı: openai gövdesine `chat_template_kwargs.enable_thinking=false`; template'te `{{enableThinking}}` |
| `noThinkTag` | Son kullanıcı mesajına ` /no_think` ekler (Qwen3 hibrit modeller) |

`agentLlm`: ajan için ayrı uç (ör. hızlı OpenAI uyumlu uç); verilen alanlar `llm`'in üstüne yazılır.

Her çağrı `router: 5321 ms (ilk bayt 410 ms, 38 karakter, usage …)` biçiminde loglanır. Wrapper ~20-60 sn, aynı modele
akışla bağlanan araç ~1 sn ise fark genelde: düşünme modu açık (çok token üretiliyor), akış yok (tüm cevap bekleniyor),
uzun prompt ya da guided decoding. İlk bayt süresi ile toplam süre bu logda ayrışır.

Wrapper örneği (`config/local.json`):

```json
{ "llm": { "url": "https://llm-wrapper/api/chat", "requestFormat": "template",
  "requestTemplate": { "model": "{{model}}", "prompt": "{{prompt}}", "temperature": "{{temperature}}", "enable_thinking": "{{enableThinking}}" },
  "responsePath": "content,result", "errorPath": "error", "errorCodePath": "errorcode", "disableThinking": true,
  "tls": { "rejectUnauthorized": false } } }
```

Yapılandırılmış çıktı kısıtı (null / union / anyOf yok): seçici çıktısı `{"appId": string, "reason": string}`; boş = `""`.

## Faz 2 hazırlığı (çok uygulamalı sorular)

Her yanıttaki `agent.plan.steps` adımları `appId` taşır (`[{tool:"ask", appId, question}]`). Uygulamaları birleştiren
sorularda plan birden çok adım olacak: ortak (conformed) anahtarla birleştirme ya da bir uygulamadan alınan kümenin
(en fazla 500 değer) diğerinde `filterFrom` filtresi olarak kullanılması. Ajan kodundaki tek-adım varsayımı `ask`
adımıyla sınırlıdır.

## Mock mod

`RESOLVER_MODE=mock`: `fixtures/demo-catalog.json`'daki 7 uygulama (`qmc` = QMC özellikleri; QVD Üretim kapı dışı, hiç açılmaz) (`variables` = script'teki vAI_* değişkenleri).
Ciro iki uygulamada (Satış Analizi `vAI_AnaApp=Evet`), çözüm süresi iki uygulamada (Ana_App yok → sorar), İK
`vAI_Aktif=Hayır` (katalog dışı), Finans Bakiye değişkensiz (henüz bir şey yazılmamış hal). `ask` sahte bir cevap döner. Gerçek resolver'ı `QLIK_MODE=mock` ile çalıştırıp
ajanı `RESOLVER_URL` ile ona bağlamak da mümkün (resolver `/ask` için LLM ister).

## Dosyalar

- `src/agent/agent.service.ts`: akış, karar, oturum · `src/agent/identity.ts`: kullanıcı takma noktası
- `src/catalog/`: `catalog-source.ts` (arayüz), `harvest-catalog.ts`, `catalog-search.ts` (puanlama), `props-source.ts` (QRS/dosya)
- `src/resolver/resolver-client.ts`: HTTP + mock resolver · `src/llm/llm-client.ts`: LLM adaptörü
- `config/default.json`, `config/prompts/uygulama-secici.txt` (repo kökündeki `uygulama-secici-prompt.md` ile aynı tutun);
  `uygulama-sorusu.txt` ve `uygulama-cevaplayici.txt` için de kökte aynı adlı `-prompt.md` dosyaları var
- `src/agent/app-question.ts`: uygulama soruları · `src/agent/fact-check.ts`: cevap denetimi (resolver'daki dosyanın kopyası)

## Gerçek ortamda doğrulananlar

- vAI_* script değişkenleri `openWithoutData` ile açılan uygulamadan okunabiliyor (2026-12-15). Uygulama veriyle yalnız
  veriye dokunan işlemlerde (ör. örnek değer çekme) açılıyor.

## Doğrulanmamış (gerçek ortamda kontrol)

- QRS `/qrs/app/full` çağrısı ve özel özellik yapısı (`customProperties[].definition.name/value`) sizin sunucuda denenmedi.
- Resolver `GET /apps` stream adı `qMeta.stream`'den okunuyor (resolver notu).
- 200 uygulamada ilk hasat süresi: `harvestConcurrency` ve resolver'ın `maxOpenApps` ayarıyla birlikte ölçülmeli.
