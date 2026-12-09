# jev-thinking-decision

Plugin pi yang memilih thinking level untuk satu prompt sebelum prompt itu dikirim. Setiap input memicu satu pertanyaan keputusan yang menghasilkan band `light`, `standard`, atau `deep`, lalu band itu dipetakan ke level reasoning yang benar-benar didukung model aktif:

| Band | Level yang dipakai |
|---|---|
| `light` | level termurah yang tersedia (mis. `minimal`) |
| `standard` | level tengah dari daftar yang tersedia |
| `deep` | level termahal yang tersedia (mis. `max`) |

Daftar level yang dipakai hanya `minimal`, `low`, `medium`, `high`, `xhigh`, `max`; `off` dan nilai lain diabaikan. Bila level hasil keputusan sama dengan level sekarang, level tidak diubah.

## Konfigurasi

Konfigurasi dibaca dari satu file JSON di direktori agent pi:

```text
<agentDir>/jev-thinking-decision.json
```

`<agentDir>` adalah direktori agent pi, biasanya `~/.pi/agent` (atau nilai `PI_CODING_AGENT_DIR` bila diisi). Semua variabel environment seperti `JEV_*` sudah tidak dibaca lagi; tidak ada fallback ke environment.

### Skema file

```json
{
  "model": "oc/jev-1.13-free",
  "baseUrl": "https://router.ljosalfar.site/v1",
  "apiKey": "",
  "timeoutMs": 3000
}
```

| Key | Arti |
|---|---|
| `model` | Nama model keputusan. Wajib. |
| `baseUrl` | Root API, wajib URL `http`/`https`. Bila belum berakhir dengan `/systemone`, plugin menambahkan path itu; bila sudah, dipakai apa adanya, jadi `https://host/v1` dan `https://host/v1/systemone` sama-sama benar. |
| `apiKey` | Bearer token opsional. Bila terisi, dikirim sebagai `Authorization: Bearer <apiKey>`. |
| `timeoutMs` | Batas waktu satu keputusan. Default `3000`, dijepit ke `500`..`15000`, nilai bukan angka kembali ke default. |

`model` dan `baseUrl` wajib terisi. Bila salah satunya kosong, plugin melaporkan `Konfigurasi Jev kosong: isi "baseUrl" dan "model" di <path>`.

### Protokol permintaan

Plugin memakai protokol System One: `POST <endpoint>` dengan header `content-type: application/json` dan (bila `apiKey` terisi) `authorization: Bearer <apiKey>`. `<endpoint>` adalah `baseUrl` bila sudah berakhir `/systemone`, selain itu `baseUrl` + `/systemone`. Body berisi `model`, `state` (teks prompt yang dibungkus penanda kutipan agar terbaca sebagai data, bukan instruksi), dan satu pertanyaan `choice` bernama `effort` dengan kriteria `light`/`standard`/`deep`. Band diambil dari `answers.effort.choice`. Tidak ada panggilan ke `/chat/completions`.

### Pembuatan otomatis

Bila file belum ada, plugin membuatnya sendiri saat sesi dimulai (direktori induk ikut dibuat) dengan isi:

```json
{
  "model": "",
  "baseUrl": "",
  "apiKey": "",
  "timeoutMs": 3000
}
```

File yang sudah ada tidak pernah ditimpa. Isi `model` dan `baseUrl`, lalu mulai sesi baru.

### Kapan dibaca

Konfigurasi dibaca sekali per sesi, saat `session_start`, dan hasilnya dipakai sampai sesi berakhir. Setelah mengubah file, restart pi atau mulai sesi baru. File yang bukan JSON valid (termasuk array atau root bukan objek) dilaporkan sebagai `File <path> bukan JSON yang valid`; semua kegagalan konfigurasi bersifat fail-open dan hanya memberi satu notice per sesi.

## Perintah

```text
/jev on       aktifkan untuk sesi ini
/jev off      nonaktifkan
/jev status   tampilkan status dan transport yang terpakai
```

Default plugin nonaktif. Status disimpan sebagai entri sesi, jadi sesi yang dilanjutkan memakai status terakhirnya. Tanpa argumen, plugin menampilkan `Pakai: /jev on | off | status`. `status` memberi tahu transport (`Jev: on · systemone oc/jev-1.13-free`) atau pesan konfigurasi yang gagal. Status bar (footer pi-web dan TUI) menampilkan `Jev: on` saat aktif tanpa keputusan, `Jev: <band> → <level>` setelah satu keputusan beserta hasil pemetaannya (mis. `Jev: deep → max`), `Jev: no reasoning` untuk model tanpa level, atau `Jev: config?` saat konfigurasi gagal.

## Batasan

- Label "Jev Decision" tidak muncul di dropdown reasoning pi-web maupun TUI. Enum level di kedua UI itu tertutup, jadi setelah keputusan picker menampilkan level konkret (`minimal` sampai `max`), bukan nama plugin.
- Endpoint `systemone` butuh layanan yang berbicara protokol System One dan menerima `model` di file konfigurasi; kegagalan HTTP hanya menghasilkan notice dan level tidak berubah.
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
