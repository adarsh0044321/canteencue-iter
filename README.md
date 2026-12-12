# CanteenCue ITER 🍽️⚡

**AI-assisted college canteen food decision engine & multi-outlet dining platform for ITER campus students.**

CanteenCue connects students with verified ITER campus menus across **9 campus outlets (841 dishes)**, balancing cravings, budget limits, dietary & allergy constraints, and preparation time windows with instant offline determinism and zero-hallucination AI grounding.

> **INPUT CRAVING & BUDGET → NLP PREFERENCE & ALLERGY EXTRACTION → CONSTRAINT & INGREDIENT FILTERING → ADAPTIVE MULTI-OPTION RANKING → ZERO-DOWNTIME DECISION**

[![Live App](https://img.shields.io/badge/Live%20App-canteencue--iter.pages.dev-orange.svg)](https://canteencue-iter.pages.dev)
[![Release](https://img.shields.io/badge/Release-v1.1-success.svg)](https://github.com/adarsh0044321/canteencue-iter)
[![Platform](https://img.shields.io/badge/Platform-Web%20%7C%20React%2019%20%7C%20TypeScript-brightgreen.svg)](https://react.dev)
[![Vite](https://img.shields.io/badge/Vite-8.3-646CFF.svg)](https://vitejs.dev)
[![AI Engine](https://img.shields.io/badge/AI%20Engine-Adaption%20AI%20%7C%20Personal%20Gemini%20%7C%20Offline-blue.svg)](https://docs.adaptionlabs.ai)
[![Database](https://img.shields.io/badge/Database-Supabase%20PostgreSQL-3ECF8E.svg)](https://supabase.com)
[![Tests](https://img.shields.io/badge/Tests-154%2F154%20Passing-success.svg)](https://vitest.dev)
[![Linter](https://img.shields.io/badge/Oxlint-0%20Warnings%20%7C%200%20Errors-brightgreen.svg)](https://oxc.rs)
[![License](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

---

## 📌 Overview & Problem Statement

Collegiate dining across ITER regularly involves tough everyday constraints:
* **Short Lecture Breaks**: 10–15 minute windows between classes require quick knowledge of what is fast to prepare and on which floor.
* **Scattered Campus Outlets**: Menus span **9 outlets across Ground, 2nd, 3rd, 4th, and 5th Floors** (*URBAN FLAVOURS, HALKA PHULKA, Maggie Point, Mughlai Affair's, Store-1, ITER JUICE CENTRE, SAI KHANA KHAZANA, Anna's Restaurant & Catering, Foods and Fun*), making manual comparison slow.
* **Strict Student Budgets**: Finding satisfying meals under ₹50, ₹80, or ₹100 without surprises (and explaining impossible constraints like chicken under ₹50 instead of inventing prices).
* **Dietary & Allergy Safety**: Strict vegetarian, egg-containing, and non-vegetarian boundaries, plus allergy detection that refuses to certify dishes as allergen-safe until ingredient lists are verified.
* **Resilient AI Availability**: Cloud models can rate-limit or truncate mid-sentence; CanteenCue detects incomplete responses and degrades seamlessly to its deterministic campus engine.

**CanteenCue ITER** combines **Hybrid AI Routing** (Adaption AI System Proxy + optional Personal Google Gemini key + Built-in Deterministic Engine) with Cloudflare Pages Functions, Supabase Auth/Postgres RLS, and privacy-first 7-day chat retention.

---

## 📸 Application Interface Tour

Screenshots from the CanteenCue ITER interface (`docs/screenshots/`):

### 🔐 1. Authentication & Account Continuity

| Desktop Split Dining Login | "Welcome Back" Switcher | Responsive Mobile Login |
| :---: | :---: | :---: |
| <img src="docs/screenshots/01_login_dining_desktop.png" width="360" alt="Desktop Login" /> | <img src="docs/screenshots/02_welcome_back_switcher.png" width="360" alt="Welcome Back Switcher" /> | <img src="docs/screenshots/08_login_mobile_view.png" width="360" alt="Mobile Login View" /> |
| *Dining UI, Gmail validation & Turnstile support* | *Saved account resume & switcher* | *Focused mobile sign-in flow* |

---

### 🍱 2. Decision Workspace & Multi-Outlet Menu Catalog

| Conversational Hero & Guided Criteria | Multi-Outlet Campus Menu Catalog | AI Recommendation & Alternatives |
| :---: | :---: | :---: |
| <img src="docs/screenshots/03_hero_workspace.png" width="360" alt="Hero Workspace" /> | <img src="docs/screenshots/04_menu_catalog_modal.png" width="360" alt="Menu Catalog Modal" /> | <img src="docs/screenshots/05_ai_decision_recommendation.png" width="360" alt="AI Decision Recommendation" /> |
| *Natural prompt, voice input & quick criteria pills* | *841 dishes across 9 campus outlets* | *Primary pick, fit reasons & adaptive alternatives* |

---

### ⚙️ 3. AI Model Controls & 7-Day Conversation History

| AI Model Configuration & Diagnostics | 7-Day Auto-Pruned Chat History Drawer |
| :---: | :---: |
| <img src="docs/screenshots/06_ai_model_settings.png" width="460" alt="AI Settings Modal" /> | <img src="docs/screenshots/07_chat_history_7days.png" width="460" alt="7-Day History Drawer" /> |
| *System Settings default, personal Gemini HttpOnly vault & latency log* | *Searchable past decisions with cloud delete retries & 7-day expiry* |

---

## 🔄 Operational Architecture & Flowcharts

### 1. End-to-End Decision Lifecycle & Hybrid Routing
```mermaid
flowchart TD
    subgraph Student["🎓 Student Food Request"]
        S1["Enter Prompt or Quick Filters<br/>(Budget, Time, Allergy, Option Count)"] --> S2{"Food / Canteen Guard"}
    end

    subgraph Router["⚡ Hybrid Routing Gateway"]
        S2 -- "Standard Query / Offline" --> D1["Deterministic Campus Engine"]
        S2 -- "Conversational / Live AI" --> R1{"Active AI Provider"}
        R1 -- "System Settings" --> A1["/adaption Edge Proxy<br/>(Adaption AI Pool + Truncation Guard)"]
        R1 -- "Personal Gemini Key" --> G1["/gemini Edge Proxy<br/>(HttpOnly Cookie Vault + Gemini 3.x)"]
        A1 & G1 --> V1{"Grounded + Safe?"}
        V1 -- "Yes" --> U1["Render Card & Adaptive Options"]
        V1 -- "Hallucinated / Unverified Allergy / Timeout" --> D1
    end

    subgraph DeterministicEngine["🏛️ Deterministic Engine Core"]
        D1 --> P1["NLP Preference, Count & Allergy Parser"]
        P1 --> F1["Constraint & Ingredient Verification Filter"]
        F1 --> K1["Deterministic Hash-Seeded Ranker & Combo Pairing"]
        K1 --> U1
    end

    subgraph Persistence["💾 Privacy & Session Sync"]
        U1 --> H1["IndexedDB / LocalStorage + Authenticated Supabase Sync"]
        H1 --> H2["7-Day Expiry Pruning + Cloud Delete Retry Queue"]
    end
```

---

### 2. Navigation & Profile Modal Architecture
The left sidebar exposes **Canteen Menu** and **Craving Helper** as primary navigation links, while **Change Avatar**, **Use Your Own API**, and **Support** open from the bottom-left **Profile Menu** popover (with mutually exclusive modal transitions):

```mermaid
stateDiagram-v2
    [*] --> None : Workspace Ready

    None --> MenuModal : Click 'Canteen Menu'
    None --> QuickOptions : Click 'Craving Helper'
    None --> ProfileMenu : Click Profile Card
    ProfileMenu --> AvatarModal : Click 'Change Avatar'
    ProfileMenu --> ApiConfig : Click 'Use Your Own API'
    ProfileMenu --> SupportModal : Click 'Support'

    MenuModal --> None : Close / New Decision
    QuickOptions --> None : Close / New Decision
    AvatarModal --> None : Close / New Decision
    ApiConfig --> None : Close / New Decision
    SupportModal --> None : Close / New Decision
```

---

### 3. 7-Day Chat Lifecycle & Deletion Reliability
```mermaid
flowchart LR
    A["Decision Created"] --> B["IndexedDB / LocalStorage + Supabase (Auth Only)"]
    B --> C["Sync & Startup Pruning (< 7 Days)"]
    C --> D{"Within 7 Days?"}
    D -- "Yes" --> E["Shown in Past Decisions"]
    D -- "No" --> F["Removed from Local Storage + Hourly pg_cron Purge in Postgres"]
    E --> G["User Deletes Decision"]
    G --> H{"Cloud Delete Succeeded (3x Retry)?"}
    H -- "Yes" --> I["Removed Locally & in Cloud"]
    H -- "No" --> J["Queued in Pending Deletes + Sidebar Retry Alert"]
```

---

## 🏗️ Core Modules & Key Features

### 🎓 1. Conversational Decision Workspace (`src/components/`)
- **Voice & Text Prompting (`PromptInput.tsx`)**: Web Speech API voice capture alongside natural-language chat.
- **Adaptive Option Count & Confirmation Lock (`MoreOptionsPanel.tsx`, `preferenceParser.ts`, `aiService.ts`)**:
  - Budget exploration (`"I have ₹50"`, `"more options"`) surfaces diverse cross-outlet alternatives with an inline **Hide / Show** toggle and **Explore other matches**.
  - Explicit single picks (`"just one"`, `"one random recommendation"`, `"surprise me"`), custom counts (`"2 options"`, `"top 3"`), item detail views (`"Tell me more about ..."`), and confirmations (`"fine lets go with that"`) suppress unwanted alternative cards and lock confirmations onto the chosen dish.
- **Allergy Safety Gate (`constraintFilter.ts`, `preferenceParser.ts`)**: Recognizes peanut/nut, dairy/lactose, gluten/wheat, egg, soy, sesame, and shellfish allergies, inspects `ingredients[]` when present, and refuses to present bundled unverified-ingredient dishes as allergy-safe.

### 🍱 2. 9-Outlet Catalog & Multi-Index Search (`src/data/`)
- **`MenuCatalogIndex` (`src/data/menuIndex.ts`)**: In-memory $O(1)$ ID & shop hash maps, binary-search budget slicing, inverted keyword index, and single-pass outlet aggregates over **841 dishes**.
- **`MenuModal.tsx`**: Tabbed browsing across all 9 outlets with live search, Veg / Egg / Non-Veg toggles, price filters, floor tags, and direct *"Ask Assistant"* actions.

### ⚡ 3. Cloudflare Pages Edge Proxies (`functions/`)
- **`/adaption` (`functions/adaption.js`)**: System AI proxy with server-side key pooling (`ADAPTION_API_KEYS`), model allowlisting, 429 key failover, mid-sentence truncation detection, and anti-DoW token/payload clamping.
- **`/gemini` (`functions/gemini.js`)**: Personal Google AI Studio key proxy (`gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`, `gemini-3.8-flash`, `gemini-3.6-flash`) using an **`HttpOnly; Secure; SameSite=Strict` AES-GCM sealed cookie vault (`cc_gemini_vault`)** — personal keys never sit in `localStorage` or account metadata.
- **`/support` (`functions/support.js`)**: Validated support ticket relay with Telegram Bot delivery, optional Supabase `support_tickets` persistence, honeypot filtering, and Turnstile verification.

### 🔐 4. Auth, Mascots & Dynamic Build Headers
- **PKCE Google OAuth & Gmail Signup (`authService.ts`, `LoginPage.tsx`, `ResetPasswordModal.tsx`)**: `@gmail.com` enforcement, required full name (`2–60` chars), Cloudflare Turnstile widget support, Google profile photo sync with random foodie mascot fallback, and isolated per-account session/chat binding.
- **Trusted Build CSP Generation (`src/config/securityHeaders.ts`, `vite.config.ts`)**: Dynamically generates `dist/_headers` (`connect-src`) from build-time `VITE_SUPABASE_URL` / `SUPABASE_URL` so custom Supabase deployments work cleanly under strict Content Security Policy.

---

## 🏪 Campus Outlets & Menu Directory (9 Outlets • 841 Dishes)

| Outlet Name | Floor | Specialties | Item Count | Price Range | Dietary Coverage |
| :--- | :---: | :--- | :---: | :---: | :--- |
| **Anna's Restaurant & Catering** | 3rd & 5th Floor | Dosas, Samosas, Thalis, Chinese, Tandoor, Biriyani | 192 | ₹10 – ₹349 | Veg, Egg & Non-Veg |
| **URBAN FLAVOURS** | Ground Floor | Wraps, Rolls, Pasta, Fried Chicken, Waffles, Pizza, Bao | 149 | ₹60 – ₹170 | Veg, Egg & Non-Veg |
| **Foods and Fun** | 4th Floor | Burgers, Wraps, Longers, Maggi, Nescafé, Fries, Salads | 138 | ₹25 – ₹249 | Veg & Non-Veg |
| **SAI KHANA KHAZANA** | 2nd Floor | Starters, Thalis, Biriyani, Soups, Indian Gravies, Rolls | 106 | ₹15 – ₹160 | Veg, Egg & Non-Veg |
| **Mughlai Affair's** | Ground Floor | Kathi Rolls, Kebabs, Mughlai Curries, Noodles, Biryani | 84 | ₹25 – ₹160 | Veg, Egg & Non-Veg |
| **HALKA PHULKA** | Ground Floor | Vada Pav, Chhole Bhature, Chaats, Dosas, Savji Combos | 66 | ₹10 – ₹170 | 100% Vegetarian |
| **Store-1** | Ground Floor | Kwality Wall's Cones, Magnum, Kulfi, Cups & Party Tubs | 51 | ₹10 – ₹399 | 100% Vegetarian |
| **ITER JUICE CENTRE** | Ground Floor | Fresh Juices, Fruit/Oreo Shakes, Special Shakes, Rasmalai | 42 | ₹35 – ₹65 | 100% Vegetarian |
| **Maggie Point** | Ground Floor | Sweet Corn, Momos, Veg/Corn/Chicken Sandwiches | 13 | ₹40 – ₹90 | Veg & Non-Veg |

### 🔄 Who Updates Campus Menus & Ingredient Verification
* **Catalog Maintainers (`@adarsh0044321` & Contributors)**: Bundled menu items, floor labels, portions, and prices are maintained in [`src/data/menu.json`](src/data/menu.json) and indexed automatically at build/load time by `MenuCatalogIndex`.
* **Live Database Overrides & Verified Ingredients**: When connected to Supabase, `fetchLiveMenuItems()` reads live rows from `public.menu_items` (falling back to the bundled catalog if offline). Populating `ingredients[]` per dish enables ingredient-verified allergy filtering.
* **Community Menu / Price Fixes**: Students can submit menu corrections, price updates, or availability notices directly inside the app via **Profile → Support → Menu / Price Fix** (or the header **Support** button), which relays tickets through `/support` to Telegram and `public.support_tickets`.

---

## 💻 Technology Stack Reference

| Layer | Technology | Purpose |
| :--- | :--- | :--- |
| **Frontend Framework** | React 19.2, TypeScript 6.0 | Declarative UI with lazy-loaded modals and strict typing |
| **Build & Edge Tooling** | Vite 8.3 (Rolldown), Wrangler 4 | Fast builds, chunk splitting, dynamic `_headers` generation & Pages deploy |
| **Edge Functions** | Cloudflare Pages Functions | `/adaption`, `/gemini` (`HttpOnly` AES-GCM key vault), `/support` proxies |
| **Database & Auth** | Supabase (PostgreSQL, Auth PKCE, RLS, `pg_cron`) | Owner-isolated chat sync, support tickets, and 7-day SQL purge job |
| **AI Models** | Adaption AI (`glm-5.3-flash`, etc.), Google Gemini 3.x, Built-in Engine | Multi-turn reasoning grounded in the 841-item catalog |
| **Local Persistence** | IndexedDB, LocalStorage, SessionStorage | Offline history caching, pending-delete queue, 7-day pruning |
| **Verification** | Vitest 5.0, Oxlint | 154 passing automated tests across 9 suites; 0 lint warnings/errors |

---

## 📂 Project Structure

```text
canteencue-iter/
├── docs/
│   └── screenshots/             # UI screenshots referenced in documentation
├── functions/                   # Cloudflare Pages serverless functions
│   ├── _shared/security.js      # CORS allowlist, cf-connecting-ip rate limits, Turnstile, JWT check
│   ├── adaption.js              # System AI proxy (/adaption) with server key pool & failover
│   ├── gemini.js                # Personal Gemini proxy (/gemini) + HttpOnly AES-GCM key vault
│   └── support.js               # Telegram & Supabase ticket relay (/support)
├── public/                      # Static assets, icons & default _headers template
├── src/
│   ├── components/              # Modular React UI components & lazy modals
│   │   ├── AiThinkingPhase.tsx
│   │   ├── AlternativeCard.tsx
│   │   ├── ApiConfigModal.tsx
│   │   ├── AvatarGraphic.tsx
│   │   ├── AvatarModal.tsx
│   │   ├── BackgroundAtmosphere.tsx
│   │   ├── ChatWorkspace.tsx
│   │   ├── FailureCaseCard.tsx
│   │   ├── Header.tsx
│   │   ├── Hero.tsx
│   │   ├── LoginIllustration.tsx
│   │   ├── LoginPage.tsx
│   │   ├── MenuModal.tsx
│   │   ├── MoreOptionsPanel.tsx
│   │   ├── PromptInput.tsx
│   │   ├── QuickChips.tsx
│   │   ├── QuickOptionsModal.tsx
│   │   ├── RecommendationCard.tsx
│   │   ├── ResetPasswordModal.tsx
│   │   ├── SidebarNavigation.tsx
│   │   ├── SmartComboCard.tsx
│   │   ├── SupportModal.tsx
│   │   ├── TradeoffCard.tsx
│   │   └── TurnstileWidget.tsx
│   ├── config/
│   │   └── securityHeaders.ts   # Build-time CSP & security header generator
│   ├── data/
│   │   ├── avatars.ts
│   │   ├── menu.json            # 841-item campus catalog across 9 outlets
│   │   ├── menuIndex.ts         # O(1) maps, binary-search budget & inverted token index
│   │   ├── menuService.ts
│   │   └── types.ts
│   ├── engine/                  # Deterministic Campus Decision Engine
│   │   ├── constraintFilter.ts  # Dietary, budget, exclusions, ingredient & allergy checks
│   │   ├── conversationState.ts # Preference merging & resets
│   │   ├── explanationGenerator.ts
│   │   ├── index.ts
│   │   ├── preferenceParser.ts  # Intent, option-count, negation, typo & allergy parsing
│   │   └── recommender.ts
│   ├── services/
│   │   ├── aiService.ts         # System AI, Gemini vault client & strict catalog grounding
│   │   ├── authService.ts       # PKCE Google OAuth, Gmail signup, Turnstile & profiles
│   │   ├── chatDatabase.ts      # 7-day IndexedDB/localStorage retention & delete retry queue
│   │   ├── hybridRouter.ts      # Food guard + smart AI vs offline dispatch
│   │   └── supabaseClient.ts    # Supabase client, RLS queries & cloud delete retries
│   ├── tests/                   # 9 Vitest suites (154 automated tests)
│   │   ├── authAccountBinding.test.ts
│   │   ├── authAndSession.test.ts
│   │   ├── decisionEngine.test.ts
│   │   ├── hardeningRegressions.test.ts
│   │   ├── hybridRouterAndAutoSwitch.test.ts
│   │   ├── menuCatalogIndex.test.ts
│   │   ├── multipleOptions.test.ts
│   │   ├── negationAndDecisionStarters.test.ts
│   │   └── securityAndHardening.test.ts
│   ├── App.tsx
│   ├── index.css
│   └── main.tsx
├── supabase/
│   ├── functions/               # Supabase Edge Function utilities
│   ├── retention_and_cleanup.sql # Hourly pg_cron 7-day chat expiry function & schedule
│   ├── schema_and_menus.sql     # Core database schema & menu seeding
│   ├── security_patch_rls.sql   # Owner-scoped RLS, signup validation & expiry cleanup
│   └── support_tickets.sql      # Private support tickets schema (RLS locked to service role)
├── .env.example                 # Environment variable template
├── .gitignore
├── .oxlintrc.json
├── index.html
├── package.json
├── tsconfig.json
├── vite.config.ts               # Vite React, local proxy middleware & dynamic _headers build plugin
└── wrangler.jsonc               # Cloudflare Pages configuration
```

---

## 🚀 Getting Started & Local Development

### Prerequisites
* **Node.js 18+** (`Node.js 20+` recommended)
* **npm 9+**

### 1. Clone & Install
```bash
git clone https://github.com/adarsh0044321/canteencue-iter.git
cd canteencue-iter
npm install
```

### 2. Environment Setup
Copy `.env.example` to `.env`:
```bash
cp .env.example .env
```
* Server-side secrets (`ADAPTION_API_KEYS`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `SUPABASE_SERVICE_ROLE_KEY`, `TURNSTILE_SECRET_KEY`) must **never** use a `VITE_` prefix — configure them only in `.env` locally or in **Cloudflare Pages Dashboard → Settings → Environment variables** for production.
* `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` configure the client Supabase project and automatically drive the generated `connect-src` CSP header in `dist/_headers` during `npm run build`.

### 3. Supabase Database Setup (Optional Cloud Sync & Tickets)
Run these scripts cleanly in your Supabase Dashboard **SQL Editor**:
1. `supabase/schema_and_menus.sql` — creates core tables (`outlets`, `menu_items`, `chat_sessions`, `chat_messages`, `product_reviews`).
2. `supabase/security_patch_rls.sql` — applies owner-scoped RLS, signup constraints, chat delete policies, and 7-day purge helpers.
3. `supabase/retention_and_cleanup.sql` — registers the server-side `purge_expired_chat_sessions` function and hourly `pg_cron` job.
4. `supabase/support_tickets.sql` — creates the service-role-only `support_tickets` table.

### 4. Run Locally & Build
```bash
npm run dev     # Starts Vite dev server + /adaption, /gemini, /support local proxies on :3000
npm run build   # Runs tsc -b, builds dist/, and generates dist/_headers from build config
```

---

## 🧪 Automated Testing & Verification

```bash
npm test        # Runs Vitest suite (154/154 tests passing across 9 test files)
npm run lint    # Runs Oxlint across 57 files (0 warnings, 0 errors)
```

### Test Suites (`154 / 154 Passing`)
* `src/tests/securityAndHardening.test.ts` (**41 tests**): Origin/CORS guards, rate-limiting, proxy token clamping, `/adaption`, `/gemini`, `/support` handlers, CSP headers, and truncation failover.
* `src/tests/decisionEngine.test.ts` (**31 tests**): Campus decision scenarios (budgets, cravings, dietary rules, impossible trade-offs, multi-turn exclusions, and combos).
* `src/tests/hybridRouterAndAutoSwitch.test.ts` (**25 tests**): Food guard, offline/online dispatch, confirmation locking, custom Gemini failover, and truncation recovery.
* `src/tests/authAndSession.test.ts` (**18 tests**): OAuth flow, email validation, guest/profile persistence, and 7-day chat lifecycle.
* `src/tests/hardeningRegressions.test.ts` (**10 tests**): Allergy & ingredient verification gate, expired `localStorage` pruning, cloud delete retries, `HttpOnly` Gemini cookie vault, and dynamic CSP header generation.
* `src/tests/multipleOptions.test.ts` (**8 tests**): Multi-option budget exploration, exact count control (`1`, `2`, `3`), and detail inquiry behavior.
* `src/tests/negationAndDecisionStarters.test.ts` (**8 tests**): Hinglish/slang negations and immediate recommendations on open prompts.
* `src/tests/authAccountBinding.test.ts` (**7 tests**): PKCE callback binding, password recovery retention, and cross-tab metadata/chat write isolation.
* `src/tests/menuCatalogIndex.test.ts` (**6 tests**): `MenuCatalogIndex` $O(1)$ lookup, binary-search budget range slicing, and inverted token queries.

---

## 🔒 Security & Privacy

* **Server-Side AI & Support Secrets**: System AI (`ADAPTION_API_KEYS`), Telegram credentials, and Turnstile secrets stay strictly inside Cloudflare Pages Functions runtime (`functions/`).
* **Protected Personal Key Storage**: Personal Google AI Studio keys are never persisted in plaintext to `localStorage` or Supabase `user_metadata`; they are sealed into an `HttpOnly; SameSite=Strict` AES-GCM cookie vault (`cc_gemini_vault`) via `/gemini`.
* **Build-Driven Content Security Policy**: `dist/_headers` locks `script-src 'self'` (plus Turnstile) and dynamically binds `connect-src` to the configured `VITE_SUPABASE_URL` at build time.
* **Row-Level Security & 7-Day Retention**: Owner-scoped Supabase RLS isolates user chats, local expired sessions are actively pruned from browser storage, and `purge_expired_chat_sessions` cleans expired cloud rows server-side.
* **Allergy Verification Guardrail**: Allergy queries reject unverified menu items instead of assuming dishes are allergen-free without verified ingredients.

---

## 📄 License

Distributed under the **MIT License**. See [`LICENSE`](LICENSE) for complete terms.

---

## 👥 Core Project Team & Contributors

* **Adarsh Kumar Singh** ([@adarsh0044321](https://github.com/adarsh0044321) · [LinkedIn](https://www.linkedin.com/in/adarsh-kumar-singh-166b76317/) · [Portfolio](https://adarshsingh.is-a.dev/)) — Project Lead & Maintainer: Full-Stack Architecture, Campus Menu Updates, Hybrid AI Routing, Cloudflare Edge Proxies, Security Hardening (`cc_gemini_vault`, Allergy Safety, 7-Day Retention & Dynamic CSP) & Deterministic Decision Engine.
* **Ashirvad Kumar Singh** ([@viru015](https://github.com/viru015)) — Data Structure Engineering: `MenuCatalogIndex` ($O(1)$ Partition Maps, $O(\log N)$ Binary-Search Budget Slicing, Inverted Token Search & Outlet Aggregates).
* **Ujjawal Singh Rajput** ([@ujjawalsinghrajput123](https://github.com/ujjawalsinghrajput123)) — Multi-Option Recommendation Exploration & `MoreOptionsPanel` UX (`#4`).
* **Nayam Raj** ([@Nayamraj-2K30](https://github.com/Nayamraj-2K30)) — Documentation Improvements (`#5`).
* **CanteenCue ITER** ([@canteencue-iter](https://github.com/canteencue-iter)) & **CodeRabbit AI** (`coderabbitai[bot]`) — Security Review, PKCE Auth & Account-Binding Hardening.
