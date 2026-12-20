<img src="https://capsule-render.vercel.app/api?type=waving&color=0:38bdf8,50:818cf8,100:9333ea&height=200&section=header&text=Fumiao&fontSize=84&fontColor=ffffff&animation=fadeIn&fontAlignY=46" alt="Fumiao" width="100%" />

<div align="center">

<p align="center"><strong>English</strong> · <a href="README.zh-CN.md">简体中文</a></p>

<p align="center">
  <img src="./apps/web/public/mark.svg" alt="Fumiao Logo" width="96" height="96" />
</p>

<h1 align="center">Fumiao (弗淼) · Multi-Model AI Studio for Video, Images, Voice and Canvas</h1>

<a href="https://github.com/ninjaz0/fumiao">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://readme-typing-svg.demolab.com?font=Fira+Code&size=32&duration=3000&pause=1000&color=FFFFFF&center=true&vCenter=true&width=680&lines=Fumiao+AIGC;Multi-model+AI+creative+studio;From+one+idea+to+a+finished+film" />
    <img src="https://readme-typing-svg.demolab.com?font=Fira+Code&size=32&duration=3000&pause=1000&color=111827&center=true&vCenter=true&width=680&lines=Fumiao+AIGC;Multi-model+AI+creative+studio;From+one+idea+to+a+finished+film" alt="Fumiao AIGC · Multi-model AI creative studio · From one idea to a finished film" width="680" />
  </picture>
</a>

<p align="center">
  <a href="https://github.com/ninjaz0/fumiao/actions/workflows/ci.yml">
    <img src="https://img.shields.io/github/actions/workflow/status/ninjaz0/fumiao/ci.yml?branch=main&style=for-the-badge&logo=githubactions&logoColor=white&label=CI%20Verify" alt="CI Verify" />
  </a>
  <a href="https://github.com/ninjaz0/fumiao/stargazers">
    <img src="https://img.shields.io/github/stars/ninjaz0/fumiao?style=for-the-badge&logo=github" alt="Stars" />
  </a>
  <a href="https://github.com/ninjaz0/fumiao/network/members">
    <img src="https://img.shields.io/github/forks/ninjaz0/fumiao?style=for-the-badge&logo=github&color=orange" alt="Forks" />
  </a>
  <a href="https://github.com/ninjaz0/fumiao/issues">
    <img src="https://img.shields.io/github/issues/ninjaz0/fumiao?style=for-the-badge&color=F48D73" alt="Issues" />
  </a>
  <a href="https://github.com/ninjaz0/fumiao/commits/main">
    <img src="https://img.shields.io/github/last-commit/ninjaz0/fumiao?style=for-the-badge&color=8b5cf6" alt="Last Commit" />
  </a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/TypeScript-5.9-3178C6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript 5.9" />
  <img src="https://img.shields.io/badge/Node.js-24-339933?style=for-the-badge&logo=nodedotjs&logoColor=white" alt="Node.js 24" />
  <img src="https://img.shields.io/badge/Next.js-16-000000?style=for-the-badge&logo=nextdotjs&logoColor=white" alt="Next.js 16" />
  <img src="https://img.shields.io/badge/NestJS-11-E0234E?style=for-the-badge&logo=nestjs&logoColor=white" alt="NestJS 11" />
  <img src="https://img.shields.io/badge/PostgreSQL-18-4169E1?style=for-the-badge&logo=postgresql&logoColor=white" alt="PostgreSQL 18" />
  <img src="https://img.shields.io/badge/Redis-8%20%2F%20BullMQ-DC382D?style=for-the-badge&logo=redis&logoColor=white" alt="Redis 8 / BullMQ" />
  <img src="https://img.shields.io/badge/Docker-Compose-2496ED?style=for-the-badge&logo=docker&logoColor=white" alt="Docker Compose" />
</p>

Fumiao (弗淼) is a self-hosted, multi-model AI creative studio for individuals and teams. In `/studio` you can brainstorm through chat, lay out work on a node canvas and storyboard, generate video, images and voice, and compose finished films. Versioned plugins let you connect any cloud model service or your own GPU nodes.

<p align="center">
  <a href="#highlights">Highlights</a> ·
  <a href="#capabilities">Creation &amp; Collaboration</a> ·
  <a href="#plugins">Plugins</a> ·
  <a href="#deploy">Deployment</a> ·
  <a href="#development">Development</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#docs">Docs</a>
</p>

</div>

---

## 1. ✨ Highlights

<a id="highlights"></a>

| Capability | Description |
| --- | --- |
| 🎬 **Unified multimodal studio** | Video generation, image generation, voice narration and streaming AI chat all in `/studio`, with prompts, reference media and the asset library connected end to end. |
| 🧩 **Node canvas & storyboard films** | Wire nodes on a visual canvas to pass prompts and ordered reference images. AI-drafted storyboards of 1–12 shots, side-by-side candidate comparison, last-frame continuity, per-shot narration, and MP4 / SRT / VTT export. |
| 👥 **Isolated personal & team workspaces** | Every account gets its own personal workspace; admins can create team workspaces and assign members. Assets, canvases, jobs and chats are strictly isolated per workspace, and each team shares a credit pool. |
| 🔌 **Versioned plugins & sandboxed extensions** | Import single-file `.fmplugin.json` packages and upgrade with signature verification. Supports model providers, QuickJS-sandboxed extension pages, workspace event subscriptions, resource menus, custom exporters and payment channels. |
| ⚡ **Distributed GPU node pool** | Pull-based node execution protocol with self-hosted machine pairing, 180 s lease renewal, and FFprobe / full-decode acceptance of outputs. MiniMax H3 and Breeze TTS 2 built in. |
| 💰 **Ledger-grade credits & idempotent settlement** | Credits, plugin version and config snapshot are frozen at submission. Retries, process restarts and concurrent callbacks settle exactly once; failures and cancellations are refunded automatically. Alipay and USDT top-up extensions available. |
| 🛡️ **Private media & enterprise-grade security** | Credentials are stored encrypted with AES-256-GCM. Private disk and S3 storage with Range streaming and atomic metered storage quotas (20 GiB by default); scales horizontally across replicas. |
| 🐳 **Docker Compose out of the box** | Orchestrates PostgreSQL 18, Redis 8 / BullMQ, the NestJS API, worker and Next.js frontend, with full backup drills and smooth migration from legacy Pure workspaces. |

**Creative flow**: brainstorm with AI chat → plan the storyboard (manually or AI-drafted) → add reference media (characters / scenes / styles) → generate shot candidates and pick side by side → record per-shot narration → compose the MP4 film and download subtitles.

### FAQ

**Who is Fumiao for?** Creative teams and self-hosting developers who need one place to manage multi-model generation, canvas-based storyboard production, shared team assets, fine-grained permissions and credit settlement.

**Which models and compute can I connect?** Official plugin packages cover Flow2API, Muse2API, OpenAI-compatible streaming chat (DeepSeek / OpenAI / your own compatible endpoint) and self-hosted GPU nodes (MiniMax H3, Breeze TTS 2). Third-party remote HTTP model services and your own node pools can be connected through the open contracts.

**Can data leak between workspaces during team collaboration?** No. Assets, jobs, canvases, drafts and chats in personal and team workspaces are strictly isolated. Every private media request is authorized against its workspace, and canvas autosave carries an optimistic-concurrency version check: on conflict the user's draft is kept and never silently overwritten.

**How do I deploy it?** Use the bundled Docker Compose setup to run every service at once. See [Section 4, Deployment](#deploy).

---

## 2. 🎬 Creation & Collaboration

<a id="capabilities"></a>

<a id="studio-cli"></a>

### Install and use the CLI

With Node.js 24 or later and npm installed, run this command from any directory on Windows, Linux or macOS.

```sh
npm install --global https://github.com/ninjaz0/fumiao/archive/eeada5b2511900f3e1c225bddce61512636c4417.tar.gz
```

Run `fumiao --help` to check the installation. To list canvases, create a workspace API token in Studio with the `canvas:read` scope and set the `FUMIAO_TOKEN` environment variable. Replace the example address with your Studio URL.

```sh
fumiao --url https://studio.example.com canvases list
```

Set `FUMIAO_STUDIO_URL` to reuse the address. For account login, media exports and other commands, see the [CLI guide](apps/cli/README.md).

### 2.1 Multimodal creation, asset library and job queue

| Module | Key features |
| --- | --- |
| **Video generation** | Text-to-video and multi-reference video; native image, video and audio references, first/last-frame slots, aspect ratio, resolution, duration and seed control (e.g. MiniMax H3, Muse, Flow). |
| **Image generation** | Text-to-image and reference-based re-creation; native image decoding and conversion in a separate thread, with automatic PNG / JPEG / WebP / GIF / AVIF / HEIF support and EXIF orientation correction. |
| **Voice generation** | Enter lines and describe the voice and delivery in natural language (e.g. Breeze TTS 2) to produce standard PCM WAV narration saved straight to the asset library. |
| **AI chat** | Streaming chat to develop scripts, polish copy and organize prompts; send results to the canvas in one click to keep working. |
| **Asset library & references** | Manage past work, favorites, categories and bulk original-file downloads in one place. Assets referenced by a canvas or job are protected from deletion; upload or pick existing images as generation references. |
| **Transparent job queue** | Shows queued, preparing, generating and returning stages with time estimates; timeouts report their real status, and queued jobs can be cancelled safely with frozen credits released immediately. |

### 2.2 Node canvas and storyboard workflow

Fumiao combines a free-form node canvas with a structured storyboard flow in the same project, so the output of each step becomes the input of the next:

```mermaid
flowchart LR
  A["1. Script & storyboard · AI drafts 1–12 shots"] --> B["2. Wire nodes & add references"]
  B --> C["3. Generate candidates & pick side by side"]
  C --> D["4. Carry last frame into next shot"]
  D --> E["5. Per-shot narration"]
  E --> F["6. Compose MP4 film & SRT / VTT subtitles"]
```

- **Version protection & collaboration**: when several people edit the same canvas, autosave checks the version number; concurrent edits produce a clear notice and the local draft is kept intact.
- **Immutable execution snapshots**: submitting a shot or an export freezes the reference media, parameters, model plugin version and unit price, so later price changes don't affect jobs in flight.
- Old canvases and drafts can keep using, or remove, attached asset packs. Historical references stay readable; the asset-pack management API returns HTTP 410.

### 2.3 Multi-tenant workspaces, permissions and ledger settlement

- **Two-level access control**: invite-code registration; each model's visibility and availability is governed by both a site-wide switch and team-workspace permissions. Admins can set credit prices per resolution / duration / tier (0 means free).
- **Single settlement & fault tolerance**: required credits are shown before submission and frozen atomically. The platform guarantees strict idempotency across retries, service restarts, concurrent callbacks and expired leases. Jobs whose upstream result is unknown are marked `uncertain` and keep their frozen credits; they are never blindly resubmitted, and an admin can reconcile them with `pnpm jobs:reconcile`, recording a reason before settling.

---

## 3. 🧩 Plugins and Extensions

<a id="plugins"></a>

Fumiao is built as a **platform core + versioned plugin packages**. The core handles authentication, tenant isolation, media permissions, the credit ledger and state persistence. Every model integration, self-hosted compute node, canvas exporter, payment gateway and workspace automation ships as a standalone single-file `.fmplugin.json` package.

After an admin imports a plugin under **Settings → Plugins**, the confirmation page lists its version, models, settings fields and required host permissions. Imported plugins start disabled; once the connection is tested and pricing is configured they can be enabled platform-wide. Updates can be checked against HTTP(S) or Git sources by SHA-256 digest, with version rollback.

### Official plugin packages

| Package | File | Type | Description |
| --- | --- | --- | --- |
| **Flow2API** | [`flow.fmplugin.json`](plugins/flow/flow.fmplugin.json) | Sandboxed model provider | Connects to a public HTTPS Flow2API service (v2.0); streaming parsing, reference-image input and host-side output validation run in the QuickJS sandbox. Supports models such as Veo / Omni. |
| **Muse2API** | [`muse.fmplugin.json`](plugins/muse/muse.fmplugin.json) | Sandboxed model provider | Connects to a public HTTPS Muse2API service (v2.0); asynchronous image / video generation, upstream job polling and output recovery to storage, all in the sandbox. |
| **GPU nodes** | [`gpu.fmplugin.json`](plugins/gpu/gpu.fmplugin.json) | Pull node pool | Pairing and job scheduling for self-hosted GPU workers (v2.0), with MiniMax H3 native multimodal references and Breeze TTS 2 voice. |
| **Compatible chat** | [`compatible-chat.fmplugin.json`](plugins/compatible-chat/compatible-chat.fmplugin.json) | Sandboxed model provider | OpenAI-protocol-compatible streaming chat (v2.0) with sandboxed parsing and host-injected keys. DeepSeek and OpenAI presets built in; your own public HTTPS compatible service is supported. |
| **Storyboard composer** | [`storyboard.fmplugin.json`](plugins/storyboard/storyboard.fmplugin.json) | Canvas exporter | Runs a restricted MP4 composition plan in the worker: shot sequencing, narration track replacement and subtitle output. |
| **Top-up channels** | [`payments.fmplugin.json`](plugins/payments/payments.fmplugin.json) | Payment extension | Versioned top-up gateway extension with built-in Alipay and USDT-Plasma signature verification, order confirmation and single in-transaction crediting. |

<details>
<summary><strong>Plugin extension points and example packages</strong></summary>

Fumiao's plugin platform (`contributes` v1) runs inside a restricted **QuickJS sandbox** with declarative host capability boundaries. Arbitrary plugin scripts are never injected into the browser, and every operation is written to the audit log (`studio_plugin_audit`):

- **Declarative settings pages (`settingsPages`) & persistent settings (`settings`)**: a plugin can contribute up to 8 settings pages (admin / member audiences, optimistic-concurrency revisions). The host renders view blocks (stats, lists, inline / modal forms) and runs `migrate` on version upgrades.
- **Host-controlled capabilities (`hostCapabilities`)**: request only what you need — `media` (probe / transcode / concat / frame extraction), `data` (plugin-private key-value store), `http` (allow-listed outbound HTTPS, blocking private networks and redirects) and `nodes` (node-pool management).
- **Workspace events (`events`) & resource menus (`actions`)**: subscribe to `job.completed`, `job.failed`, `asset.created`, `member.added` / `removed`, or add custom actions to asset / job detail menus. Failures retry with backoff and are dead-lettered.
- **Remote HTTP providers & pull node pools**: implement `/health`, `/submit`, `/inspect` in any language as a remote model service, or connect your own compute cluster through the node-pool protocol.

The repository ships these reference packages, which you can import directly or repack with `pnpm plugins:pack`:

| Example | File | Demonstrates |
| --- | --- | --- |
| **Model catalog example** | [`example-extension.fmplugin.json`](plugins/example-extension/example-extension.fmplugin.json) | Site-wide / workspace two-level settings, version migration and rollback, and `host.data` key-value storage |
| **Asset auto-tagging** | [`example-asset-tags.fmplugin.json`](plugins/example-asset-tags/example-asset-tags.fmplugin.json) | Subscribes to `asset.created` to categorize by MIME type, with a detail-menu viewer |
| **Review notes** | [`example-review-notes.fmplugin.json`](plugins/example-review-notes/example-review-notes.fmplugin.json) | Saves and reads review notes for the current workspace from the job detail "More" menu |

For full specifications see the [Plugin development guide](docs/PLUGINS.md), [Plugin extensibility design](docs/PLUGIN_EXTENSIBILITY.md) and [GPU nodes & generation parameters](docs/NATIVE_GPU.md).

</details>

---

## 4. 🚀 Deployment

<a id="deploy"></a>

<a id="docker-compose-启动"></a>

### 4.1 Docker Compose

You need Git, Docker Engine and Docker Compose v2+. The repository provides a multi-stage production [`Dockerfile`](Dockerfile) and [`compose.yaml`](compose.yaml) that orchestrate PostgreSQL 18, Redis 8, the migration job, the NestJS API, the BullMQ worker and the Next.js frontend.

#### Step 1: Prepare the environment file

```sh
git clone https://github.com/ninjaz0/fumiao.git
cd fumiao
cp .env.example .env
chmod 600 .env
```

Edit `.env` and fill in the required values:

- `POSTGRES_PASSWORD`: a random alphanumeric database password
- `PUBLIC_URL`: the full origin browsers use to reach the site (`http://localhost:3000` for a local trial, `https://your-domain.example` for public HTTPS)
- `ENCRYPTION_KEY`: a fixed 32-byte Base64 key, e.g. from `openssl rand -base64 32`. **Keep it safe alongside your database backups.**

#### Step 2: Build images and run migrations

```sh
docker compose build
docker compose up migrate
```

#### Step 3: Initialize the admin and start services

For a fresh install, export an `ADMIN_PASSWORD` of your choice and initialize the admin (if you have an existing Pure workspace, first complete the [data import](docs/MIGRATION.md) on a separate target):

```sh
export ADMIN_PASSWORD='replace-with-a-strong-password'
docker compose run --rm --no-deps -e ADMIN_PASSWORD api pnpm bootstrap
docker compose up -d --wait
```

#### Step 4: Sign in and configure plugins

Open `http://localhost:3000/studio` and sign in with the default admin username `admin` and the password you just set:

1. Go to **Settings → Plugins** and click **Import plugin**. A fresh install has an empty list; import the bundled [Flow2API](plugins/flow/flow.fmplugin.json), [Muse2API](plugins/muse/muse.fmplugin.json), [GPU nodes](plugins/gpu/gpu.fmplugin.json), [Compatible chat](plugins/compatible-chat/compatible-chat.fmplugin.json), [Storyboard composer](plugins/storyboard/storyboard.fmplugin.json) and [Top-up channels](plugins/payments/payments.fmplugin.json) as needed.
2. After reviewing the plugin version, models and permissions, open **Settings** on its card, enter the service URL and key, and test the connection. Select the models to enable, set credit prices per tier under **Generation pricing**, or add multiple service connections to the same plugin. The card toggle applies platform-wide.
3. With the GPU plugin installed, platform admins can generate a pairing command under **Settings → GPU nodes** to connect compute servers. Nodes remain manageable, and accepted jobs keep running, even after the plugin is disabled.
4. Pick a model on the creation page to start generating. Admins can check for updates on a plugin card at any time, read the changelog and confirm installation; see [Plugin package and update source format](docs/PLUGINS.md).

<details>
<summary><strong>Common Docker operations and data volumes</strong></summary>

Compose creates three named volumes by default: `postgres`, `redis` and `media`. Stopping or recreating containers keeps the data. **Never run `docker compose down -v` in production — it permanently deletes the volumes.**

```sh
docker compose ps                 # Show health of all services
docker compose logs -f api worker # Follow API and worker logs
docker compose restart api worker # Restart backend services
docker compose down               # Stop and remove containers (keeps volumes)
```

A production write-freeze backup must cover PostgreSQL (`pg_dump --format=custom`), private media storage, `ENCRYPTION_KEY` and the deployment configuration — never back up Redis alone. Full backup, restore and drill procedures are in the [Operations guide](docs/OPERATIONS.md).

</details>

---

### 4.2 Reverse proxy, object storage and production notes

- **HTTPS reverse proxy**: Compose binds the web service to `127.0.0.1:3000`. To serve publicly, forward to Next.js through an HTTPS reverse proxy that preserves `Host` and `Origin`, sets `X-Forwarded-Proto: https`, and passes SSE streaming responses through unbuffered. `PUBLIC_URL` must exactly match the origin browsers use; if one instance has several trusted entry points, set `STUDIO_ADDITIONAL_ORIGINS` on the API.
- **Media storage & multi-replica scaling**: a single host uses the shared `media` volume (`MEDIA_DIRECTORY`) by default. Before scaling API / worker / web horizontally, switch to private S3 object storage (`S3_BUCKET`, `S3_ENDPOINT`, `S3_REGION`, `S3_PATH_STYLE`, `STUDIO_MEDIA_ORIGIN` and credentials), use the same `ENCRYPTION_KEY` on every instance, and plan total PostgreSQL connections (pool limit of 15 per process).
- **Credentials, sandbox boundaries & in-flight job protection**: provider keys are encrypted with AES-256-GCM in the database, never returned to the frontend in plain text, and injected by the host into outbound requests. Sandboxed connections for Flow, Muse and Compatible chat must target an approved public HTTPS service. Existing jobs keep an encrypted config snapshot, so rotating keys doesn't affect jobs in flight.
- **Migrating legacy instances**: to migrate from a Pure workspace, follow the [Migration guide](docs/MIGRATION.md); for historical contributor devices or earnings-ledger reconciliation, see [Contribution data retirement and reconciliation](docs/FMWORKER_RETIREMENT_UPGRADE.md).

### 4.3 OliverBuild accounts (optional)

Set `FUMIAO_OLIVERBUILD_ISSUER` to the issuer's HTTPS URL in the API environment. Leave it empty to disable the integration. `FUMIAO_OLIVERBUILD_AUDIENCE` must match the assertion audience and defaults to `fumiao`.

For web sign-in and account linking, set `FUMIAO_OLIVERBUILD_WEB_CLIENT_ID` to `fumiao-web` and `FUMIAO_OLIVERBUILD_WEB_REDIRECT_URI` to the exact registered callback URL, such as `https://studio.example.org/api/v1/auth/oliverbuild/callback`. This public client uses PKCE (S256). Leave `FUMIAO_OLIVERBUILD_WEB_CLIENT_SECRET` empty.

**Accounts created automatically through OliverBuild default to `auto_unlimited`.** An agent using the account's app token can spend the personal workspace's available balance without approval or a separate budget cap. To change the default for future accounts, set `FUMIAO_OLIVERBUILD_DEFAULT_SPEND_POLICY` to `plan_only`, `propose_and_confirm` or `auto_within_budget` (requires an active workspace budget cap). Linking an existing account or signing in again preserves its policy.

Keep `FUMIAO_OLIVERBUILD_TRUST_REAL_IP=false` unless every request passes through a trusted ingress proxy that overwrites `X-Real-IP` with the client IP. When enabled, the API uses that address to rate-limit token exchanges and refreshes.

---

## 5. 🛠️ Local Development and Verification

<a id="development"></a>

### 5.1 Requirements

| Component | Version / notes |
| --- | --- |
| **Node.js & pnpm** | Node.js `24`, pnpm `10.32.1` (enable via `corepack enable`) |
| **Data & queue** | PostgreSQL `18`, Redis `8` (persistence on, `noeviction` policy) |
| **Media & native build** | `ffmpeg` / `ffprobe`; building the native image decoder in `packages/image-import` needs `CMake 3.20+`, `Ninja` and a `C++` compiler |
| **Tooling** | Python `3` (for the isolated worktree environment script, GPU node bridge and data export tools) |

### 5.2 Isolated Docker dev environment (recommended)

For each development task, run `scripts/worktree.py` in its own Git worktree. It creates dedicated ports, a session-isolated `*.localhost` hostname, a test admin account, and separate PG / Redis / media volumes:

```sh
python3 scripts/worktree.py up           # Build dev images, run migrations, print this task's /studio URL and password location
python3 scripts/worktree.py status       # Show this task's containers
python3 scripts/worktree.py logs api     # Show logs for a service (api / worker / web)
python3 scripts/worktree.py down         # Clean up containers and network before handoff (keeps volumes)
```

> Before handing off, run `python3 scripts/worktree.py down` and confirm with `status` that no containers remain. Once the fix passes self-testing, deploy the task branch to the fixed acceptance instance `fumiao-acceptance` on local port 3000. Open a PR after the owner accepts it. See the [acceptance workflow](docs/OPERATIONS.md#验收与发布职责).

<details>
<summary><strong>Running directly on the host (without Docker)</strong></summary>

First prepare a dedicated PostgreSQL, Redis, private storage directory and environment file as described in [Local studio setup](docs/STUDIO.md), then run:

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm images:prepare
pnpm dev:web
```

To preview a production build, stop the dev server first, then run `pnpm build` and `pnpm start:studio`.

</details>

### 5.3 Tests and CI

| Area | Command | Notes |
| --- | --- | --- |
| **Lint & package boundaries** | `pnpm lint` | Rejects cross-package relative imports, undeclared dependencies and unhandled Promises |
| **Type checking** | `pnpm typecheck` / `pnpm typecheck:web` | Checks the backend / shared libraries and the Next.js frontend respectively |
| **Platform & plugin unit tests** | `pnpm test` | Pass a dedicated `TEST_DATABASE_URL` and `TEST_REDIS_URL` to run real PG / Redis / BullMQ concurrency cases |
| **Source file line limits** | `node --test tests/repository/source-line-limits.test.ts` | Check [listed files](tests/repository/source-line-limits.json) for growth or missing paths. [Lower the limits after splitting a file](docs/GOVERNANCE.md#大文件行数上限). |
| **Studio suite coverage** | `node --test tests/repository/studio-suites.test.ts` | After installing dependencies, check that every file under `tests/integration/` is an entry in the [Studio manifest](scripts/studio-suites.ts), imported by an entry, or excluded with a reason. |
| **Production build & end-to-end acceptance** | `pnpm build && pnpm exec playwright install chromium && pnpm test:studio` | Verifies sign-in, generation, payment redirects, canvas, private media, settlement, restarts and routing through the real entry point; needs `initdb`, `postgres`, `redis-server` (`PG_BINDIR`, `REDIS_SERVER` supported) |
| **Studio drills** | `pnpm test:studio:remote-provider` / `pnpm test:studio:restore` / `pnpm test:studio:replicas` / `pnpm test:studio:https` | After `pnpm build`, restore and replicas use SeaweedFS 4.58. Restore also needs Chromium. HTTPS uses Firefox, OpenSSL and NSS `certutil` in a temporary profile. |
| **[Invariants](.github/workflows/invariants.yml)** | `sh tests/proofs/check.sh` / `sh tests/proofs/check.sh --replay` | Python 3.12 and `z3-solver==4.13.4.0` for the [proofs](tests/proofs/README.md). Replays also use the workspace dependencies. |
| **[Commit audit](verification/regressions/README.md)** | `python3 verification/regressions/check-commit-behaviors.py` | Checks the frozen commit inventory and current test references. Requires full Git history. |

`pnpm test:studio` runs the [manifest](scripts/studio-suites.ts) in order. Each command has a 15-minute limit. The runner stops on the first failure or timeout and identifies the command in the log. [CI](.github/workflows/ci.yml) runs `pnpm test:plugin-authors` and `pnpm test:studio:remote-provider` separately.

On PRs to and pushes on `main`, CI also checks the manifest and runs proofs, replays, the commit audit, lint, native decoder compilation, platform tests, the production build, Chromium entry-point acceptance and the Docker image build against PostgreSQL 18 + Redis 8.

[Nightly verification](.github/workflows/nightly.yml) runs daily at **02:23 UTC** and on manual dispatch. It repeats the proofs, replays and audit, and runs [backup restore, multi-replica settlement and HTTPS entry](docs/OPERATIONS.md#夜间验证) in independent jobs with synthetic data.

---

## 6. 🏗️ Architecture and Project Layout

<a id="architecture"></a>

### Process topology

```mermaid
flowchart LR
  B["Browser (/studio)"] --> W["Next.js Web (apps/web)"]
  W --> A["NestJS API (apps/api)"]
  A --> P[("PostgreSQL 18")]
  A --> S[("Private disk / S3 object storage")]
  P --> D["Job scheduler & Outbox"]
  D --> R[("Redis 8 / BullMQ")]
  R --> E["Execution worker (apps/worker)"]
  E --> P
  E --> S
  E --> M["Cloud models / remote plugins / QuickJS sandbox"]
  G["Self-hosted GPU nodes (/agent)"] --> A
```

### Monorepo layout

`apps/*`, `packages/*` and `plugins/*` are pnpm workspace packages. Cross-package imports use `@fumiao/<package>`. ESLint enforces the [workspace dependency rules](scripts/workspace-boundaries.mjs).

| Directory | Purpose |
| --- | --- |
| `apps/web` | Next.js 16 / React 19 frontend (home, sign-in, `/studio`, React Flow node canvas, settings console, and `/api` `/agent` `/media` proxies) |
| `apps/api` | NestJS 11 HTTP service (Studio protocol, workspace auth, private media streaming, node gateway, plugin page and action proxies) |
| `apps/worker` | BullMQ background process (async generation, job polling, storyboard composition, workspace event delivery and reconciliation) |
| `packages/plugin-sdk` | Plugin manifest, Studio model forms, extension contributions (`contributes`) and node-pool contracts |
| `packages/platform` | Core domain layer (ledger, leases, queue scheduling, object storage, QuickJS sandbox, plugin lifecycle and encryption) |
| `packages/original-api` | Studio business protocol layer (accounts, workspaces, asset library, canvases, chat, top-ups and storyboard export) |
| `packages/image-import` | Off-thread image decoding and format normalization (native CMake/C++ HEIF decoder and AVIF WASM) |
| `packages/web-compat`, `media-runtime` | Frontend compatibility routes, static asset manifest and media runtime helpers |
| `plugins/` | Sources for official model adapters, GPU node pool, storyboard exporter, top-up channels and importable extensions |
| `migrations/`, `scripts/` | PostgreSQL SQL migrations, admin bootstrap, legacy data import, job reconciliation, plugin packing and worktree environment scripts |
| `baseline/` | Static assets shipped with the studio, file fingerprints and HTTP route contract manifests |
| `tests/` | Platform concurrency tests, plugin contract tests and Playwright entry-point integration tests |

<a id="docs"></a>

### Documentation

Most of the documents below are currently written in Chinese.

| Document | Contents |
| --- | --- |
| [Agent instructions (`AGENTS.md`)](AGENTS.md) | Verification scope, synthetic test data and production approval |
| [Local studio (`docs/STUDIO.md`)](docs/STUDIO.md) | Persistent non-Docker local setup, HTTPS reverse proxy and plugin settings pages |
| [Operations & acceptance (`docs/OPERATIONS.md`)](docs/OPERATIONS.md) | Process topology, credential and media security, write-freeze backup and restore drills, failure semantics and multi-instance verification |
| [Plugin development (`docs/PLUGINS.md`)](docs/PLUGINS.md) | `.fmplugin.json` packaging and publishing, update sources, host capabilities, node pool v1 and the remote HTTP protocol |
| [Plugin extensibility (`docs/PLUGIN_EXTENSIBILITY.md`)](docs/PLUGIN_EXTENSIBILITY.md) | `contributes` v1 architecture, settings lifecycle, workspace events, exporter and payment extension design |
| [GPU nodes & parameters (`docs/NATIVE_GPU.md`)](docs/NATIVE_GPU.md) | Input freezing, FFprobe / decode validation of outputs and node capability declarations |
| [Data migration (`docs/MIGRATION.md`)](docs/MIGRATION.md) | Exporting legacy Pure backups, verifying fingerprints and importing into a new instance |

---

## 7. 🤝 Contributing

Report bugs, suggest features or share plugins via [GitHub Issues](https://github.com/ninjaz0/fumiao/issues).

Before submitting code, read the [acceptance workflow](docs/OPERATIONS.md#验收与发布职责).

1. Create a separate worktree and a feature / fix branch (`feat/*` or `fix/*`) from the latest `main`.
2. Reproduce, implement and self-test in the isolated environment, and run `pnpm lint`, `pnpm typecheck`, `pnpm typecheck:web` and the tests for the affected area.
3. Open a PR with a clear description of the change, verification notes and route / viewport screenshots where relevant, and wait for CI `verify` to pass.

---

<div align="center">

<sub>Fumiao (弗淼) — From one idea to a finished film</sub>

</div>

<img src="https://capsule-render.vercel.app/api?type=waving&color=0:38bdf8,50:818cf8,100:9333ea&height=90&section=footer" alt="Fumiao footer" width="100%" />
