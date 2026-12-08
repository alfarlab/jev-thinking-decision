## Constraints and invariants

- Host-provided pi packages hanya boleh di `peerDependencies` dengan range `"*"` (`@earendil-works/pi-ai`, `@earendil-works/pi-coding-agent`). Dilarang menaruhnya di `dependencies`; salinan fisik memicu warning pi dan merusak module mapping extension (`docs/packages.md:100-114`). Salinan untuk typecheck/test cukup di `devDependencies`, di-pin exact.
- Semua versi dependency di-pin exact (tanpa `^`/`~`). Versi acuan saat plan ditulis: pi `1.5.2`, `typescript` `5.9.3`.
- `src/levels.ts`, `src/config.ts`, `src/decide.ts` tidak boleh mengimpor paket pi maupun API bun-only. Impor pi hanya di `extensions/jev-decision.ts` (`getSupportedThinkingLevels` dari `@earendil-works/pi-ai/models`) sehingga inti tetap bisa diuji tanpa runtime pi.
- Level reasoning adalah enum tertutup (`off, minimal, low, medium, high, xhigh, max`). Plugin hanya memilih dari output `getSupportedThinkingLevels(ctx.model)`; plugin tidak pernah mengirim nilai di luar daftar itu dan tidak menambah entri level baru.
- Fail-open: error jaringan, non-2xx, timeout, atau jawaban tak terbaca tidak boleh mengubah level, tidak boleh menggagalkan pengiriman pesan, dan tidak boleh melempar error dari handler `input`.
- Rahasia: API key tidak pernah ditulis ke notice, status, transcript, error message, atau file. Pesan error hanya menyebut nama variabel env.
- Hook `input` tidak boleh menulis ulang teks user: hasil handler selalu `{ action: "continue" }`, tidak pernah `transform`/`handled`.
- Mode default mati. State per sesi disimpan lewat `pi.appendEntry("jev-decision", { enabled })` dan dibaca saat `session_start` dari `ctx.sessionManager.getBranch()`; tidak ada state global yang dibagi antar sesi.
- Instalasi hanya menambah satu entri paket di `~/.pi/agent/settings.json` lewat `pi install`; tidak ada perubahan lain di `~/.pi/agent/`. Reverse: `pi remove <path>`.
- Repo ini berada di dalam worktree mcp-app yang sudah ada git. Jangan `git add` dari root mcp-app, jangan mengubah file mcp-app, dan jangan menyentuh repo pi-web.
- Verification environment: seluruh test berjalan offline. Server HTTP palsu hanya di `127.0.0.1` dengan port ephemeral; tidak ada panggilan model berbayar di test maupun `check:load` (agentDir sementara, tanpa sesi agent).
- `.ppm/*/tasks/*.json` hanya diubah lewat tool `ppm`, tidak pernah dengan editor.
