## Current state

Verifikasi dilakukan sebelum plan ditulis; semua klaim di bawah punya sumber.

- Layout discovery extension: `~/.pi/agent/extensions/*.ts`, `*/index.ts`, atau `*/package.json` dengan field `pi.extensions`; paket juga bisa memakai direktori konvensional `extensions/` (`docs/extensions.md:127-135`, `docs/packages.md:35-40,118-130`). Source lokal dimuat dari path aslinya tanpa disalin.
- Hook `input` dijalankan dan di-await sebelum turn dimulai, termasuk untuk prompt dari RPC/pi-web (`source: "rpc"`); hasilnya `continue | transform | handled` (`docs/extensions.md:1114-1160`, `dist/core/agent-session.js` `_runInputHandlers`).
- `pi.setThinkingLevel(level)` mengubah level sesi dan mencatatnya ke histori; nilainya di-clamp ke kemampuan model (`docs/extensions.md:1954-1965`).
- `getSupportedThinkingLevels(model)` ada di `@earendil-works/pi-ai/models` dan modul itu tersedia untuk extension (`dist/core/extensions/virtual-modules.js`); implementasinya memfilter `off, minimal, low, medium, high, xhigh, max` menurut `reasoning` dan `thinkingLevelMap` (`pi-ai/dist/models.js:702-712`).
- Classifier: `ctx.modelRegistry.findOfType("classifier", provider, id)` + `ctx.modelRegistry.classify(model, { state, questions })` (`docs/models.md:185`, `model-registry.d.ts:47`); contoh pemakaian ada di `examples/extensions/jev-router.ts`. Panggilan ini menambah latency sebelum token pertama (`docs/virtual-models.md:112`).
- `pi.appendEntry(customType, data)` menulis entri `custom` yang tidak masuk konteks LLM; pi-web hanya merender `custom_message`, bukan `custom` (`lib/session-reader.ts:763-767`), jadi state ini tak terlihat di transkrip.
- Kondisi mesin ini (probe nyata lewat `createAgentSessionServices` → `getAvailableOfType("classifier")`): katalog berisi 60+ classifier, tetapi **tidak ada satu pun yang punya kredensial**. `~/.pi/agent/auth.json` hanya berisi `opencode-go` dan `deepseek`; `models.json` memuat `oc/jev-1.13-free` sebagai **chat model** lewat 9router (`http://127.0.0.1:4102/v1`, api `openai-completions`), dan `models.json` tidak mendukung deklarasi model bertipe classifier.
- pi-web memakai daftar level hardcoded (`components/ChatInput.tsx:319-323`) dan per-model dari `getSupportedThinkingLevels` (`app/api/models/route.ts:63`); perintah `prompt` tidak membawa level (`hooks/useAgentSession.ts:2392-2396`), sehingga perubahan level oleh plugin tidak ditimpa per pesan.
- Tooling: `bun 1.4.4` tersedia; pi `1.5.2`; `@types/bun` belum diverifikasi ada/tidak, jadi scaffold harus memasangnya.

## Design

- Proyek standalone di `~/Documents/mcp-app/jev-thinking-decision` (bukan repo pi-web, bukan `~/.pi/agent`), memakai bun + TypeScript seperti konvensi mcp-app. Alasan: tidak ikut merge upstream pi-web dan tidak bercampur dengan sessions/auth.json.
- Pisahkan inti murni dari wiring: `src/levels.ts`, `src/config.ts`, `src/decide.ts` tidak mengenal pi sehingga bisa diuji dengan `bun test` tanpa runtime agent; `extensions/jev-decision.ts` adalah satu-satunya tempat impor pi. Alasan: unit test cepat, kontrak jelas, dan import host-provided paket tetap di satu titik.
- Keputusan berupa **band**, bukan level literal: `light | standard | deep`. Band dipetakan ke level konkret dengan ranking di antara level yang didukung model: `light` = indeks 0, `standard` = `round((n-1)/2)`, `deep` = indeks terakhir, dengan `off` dibuang dari kandidat. Alasan: satu skala keputusan tetap valid untuk model dengan himpunan level berbeda.
- Tiga transport, dipilih dari env dengan prioritas tetap: `JEV_CLASSIFIER="provider/model"` (classifier pi) → `JEV_PROVIDER` + `JEV_MODEL` (baseUrl/key dari provider pi, termasuk `models.json`) → `JEV_BASE_URL` + `JEV_MODEL` (+ `JEV_API_KEY` opsional). Alasan: user menentukan endpoint/key/model sendiri tanpa mengubah kode.
- Persistensi mode: `pi.appendEntry("jev-decision", { enabled })` pada setiap toggle, dibaca dari `getBranch()` saat `session_start`. Alasan: mengikuti percabangan sesi, tidak butuh file state global, dan tak terlihat di transkrip.
- Umpan balik UI: `ctx.ui.setStatus("jev", "Jev → <level>")` + satu notice saat konfigurasi bermasalah. Alasan: pi-web menampilkan status extension di `components/ExtensionStatusBar.tsx`, dan label di dropdown level memang di luar jangkauan plugin.
- Verifikasi runtime memakai `createAgentSessionServices({ cwd: "/tmp", agentDir: <temp>, resourceLoaderOptions: { additionalExtensionPaths: [<entry>] } })` dan mengecek `extensions[].path` + `errors[]`. Alasan: memuat extension nyata tanpa sesi agent, tanpa biaya model.

## Phases

### phase_0: Fondasi paket + inti keputusan murni

Deliverable: paket bun/TS yang bisa di-install, plus `src/levels.ts`, `src/config.ts`, `src/decide.ts` dengan unit test lengkap dan typecheck bersih. Phase barrier karena wiring di phase_1 mengonsumsi tanda tangan tipe final dari ketiga modul ini; mengubahnya setelah fan-out akan memaksa semua task wiring ditulis ulang.

### phase_1: Wiring plugin, dokumentasi, dan instalasi

Deliverable: `extensions/jev-decision.ts` yang terdaftar di pi, `scripts/check-load.ts` sebagai bukti pemuatan nyata, README + `.env.example` untuk konfigurasi, dan satu closing verify yang menjalankan seluruh pemeriksaan termasuk kriteria smoke manual di pi-web. Phase barrier karena verifikasi akhir butuh entry, dokumentasi, dan skrip pemuatan sudah terpasang bersama.
