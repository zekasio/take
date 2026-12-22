# RBX Web Engine

Roblox uyumlu, tarayıcıda çalışan, yüksek FPS odaklı 3D oyun motoru.
`.rbxl` (binary) ve `.rbxlx` (XML) haritalarını doğrudan açar. TypeScript + Vite + Three.js (WebGL2) kullanır.

## Hızlı başlangıç

```bash
npm install
npm run dev       # http://localhost:3000
npm run build     # üretim çıktısı: dist/
npm test          # parser + fizik birim testleri
```

Açılışta `public/maps/mini.rbxlx` otomatik yüklenir. Harita yoksa yerleşik arena açılır; oyun her zaman hemen denenebilir.

## Vercel'de tek tıkla yayın

1. [vercel.com/new](https://vercel.com/new) sayfasında GitHub deposunu içe aktar.
2. Framework: **Vite** (otomatik algılanır). Build komutu `npm run build`, çıktı klasörü `dist`.
3. **Deploy**'a bas. Ek ayar veya sunucu gerekmez. `vercel.json` SPA yönlendirmesini ve önbellek başlıklarını ayarlar.

İsteğe bağlı ortam değişkenleri için `.env.example` dosyasına bak. Değer girmezsen uygulama WebRTC / yerel modda çalışır.

## Kendi haritanı ekleme

**Yöntem 1 – sürükle bırak:** `.rbxl` veya `.rbxlx` dosyasını oyun penceresine bırak. Aynı dosyayı **Ayarlar → Harita → Dosya seç** ile de açabilirsin.

**Yöntem 2 – varsayılan harita:** Dosyanı `public/maps/` altına koy. Açılışta yüklenmesi için `src/engine/engine.ts` içindeki `DEFAULT_MAP_URL` değerini değiştir:

```ts
const DEFAULT_MAP_URL = '/maps/senin-haritan.rbxlx';
```

**Desteklenen nesneler:** `Workspace`, `Folder`, `Model`, `Part`, `WedgePart`, `CornerWedgePart`, `TrussPart`, `MeshPart`, `SpawnLocation`, `Decal`, `Texture`, `Lighting`, `Sky`, `PointLight`, `SpotLight`.
**Özellikler:** `CFrame`, `Size`, `Color3` / `Color3uint8`, `BrickColor`, `Transparency`, `CanCollide`, `Anchored`, `Material`.

**Sınırlar:** `rbxassetid://` mesh ve texture görselleri tarayıcıda CORS ve kimlik doğrulama nedeniyle yüklenmez. Bu parçalar ölçüsüne uygun blok olarak, decal'lar düz renk olarak gösterilir. Desteklenmeyen bir nesne motoru çökertmez; uyarı panelinde/toast'ta görünür.

Binary `.rbxl` dosyaları için chunk tabanlı okuyucu (`INST`, `PROP`, `PRNT`, `SSTR`) ve LZ4 / ZSTD açıcı vardır. XML `.rbxlx` dosyaları DOM gerektirmeyen kendi okuyucusuyla açılır (Node testlerinde de çalışır).

## Kontroller

| Girdi | İşlev |
| --- | --- |
| WASD / oklar | Hareket |
| Space | Zıplama |
| Sol Shift | Koşma |
| Fare sürükle veya pointer lock | Kamera |
| Tekerlek | Zoom (1. şahsa kadar) |
| V | 1. şahıs |
| L | Shift-Lock |
| Enter veya `/` | Sohbet |
| F2 | Debug HUD (FPS, draw call, üçgen, ping) |

Mobil: sol tarafta sanal joystick, sağ alanda kamera kaydırma, Zıplama / Shift-Lock / görünüm / tam ekran butonları. Yatay ekran ve tam ekran desteklenir.

## Avatar modlama

**Avatar** butonunu aç:

- 6 vücut parçası rengi: HEX seçici ve klasik Roblox paleti.
- Yüz, gömlek ve pantolon için URL veya yerel dosya yükleme.
- Blok tabanlı aksesuarlar (şapka, saç, sırt, omuz, yüz) ve `.glb` / `.obj` model yükleme. Her aksesuar için boyut, konum, dönüş ayarı Roblox weld mantığıyla eklem noktasına uygulanır.
- Avatar yapılandırmasını JSON olarak indir / yükle, `localStorage`'a kaydet.
- Kullanıcı adı yazıp **Kullanıcı adından avatar çek** düğmesine bas: vücut renkleri, yüz, gömlek ve pantolon doğrudan R6 karaktere uygulanır.

### Roblox avatar proxy (Vercel)

Tarayıcı Roblox API'sine CORS yüzünden doğrudan erişemez. Bu yüzden iki Vercel fonksiyonu vardır:

- `GET /api/roblox-avatar?username=<ad>` (veya `?userId=<id>`): kullanıcı ID'si, vücut renkleri, kıyafet ve aksesuar listesi JSON olarak döner. Kullanıcı yoksa `404` ve `{ "error": "..." }` döner.
- `GET /api/roblox-asset?id=<assetId>`: kıyafet, yüz, texture ve mesh dosyasını açık CORS başlıklarıyla proxy'ler.

Oturum gerekli asset'ler için `ROBLOX_COOKIE` ortam değişkenine `.ROBLOSECURITY` cookie değerini gir (Vercel > Settings > Environment Variables). Şifreyle sunucu tarafı giriş yapılamaz: Roblox giriş ucunda captcha ve 2FA ister. Cookie'yi koda veya repoya yazma.

Proxy yoksa (örneğin `vite dev`) adaptör doğrudan Roblox API'sini dener, o da engellenirse varsayılan görünüme güvenli geri döner.

R6 oranları kullanılır. Rig `src/avatar/rig.ts` içinde temiz bir yapıdadır; R15 eklemek için ayrı bir rig sınıfı eklemek yeterlidir. Yürüme, koşma, zıplama, düşme ve idle animasyonları prosedüreldir.

## Çevrimiçi oda (Vercel uyumlu)

- **Yerel oda (sekmeler):** Aynı tarayıcıda yeni bir sekmede oyunu aç ve aynı düğmeye bas. BroadcastChannel üzerinden anında eşleşir.
- **WebRTC P2P:** Oda sahibi "WebRTC oda kur"a basar, üretilen davet kodunu (veya davet linkini) paylaşır. Konuk kodu yapıştırıp katılır, üretilen cevap kodunu oda sahibi yapıştırır. Sunucu gerekmez, Vercel statik hosting yeterlidir. Oda sahibi sırayla birden fazla davet kodu üretebilir (en fazla 7 konuk).
- **Harici WebSocket (opsiyonel):** `VITE_WS_SIGNALING_URL` tanımlarsan oda koduyla harici sunucuya bağlanır.

Snapshot gönderimi ~18 Hz'dir. Karşı oyuncular 120 ms gecikmeli interpolasyonla titreşimsiz görünür. Avatar değişiklikleri, sohbet mesajları ve katılma/ayrılma bilgileri otomatik senkronize edilir. Oda sahibi yüklediği haritayı (4 MB'a kadar) parçalı olarak konuklara aktarır.

Ağ katmanı `NetworkTransport` arayüzüyle soyutlanmıştır (`src/network/types.ts`). Yeni bir taşıma eklemek için bu arayüzü uygula.

## Performans

`Ultra`, `Dengeli`, `Performans`, `Potato` modları vardır. Varsayılan mod cihaza göre seçilir.

- Statik parçalar aynı geometri/materyal ve 64 stud'luk bölgeler içinde `InstancedMesh` ile birleştirilir. Draw call sayısı düşer.
- Frustum culling + mesafe bazlı batch culling + görüş mesafesi uygulanır.
- Dinamik gölgeler mobilde varsayılan kapalıdır; Ultra modda açılır.
- DPR otomatik ölçeklenir: FPS düşünce çözünürlük kademeli iner, FPS toparlanınca geri çıkar.
- Sabit adımlı fizik (1/60 s) ve delta clamp vardır. Çarpışma spatial hash grid + OBB çözümleme ile yapılır.
- Işık sayısı moda göre sınırlıdır.

Potato modu: gölge kapalı, basit materyaller, 0.5–0.75 DPR, düşük görüş mesafesi.

## Klasör yapısı

```
src/
  engine/    renderer, sahne batching, fizik, oyuncu, kamera, kalite, HUD
  parser/    .rbxl binary + .rbxlx XML okuyucu, harita dönüştürücü
  avatar/    R6 rig, modlama tipleri, kayıt, adaptör
  network/   taşıma katmanları, snapshot/interpolation, sohbet
  ui/        sohbet, avatar paneli, ayarlar, mobil kontroller, CSS
public/maps/ mini.rbxlx örnek harita
tests/       parser ve fizik birim testleri
```

## Komutlar

```bash
npm run typecheck
npm run build
npm test
```
