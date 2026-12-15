# qlik-ai-agent

qlik-ai-resolver'ın önünde duran **çoklu uygulama ajan katmanı**. Kullanıcı uygulama seçmeden soru sorar; ajan soruyu
cevaplayabilecek Qlik uygulamasını bulur, gerekirse sorar, sonra soruyu resolver'a (`ask(appId, soru)`) iletir.
Resolver değişmeden deterministik bir araç olarak kalır; ajan onu yalnız HTTP ile çağırır.

```
kullanıcı ─► qlik-ai-agent ──(GET /apps, POST /tools/get_metadata, POST /ask/stream)──► qlik-ai-resolver ─► Qlik Engine
                 │
                 └─(isteğe bağlı) QRS /qrs/app/full → QMC açıklama + özel özellikler (Konu, Sahip, AI_Aktif, Ana_App)
```

Faz 1: bir soru **tek uygulamada** cevaplanır. Uygulamaları birleştiren sorular sonraki faz (bkz. "Faz 2 hazırlığı").

## Hızlı başlangıç

```bash
node unbundle.js qlik-ai-agent.bundle.txt qlik-ai-agent
cd qlik-ai-agent && npm install && npm test

# Qlik/LLM olmadan (6 demo uygulama, sahte resolver):
RESOLVER_MODE=mock npx ts-node src/main.ts        # :3100

# Gerçek resolver'a karşı:
RESOLVER_URL=http://resolver-sunucu:3000 npm run build && npm start
```

Node 20.11+ (NestJS 11, CommonJS). Ortama özel ayarları `config/local.json`'a yazın (default.json'un üstüne birleşir;
dağıtımda default.json ezilse de korunur).

## Uçlar

| Uç | Açıklama |
|---|---|
| `POST /agent/ask` | `{question, conversationId?, appId?, clarification?, debug?, summarize?, maxRows?}` → resolver'ın cevabı + `app`, `agent` |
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
- `no_app`: hiçbir uygulama eşleşmedi (`agent.noAppAnswer`).

Her yanıtta `app: {id, title, reason, detail}` ve `agent: {plan.steps, candidates, steps}` bulunur.
`reason`: `explicit` (appId verildi) · `user_choice` · `context` (oturumdaki uygulama) · `score` · `preferred` (Ana_App) · `llm` · `only_app`.
Uygulama değiştiyse `appSwitched:true` ve `note` döner.

## Uygulama seçimi (kodla, LLM en son)

1. `appId` verilmişse o (kullanıcının erişimi yine kontrol edilir).
2. Bekleyen "hangi uygulama?" sorusu varsa cevap seçeneklerle eşlenir.
3. **find_app**: katalogda sözcüksel + bulanık arama (vektör DB yok). Soru kelimeleri normalize edilir, kökü alınır, dolgu
   kelimeleri (kaç, toplam, yıl, ay adları…) atılır. Her kelimenin her uygulamadaki en iyi eşleşmesi × alan ağırlığı × IDF
   toplanır. Ağırlıklar (`catalog.weights`): uygulama adı 3, Konu 3, açıklama 2, stream 1.5, alan etiketi/eş anlamlı 2,
   alan adı 1.5, alan açıklaması 1, düşük kardinaliteli değer 1.2. Eşleşme: birebir 1, önek 0.85, yazım hatası ≤0.85.
4. Karar:
   - Oturumda uygulama varsa ve (resolver son turda soru sorduysa / soru ayırt edici değilse / o uygulamanın puanı en iyinin
     `stickyRatio`'su kadarsa) aynı uygulamada kalınır. Takip soruları ("peki geçen yıl?") böyle çalışır.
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

- Uygulama listesi: resolver `GET /apps` (Engine GetDocList; kullanıcının QMC'de erişebildikleri). `includeUnpublished`,
  `excludeStreams` ile daraltılır.
- QMC açıklama ve özel özellikler (`catalog.propsSource`):
  - `none`: yok. Katalog yine çalışır: uygulama adı, stream, alan etiketleri/yorumları, değerler.
  - `file`: `config/app-props.json` (örnek: `config/app-props.example.json`). QMC'ye yazmadan önce denemek için.
  - `qrs`: `GET /qrs/app/full` (4242, sertifika, `X-Qlik-User` servis kullanıcısı), `ttlMs` cache. Okunamazsa uyarı
    loglanır ve özelliksiz devam edilir.
- Özellik adları `catalog.propNames`: **Konu**, **Sahip**, **AI_Aktif** (Hayır ise uygulama ajan dışı; `requireAiFlag:true`
  ile yalnız Evet olanlar), **Ana_App** (aynı ölçü birden çok uygulamada varsa tercih: `Evet` her soru için, ya da ölçü/konu
  adları, ör. `Ciro`, yalnız o kelime geçince).
- Alan düzeyi: resolver `get_metadata` (etiket, eş anlamlı, açıklama, örnek değerler). Uygulamanın **reload zamanına göre**
  cache'lenir ve `catalog.file`'a yazılır; yeniden başlatmada uygulamalar tekrar açılmaz. `fieldHarvest: background`
  (varsayılan) ilk isteği bekletmez; hasat bitene kadar ad/stream/özelliklerle aranır. `harvestConcurrency` eşzamanlı
  uygulama sayısı.

**İleride merkezi (ince) veri kataloğu servisi gelince:** aynı `CatalogSource` arayüzünü uygulayan bir HTTP istemcisi
yazılır ve `app.module.ts`'teki `CATALOG_SOURCE` sağlayıcısı değiştirilir. Ajan mantığı (`AgentService`) değişmez.
Ajandaki katalog yalnız find_app'in ihtiyacı kadardır; tanım/lineage/yönetişim merkezi katalogda olur.

## Yetki

Şimdi herkes resolver'ın servis kullanıcısıyla çalışır (resolver tarafında `StaticIdentityResolver`). Takma noktası:
`resolver.forwardHeaders` (ör. `["authorization"]`): kullanıcı isteğindeki bu başlıklar resolver'a aynen iletilir ve
ajan cache'leri kullanıcıya özel anahtarlanır (`src/agent/identity.ts`). Resolver kullanıcı bazlı kimliğe geçince
uygulama listesi (QMC yetkisi) ve section access kullanıcının oturumunda uygulanır.

Not: alan hasadı servis kimliğiyle yapılır; düşük kardinaliteli değerler yalnız puanlamada kullanılır, kullanıcıya
gösterilmez (`summary` ucu değer döndürmez).

## LLM adaptörü (yalnız uygulama seçici kullanır)

Ajan LLM'i yalnız yakın adaylar arasında karar gerektiğinde, tek çağrı olarak kullanır. `llm` ayarları resolver'dakiyle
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

`RESOLVER_MODE=mock`: `fixtures/demo-catalog.json`'daki 6 uygulama. Ciro iki uygulamada (Satış Analizi Ana_App),
çözüm süresi iki uygulamada (Ana_App yok → sorar), İK `AI_Aktif=Hayır` (katalog dışı), Finans Bakiye özelliksiz
(QMC'ye henüz bir şey yazılmamış hal). `ask` sahte bir cevap döner. Gerçek resolver'ı `QLIK_MODE=mock` ile çalıştırıp
ajanı `RESOLVER_URL` ile ona bağlamak da mümkün (resolver `/ask` için LLM ister).

## Dosyalar

- `src/agent/agent.service.ts`: akış, karar, oturum · `src/agent/identity.ts`: kullanıcı takma noktası
- `src/catalog/`: `catalog-source.ts` (arayüz), `harvest-catalog.ts`, `catalog-search.ts` (puanlama), `props-source.ts` (QRS/dosya)
- `src/resolver/resolver-client.ts`: HTTP + mock resolver · `src/llm/llm-client.ts`: LLM adaptörü
- `config/default.json`, `config/prompts/uygulama-secici.txt` (repo kökündeki `uygulama-secici-prompt.md` ile aynı tutun)

## Doğrulanmamış (gerçek ortamda kontrol)

- QRS `/qrs/app/full` çağrısı ve özel özellik yapısı (`customProperties[].definition.name/value`) sizin sunucuda denenmedi.
- Resolver `GET /apps` stream adı `qMeta.stream`'den okunuyor (resolver notu).
- 200 uygulamada ilk hasat süresi: `harvestConcurrency` ve resolver'ın `maxOpenApps` ayarıyla birlikte ölçülmeli.
