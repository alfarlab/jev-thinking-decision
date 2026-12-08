## Objective

Plugin pi (`extensions/jev-decision.ts`) yang memilih reasoning level untuk setiap pesan user memakai model keputusan (classifier Jev, atau endpoint chat-completions yang dikonfigurasi user), lalu menerapkannya lewat `pi.setThinkingLevel()` sebelum turn berjalan. Level hasil keputusan selalu dipetakan ke himpunan level yang benar-benar didukung model aktif, sehingga tidak pernah ada level invalid yang dikirim.

## Scope

In:

- Paket lokal `jev-thinking-decision` (bun + TypeScript) berisi satu extension pi.
- Inti murni tanpa impor pi: pemetaan band→level, resolusi konfigurasi (env + `auth.json`), klien keputusan (classifier dan chat-completions).
- Wiring pi: command `/jev on|off|status`, hook `input`, status bar, persistensi mode per sesi lewat `pi.appendEntry`.
- Unit test (`bun test`), typecheck, skrip `check:load` yang memuat extension lewat `createAgentSessionServices`, README + `.env.example`.
- Instalasi lokal ke pi (`pi install <path>`, reversibel dengan `pi remove`) dan smoke test manual di pi-web.

Out:

- Entri label "Jev Decision" di dropdown reasoning pi-web/TUI (butuh patch fork dan enum level tertutup; alasannya di `plan.risk.md`).
- Auto-pilih model, virtual model router, penggantian model per run.
- Publishing npm publik, CI, dashboard, log file persisten.

## Sources

- `../../../../harness-app/pi-web/node_modules/@earendil-works/pi-coding-agent/docs/extensions.md` — hook `input` (baris 1114-1160), `pi.setThinkingLevel` (1954-1965), layout discovery extension (127-135), modul yang boleh diimpor extension (162-163).
- `../../../../harness-app/pi-web/node_modules/@earendil-works/pi-coding-agent/docs/packages.md` — host-provided packages wajib `peerDependencies` (100-114), source lokal tidak disalin (35-40).
- `../../../../harness-app/pi-web/node_modules/@earendil-works/pi-coding-agent/docs/models.md` — classifier model dan `classify()` (140-190).
- `../../../../harness-app/pi-web/node_modules/@earendil-works/pi-coding-agent/examples/extensions/jev-router.ts` — pola `classify()` untuk keputusan routing.
- `../../../../harness-app/pi-web/components/ChatInput.tsx` — bukti daftar level hardcoded (baris 319-323, filter ~2778).
- `../../../../harness-app/pi-web/lib/session-reader.ts` — entri `custom` tidak dirender sebagai pesan (763-767).

## Done when

- `bun test` lulus dan `bunx tsc --noEmit` bersih di root proyek.
- `bun run check:load` mencetak path `extensions/jev-decision.ts` dan tidak melaporkan error untuk path itu.
- `/jev status` di pi-web menampilkan mode aktif/tidak dan jenis transport yang terkonfigurasi, tanpa membocorkan API key.
- Dengan `/jev on`, satu pesan user menghasilkan satu entri `thinking_level_change` baru pada file sesi ke level hasil keputusan; dengan `/jev off` tidak ada perubahan level.
- Model non-reasoning, konfigurasi kosong, atau classifier gagal: pesan tetap terkirim, level tidak berubah, dan paling banyak satu notice per sesi.

Verification command akhir (closing task phase_1): `bun test && bunx tsc --noEmit && bun run check:load`
