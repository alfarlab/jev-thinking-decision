# jev-thinking-decision

Plugin pi yang memilih thinking level untuk satu prompt sebelum prompt itu dikirim. Setiap input memicu satu pertanyaan keputusan yang menghasilkan band `light`, `standard`, atau `deep`, lalu band itu dipetakan ke level reasoning yang benar-benar didukung model aktif:

| Band | Level yang dipakai |
|---|---|
| `light` | level termurah yang tersedia (mis. `minimal`) |
| `standard` | level tengah dari daftar yang tersedia |
| `deep` | level termahal yang tersedia (mis. `max`) |

Daftar level yang dipakai hanya `minimal`, `low`, `medium`, `high`, `xhigh`, `max`; `off` dan nilai lain diabaikan. Bila level hasil keputusan sama dengan level sekarang, level tidak diubah.

## Konfigurasi

Semua konfigurasi dibaca dari environment proses pi. `.env.example` hanya daftar variabel; muat sendiri sebelum menjalankan pi (mis. `set -a; . ./.env; set +a`).

### 1. Mode classifier

```bash
JEV_CLASSIFIER=typesafe/jev-latest
```

Nilai berformat `provider/modelId` dan harus ada di katalog classifier pi. Keputusan diambil lewat `ctx.modelRegistry.classify`, tanpa HTTP dari plugin.

### 2. Mode provider pi

```bash
JEV_PROVIDER=9router
JEV_MODEL=oc/jev-1.13-free
```

`JEV_MODEL` wajib. `baseUrl`, `apiKey`, dan header diambil dari kredensial provider `JEV_PROVIDER` di `auth.json`; tanpa `baseUrl` di kredensial itu, konfigurasi ditolak walau `JEV_BASE_URL` diisi.

### 3. Mode endpoint langsung

```bash
JEV_BASE_URL=https://endpoint.contoh/v1
JEV_API_KEY=...
JEV_MODEL=nama-model
```

`JEV_MODEL` wajib, `JEV_BASE_URL` wajib URL `http`/`https`, `JEV_API_KEY` opsional (dipakai sebagai `Authorization: Bearer`). Plugin memanggil `POST <JEV_BASE_URL>/chat/completions` dan membaca band dari `choices[0].message.content`, `{ band }`, `answers.effort.choice`, atau `answers.effort.value`.

### Prioritas transport

Urutan pembacaan, yang pertama terisi menang:

1. `JEV_CLASSIFIER`
2. `JEV_PROVIDER` + `JEV_MODEL`
3. `JEV_BASE_URL` + `JEV_MODEL`

Bila tidak ada yang terisi, plugin melaporkan: `Konfigurasi Jev kosong: isi JEV_CLASSIFIER, atau JEV_PROVIDER + JEV_MODEL, atau JEV_BASE_URL + JEV_MODEL`.

### Variabel

| Variabel | Arti |
|---|---|
| `JEV_CLASSIFIER` | Mode 1, `provider/modelId` classifier pi |
| `JEV_PROVIDER` | Mode 2, nama provider pi untuk kredensialnya |
| `JEV_MODEL` | Model untuk mode 2 dan mode 3 |
| `JEV_BASE_URL` | Mode 3, base URL chat-completions |
| `JEV_API_KEY` | Mode 3, bearer token opsional |
| `JEV_TIMEOUT_MS` | Batas waktu satu keputusan. Default `3000`, dijepit ke `500`..`15000`, nilai bukan angka kembali ke default |

Konfigurasi dibaca sekali saat `session_start`. Setelah mengubah environment, restart pi atau mulai sesi baru.

## Perintah

```text
/jev on       aktifkan untuk sesi ini
/jev off      nonaktifkan
/jev status   tampilkan status dan transport yang terpakai
```

Default plugin nonaktif. Status disimpan sebagai entri sesi, jadi sesi yang dilanjutkan memakai status terakhirnya. Tanpa argumen, plugin menampilkan `Pakai: /jev on | off | status`. `status` memberi tahu transport (`Jev: on · classifier typesafe/jev-latest`) atau pesan konfigurasi yang gagal; status bar juga menampilkan `Jev: on`, `Jev → <level>`, atau `Jev: config?`.

## Batasan

- Label "Jev Decision" tidak muncul di dropdown reasoning pi-web maupun TUI. Enum level di kedua UI itu tertutup, jadi setelah keputusan picker menampilkan level konkret (`minimal` sampai `max`), bukan nama plugin.
- Transport classifier butuh kredensial classifier di `auth.json` atau environment; tanpa itu `classify` gagal dan level tidak berubah.
- Plugin hanya bekerja pada model yang punya level reasoning. Model tanpa level reasoning dilewati dengan satu notice per sesi.
- Input lebih pendek dari 8 karakter, slash command, input saat streaming, dan input yang berasal dari extension tidak diproses.
- Teks input (dipotong ke 16000 karakter pertama) dikirim ke model keputusan, jadi teks itu keluar dari mesin lokal.
- Semua kegagalan bersifat fail-open: error konfigurasi, transport, atau parsing hanya menghasilkan satu notice per sesi per jenis masalah, dan prompt tetap terkirim pada level thinking sebelumnya.
- Plugin tidak pernah mengubah level untuk `off`: bila model hanya mendukung `off`, keputusan dilewati.

## Instalasi

```bash
pi install /home/ljosalfar-server/Documents/mcp-app/jev-thinking-decision
```

Sumber lokal dipakai di tempat, tidak disalin, sehingga perubahan file langsung berlaku setelah `/reload` atau restart pi. Untuk melepas:

```bash
pi remove /home/ljosalfar-server/Documents/mcp-app/jev-thinking-decision
```

## Verifikasi

```bash
bun test
bunx tsc --noEmit
bun run check:load
```
