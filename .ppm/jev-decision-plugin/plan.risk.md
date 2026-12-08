## Risks

| Risk | Mitigation |
|---|---|
| Belum ada kredensial classifier di mesin ini (`getAvailableOfType("classifier")` kosong), sehingga jalur utama tidak bisa diuji end-to-end | Transport chat-completions (9router `oc/jev-1.13-free` / `deepseek-v4.1-flash`) menjadi jalur yang benar-benar diuji; jalur classifier diuji dengan `classify` palsu di unit test, dan `classify()` nyata diverifikasi hanya bila kredensial ditambahkan |
| Keputusan menambah latency di depan setiap turn (POST prompt ikut menunggu) | `JEV_TIMEOUT_MS` default 3000 ms, `AbortSignal.timeout`, fail-open; hook hanya berjalan saat mode aktif, bukan slash command, bukan steer/follow-up, dan tidak memanggil model bila level tujuan sama dengan level sekarang |
| Model non-reasoning atau level terbatas menghasilkan keputusan tak terpakai | Kandidat level selalu dari `getSupportedThinkingLevels`; bila kosong (hanya `off`), plugin no-op + satu notice |
| Label "Jev Decision" tidak muncul di dropdown reasoning | Diterima sebagai batas opsi A (enum level tertutup). Yang terlihat: status `Jev → <level>` dan picker berpindah ke level konkret setelah pesan pertama. Opsi patch fork didokumentasikan sebagai pekerjaan lanjutan, bukan bagian plan ini |
| Klien berubah-ubah: jawaban chat model tidak selalu salah satu band | Prompt ketat + `temperature 0`, `max_tokens` kecil, parsing whitelist (`light|standard|deep`, termasuk bentuk JSON), selain itu `null` → fail-open |
| Drift versi pi saat pi di-upgrade (peer range `"*"`) | devDependencies di-pin ke 1.5.2 untuk typecheck; `check:load` memakai pi yang terpasang sehingga ketidakcocokan terdeteksi tiap kali dijalankan |
| Perbedaan loader: bun test vs jiti milik pi pada impor `.ts` | Semua impor relatif memakai ekstensi eksplisit (`./levels.ts`) dan hanya sintaks TS yang bisa di-strip; diverifikasi oleh `bun run check:load` yang memuat entry lewat loader pi |
| Folder proyek berada di dalam worktree mcp-app | Folder adalah repo git sendiri; di mcp-app hanya muncul sebagai untracked. Aturan: jangan `git add` root mcp-app, jangan ubah file mcp-app |
| Instalasi mengubah `~/.pi/agent/settings.json` | Hanya satu entri paket lewat `pi install <path>`, reversibel dengan `pi remove <path>`; tidak ada penulisan lain di agent dir |
| Rahasia bocor ke notice/transcript/error | API key tidak pernah di-log; error hanya menyebut nama variabel env; status hanya menampilkan jenis transport + model id |

## Open questions

- Prefix env final (`JEV_*`) — non-blocking; plan memakai `JEV_*` dan README menyebutnya.
- Apakah perlu log file untuk audit keputusan — non-blocking; plan tidak membuatnya. Kalau nanti dibutuhkan, tambah task terpisah.
- Apakah "Jev Decision" akhirnya harus muncul sebagai entri dropdown (patch fork pi-web) — non-blocking untuk plan ini; dicatat sebagai pekerjaan lanjutan di `plan.approach.md` design.
