<div align="center">

# Float402 Mission Control

**Scoped spending authority, live invoice reconciliation, and liquidity protection for autonomous AI teams — enforced on-chain by Stellar Soroban.**

<p>
  <a href="https://float402-mission-control-stellar.vercel.app"><strong>Live Read-Only App</strong></a>
  ·
  <a href="https://youtu.be/F41m196Tluk"><strong>Demo Video (1:45)</strong></a>
  ·
  <a href="JUDGE.md"><strong>90-Second Judge Walkthrough</strong></a>
  ·
  <a href="https://stellar.expert/explorer/testnet/contract/CCDEJYHJV5E7DXK2HJANNU4W4GFBAFMY4IBG5XAZS7WIY3JFLUH3TOBQ"><strong>Verified Testnet Contract</strong></a>
  ·
  <a href="LICENSE"><strong>MIT License</strong></a>
</p>

<p>
  <a href="#english"><strong>English</strong></a>
  &nbsp;·&nbsp;
  <a href="#turkce"><strong>Türkçe</strong></a>
</p>

</div>

---

## <a id="english"></a>English

### Built from Scratch for Stellar Hacks: Full Orbit 2026

**Float402 Mission Control** is built natively on **Stellar Soroban** and the **Official Testnet USDC Stellar Asset Contract (SAC)**. It solves a practical problem for any company giving AI tools or agents access to operating funds: **how do you let an AI team pay approved APIs and vendors without exposing company wallets, paying duplicate invoices, or draining cash needed for payroll?**

### In 20 Seconds: Today's Problem vs. Float402

| What Goes Wrong Today | How Float402 Solves It on Stellar Soroban |
| :--- | :--- |
| **Shared wallet keys or prompt-only limits** leave the entire treasury exposed if an AI agent loops or misbehaves. | **One 3-role Soroban vault (`MissionVault` v2):** the Owner approves exact `(worker, vendor)` pairs, the Manager sets task budgets with **zero withdraw rights**, and each Worker pays only its own cap. |
| **Unused agent budgets sit stranded** across scattered wallets with manual recovery. | **One `close()` transaction** atomically sweeps every unallocated reserve and unused worker balance back to the company (`1.00 = 0.30 spent + 0.70 reclaimed`, `0.00` gap). |
| **Invoices and payments require hours of manual matching** and invite double-payments. | **Live Payment Review (`/reconcile`)** parses PDFs, scanned images (OCR), and CSVs locally in the browser and checks hashes live against Soroban Testnet RPC. |
| **Idle cash gets pushed blindly into DeFi** without checking next week's payroll or pool liquidity. | **30-Day Liquidity Guard (`/treasury`)** uses 7-decimal integer (`bigint`) math to separate committed bills and buffers first, then runs **fail-closed Testnet checks** on Blend v2 & DeFindex pools before any allocation. |

> [!IMPORTANT]
> **Strict Honest Scope:** Float402 is a **read-only inspection and Testnet-only governance showcase** (**Mainnet NO-GO**, zero server private keys, zero browser transaction signing). Every live RPC view is visibly separated from browser-local simulators.

---

### How to run

**No install:** open the live app at **[float402.vercel.app](https://float402.vercel.app)**.

**On your computer** (Node.js 24 with npm; tested on Windows, no wallet or Stellar account needed):

```bash
git clone https://github.com/WalAngeL06/float402-mission-control-stellar.git
cd float402-mission-control-stellar
npm --prefix web ci && npm --prefix web run build && npm --prefix web run start
```

Then open <http://localhost:3000>. To check the on-chain proof yourself, run `npm ci && npm run verify:testnet`.

**Environment variables:** none are required. `GEMINI_API_KEY` is optional (server side only) and adds Gemini-written answers on `/treasury`; without it the built-in engine answers.

**What is real and what is simulated**

| Part | Status |
| :--- | :--- |
| `MissionVault` contract, its 11 transactions and `/panel` | **Real** on Stellar Testnet; the run is finished and the vault is closed |
| `/reconcile` live check and `/treasury` pool inspection | **Real** read-only Testnet queries; uploaded invoices stay in your browser |
| `/sandbox`, `/rescue`, `/checkout` | **Simulated** in the browser; no funds move and `/checkout` is not standard x402 |
| DeFi deposits, mainnet, wallet signing in the web app | **Not built**; Testnet only |

### Road to Mainnet

Float402 runs on **Testnet only** today. We plan to keep building it after the hackathon, and mainnet is the goal. We will not hold real funds until every step below is done:

1. **Independent audit:** an external security audit of `MissionVault`, with every finding fixed and retested.
2. **Safer keys:** multisig or hardware-backed custody for the Owner, plus a tested key-recovery process.
3. **USDC freeze and clawback plan:** clear recovery steps if the issuer freezes or claws back funds.
4. **Wallet signing:** Owners and Managers run missions from the web app with their own wallet; the server still holds no private keys.
5. **Testnet pilot:** real teams run full missions, with monitoring and alerts for failed payments and contract storage expiry.
6. **Limited mainnet launch:** official mainnet USDC, low vault limits and a few teams first; limits rise only after stable use.

DeFi deposits come after that, with their own review. The safety checks on `/treasury` stay read-only until then.

### Priority Feature Architecture (Core → Extensions)

```mermaid
flowchart LR
  O["1. Company Owner<br/>Approve (worker, vendor) pairs<br/>Fund 1.00 USDC · Close & Reclaim"] --> V["MissionVault v2<br/>(Stellar Soroban Testnet)<br/>Holds Official Testnet USDC SAC"]
  M["2. Mission Manager<br/>0 Withdraw · 0 Whitelist Rights<br/>Assigns Bounded Task Grants"] --> V
  V -->|"0.40 cap · 0.20 max/tx"| W1["3A. Research Agent<br/>Pays Approved Vendor Only<br/>0.12 + 0.08 = 0.20 USDC"]
  V -->|"0.30 cap · 0.25 max/tx"| W2["3B. Vision Agent<br/>Pays Approved Vendor Only<br/>0.10 USDC"]
  W1 -->|"close() sweep"| R["Reclaimed to Owner<br/>+0.70 USDC (0.00 unaccounted)"]
  W2 -->|"close() sweep"| R
```

1. **Core — 3-Role Shared Soroban Vault (`contracts/mission-vault`):** Locks Official Testnet USDC SAC in one `MissionVault` v2 contract with `(worker, vendor)` pair allowlists curated strictly by the Owner, zero-withdraw Manager delegation, isolated Worker `require_auth()` payouts, global `BytesN<32>` invoice replay locks, and single-use `close()` sweeps.
2. **Live Mission Control & Printable CFO Receipt (`/panel`):** Queries live Stellar Testnet Soroban RPC directly (no wallet connection needed), verifies WASM SHA-256 and accounting invariants (`funded == spent + unlocked + active + refunded`), documents every on-chain confirmation alongside honest simulation rejections, and exports a print-ready executive `#cfo-receipt`.
3. **Live Invoice & Payment Reconciliation (`/reconcile`):** Drag-and-drop PDFs, scanned images (Tesseract OCR), or CSV batches locally in the browser — corporate documents never leave your device — and toggle **Live Testnet verification** to confirm settled transfers directly on Stellar Testnet.
4. **30-Day Liquidity Guard, Zero-Setup AI & Live DeFi Guardrails (`/treasury`):**
   - **7-decimal integer (`bigint`) cash runway** comparing Zero-Inflow Stress vs. Expected Receivables before sizing any free surplus (`1,995.00 USDC` default).
   - **3-tier Zero-Setup Treasury AI:** Instant deterministic answers out of the box (no setup, no error banners), optional server-side `GEMINI_API_KEY` (`/api/treasury/ai-brief`), or optional loopback local LLMs (`Ollama`, `LM Studio`, `Jan`, `llama.cpp`) with a live connection test and 3-step setup guide.
   - **Fail-closed Testnet DeFi Pool Guardrails:** Live Soroban RPC inspection against **Blend v2** and **DeFindex** Testnet vaults with `13` hard policy gates (asset-address match catching Testnet mock USDC `ASSET_MISMATCH`, utilization circuit breaker, liquidity coverage, `60s` staleness check, and emergency halt).
5. **Beginner-First Onboarding (`Basic / Advanced`, `/learn` & Full `EN / TR`):** First-time visitors start in calm **Basic Mode** with a 20-second visual guide and interactive **30-Second Safe Cash Check**, can read plain-language explanations in **`/learn`**, and can toggle **Advanced Mode** or **English / Türkçe** from the header on any route.
6. **Isolated Local Policy Simulators & Unsigned SDK (`sdk/`, `/sandbox`, `/rescue`, `/checkout`):** Stress-test rules side-by-side (`Policy A vs B`), rehearse deterministic `9`-stage vendor failover (`0.32 / 0.68`), run an ephemeral loopback HTTP 402 flow, or build unsigned Testnet XDRs via `sdk/cli.mjs` — clearly badged as local simulations isolated from on-chain Testnet proof.

---

### 8-Screen Unified Mission Control Map

| Route | Workspace | Mode Badge | What It Actually Does (Honest Execution Boundary) |
| :--- | :--- | :--- | :--- |
| [`/`](https://float402-mission-control-stellar.vercel.app/) | **Overview** *(Basic / Advanced)* | `Testnet Proof + Hub` | **Basic Mode (default):** plain-language summary, live-proof CTA, and local 7-decimal `bigint` Safe Cash Check. **Advanced Mode:** verified Testnet proof + 6-workspace hub |
| [`/learn`](https://float402-mission-control-stellar.vercel.app/learn) | **Learn & Guide** | `Beginner Guide` | Plain EN/TR walkthrough, 4-step safety diagram, filterable 8-term glossary (clarifying treasury/spending safety, not a speculative `trading` exchange), and guided bridge to Advanced views |
| [`/panel`](https://float402-mission-control-stellar.vercel.app/panel) | **Mission Control** | `Live Testnet Read-Only` | Live Soroban RPC verification (`/api/mission/live`) + printable `#cfo-receipt` (`1.00 = 0.30 + 0.70 USDC`) |
| [`/reconcile`](https://float402-mission-control-stellar.vercel.app/reconcile) | **Payment Review** | `Live RPC + Local AI` | Browser-local PDF/OCR/CSV extraction + opt-in live Soroban RPC hash verification (`/api/mission/payments`) |
| [`/treasury`](https://float402-mission-control-stellar.vercel.app/treasury) | **Treasury & DeFi** | `Local Plan + Live Pool RPC` | 30-day integer cash forecast + 3-tier zero-setup AI + live read-only Testnet Blend v2 / DeFindex pool guardrails & unsigned simulation |
| [`/sandbox`](https://float402-mission-control-stellar.vercel.app/sandbox) | **Policy Sandbox** | `Local Simulation` | Browser-local rule engine + side-by-side `Policy A vs B` compare + unsigned Testnet manifest export |
| [`/checkout`](https://float402-mission-control-stellar.vercel.app/checkout) | **Agent Checkout** | `Local Simulation (402)` | Simulated HTTP 402 → SVG flow (`x402Compliant: false`); runs inside the browser on hosted Vercel, or against a local server (`127.0.0.1:4021`); excluded from `/panel` CFO receipts |
| [`/rescue`](https://float402-mission-control-stellar.vercel.app/rescue) | **Mission Rescue** | `Local Simulation` | Deterministic 9-stage (`0.32 / 0.68`) vendor failover drill, isolated from the historical `0.30 / 0.70` Testnet proof |

---

### Verified Stellar Testnet Proof (`1.00 = 0.30 + 0.70 USDC`)

| Evidence Item | Verified Value |
| :--- | :--- |
| **Live Read-Only Dashboard** | [`https://float402-mission-control-stellar.vercel.app`](https://float402-mission-control-stellar.vercel.app) · [`JUDGE.md`](JUDGE.md) |
| **Contract (`MissionVault` v2)** | [`CCDEJYHJV5E7DXK2HJANNU4W4GFBAFMY4IBG5XAZS7WIY3JFLUH3TOBQ`](https://stellar.expert/explorer/testnet/contract/CCDEJYHJV5E7DXK2HJANNU4W4GFBAFMY4IBG5XAZS7WIY3JFLUH3TOBQ) |
| **Verified On-Chain WASM SHA-256** | `d4470ebb32182b5ec6bdd9a40335a2ca906c6ad3fe2788694c625178dec8269f` (`19,235` bytes) |
| **Asset (7-Decimal SAC)** | Official Testnet USDC SAC [`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA) |
| **Confirmed Testnet Run** | **`11` confirmed transactions** (ledgers `6494323–6494335`) producing **`5` SAC `transfer` events** (`2.00 USDC` gross volume = `1.00` Owner fund + `0.30` Research/Vision payouts + `0.70` Owner close sweep) |
| **Key transactions** | Fund 1.00: [`34bbdfb3…`](https://stellar.expert/explorer/testnet/tx/34bbdfb3a2f99a58c959e95b44deb604bb630a51137ceaf6569bfc1fd6d24163) · Payments: [`04794d86…`](https://stellar.expert/explorer/testnet/tx/04794d86d99d4badfbbc5a43b8315309a285ef90b0edba595463de8eff25ae36) [`24280e2f…`](https://stellar.expert/explorer/testnet/tx/24280e2f7a266229078a976932ff86dc08d20aef1da0be963be1ad34fa399fb9) [`31c1ca57…`](https://stellar.expert/explorer/testnet/tx/31c1ca571774a3c3a368dd8068b2b8a81bf47a93e09098b8c428e4fb6d908619) · Close, 0.70 returned: [`6c72d953…`](https://stellar.expert/explorer/testnet/tx/6c72d953e4abee2c4551c1c4c4b184e11f3d6529bc3339f6d7b84c1d4202e16b) |
| **Verified Invariant** | `funded (10_000_000) == spent (3_000_000) + unlocked (0) + active_allocated (0) + refunded (7_000_000)` · `untracked_surplus == 0` |
| **Honest Rejection Logs (`5`)** | `3` Soroban contract simulation rejections (`#15` over-cap, `#13` wrong vendor, `#21` unapproved pair) + `2` dated local CLI signer failures (`close()`, `approve_pair()` missing Owner key — contract-level auth proven directly in Rust non-`mock_all_auths` tests). **No fabricated hashes.** |

---

### 1-Command Independent Verification & Local Quickstart

```bash
# 1. Independently verify all 11 Testnet txs, 5 SAC transfer events, live WASM SHA-256 & fail-closed mutation tests (19 tests)
npm ci && npm run verify:testnet && npm run test:verifier

# 2. Run the full web unit suite (201 tests), static safety checks, linter & production build
npm --prefix web ci
npm --prefix web test && npm --prefix web run check:no-mock && npm --prefix web run lint && npm --prefix web run build

# 3. Run the web console locally (http://localhost:3000)
npm --prefix web run start
```

<details>
<summary><strong>Technical Reference: Smart Contract Tests, SDK CLI, Manifest Format & Security Boundaries</strong></summary>

#### 1. Smart Contract, Checkout, SDK & Security Audits

```bash
# Soroban smart contract unit, non-mock_all_auths, rollback & TTL/archival tests (38/38 passing)
cd contracts/mission-vault
cargo test --locked
cargo clippy --locked --tests -- -D warnings
stellar contract build --locked

# Local checkout engine, SDK planner, workspace/git hygiene & dependency vulnerability checks
npm run test:checkout
npm run test:sdk
npm run security:scan
npm audit --omit=dev && npm --prefix web audit --omit=dev
```

#### 2. Optional Local Loopback Checkout Server (`/checkout`)

```bash
# Terminal 1 — ephemeral HTTP 402 -> SVG server strictly bound to 127.0.0.1:4021
npm ci && npm run demo:agent-checkout

# Terminal 2 — production web UI -> http://localhost:3000/checkout
npm --prefix web run start
```

#### 3. Unsigned SDK Inspection & Minimal Manifest (`7`-Decimal Integer Stroops)

```bash
node sdk/cli.mjs --manifest sdk/examples/mission-v2-inspect.json --json
npm run --silent sdk:plan -- --manifest sdk/examples/mission-next-plan.json --offline --json
```

```json
{
  "schemaVersion": "1.0",
  "networkPassphrase": "Test SDF Network ; September 2015",
  "contractId": "CC6FPUHVEMPG5SF5A6WVHNW5R3GQKEOLNZHVFYJEKJWRK2DSB5KTPLKR",
  "assetContractId": "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
  "actors": {
    "owner": { "alias": "f402-owner", "address": "GD6G27ZPTX2PHLSZ5KY7GKYZFNONGQMSRDT5QEDJGN43BCYDNKMHLO5I" },
    "manager": { "alias": "f402-manager", "address": "GDBRVEOL4L3ORKNEBJMUKQE3ZCLG4QVLF672UQX3U26PYESMXSMWVPGO" },
    "workers": [
      {
        "alias": "f402-research",
        "address": "GBPEYTGBSZRZ5I5KZQZDR3DTU3TOLVOROU6R72L6PI664LMI7R4RTFGW",
        "grantId": "research_v2",
        "vendorAlias": "f402-vendor-research",
        "vendorAddress": "GBA4UHJLTVVMXQZCRXFPBVIW4VXCQ6VFNESNZQCUKIQNS6UG4DHIBXE2",
        "capStroops": "12000000",
        "maxPerPaymentStroops": "4000000",
        "expiry": "1801000000"
      }
    ]
  },
  "budgetStroops": "25000000",
  "missionExpiry": "1804000000",
  "operations": [
    {
      "opId": "op_001",
      "action": "approve_pair",
      "actorAlias": "f402-owner",
      "sourceAccount": "GD6G27ZPTX2PHLSZ5KY7GKYZFNONGQMSRDT5QEDJGN43BCYDNKMHLO5I",
      "agent": "GBPEYTGBSZRZ5I5KZQZDR3DTU3TOLVOROU6R72L6PI664LMI7R4RTFGW",
      "vendor": "GBA4UHJLTVVMXQZCRXFPBVIW4VXCQ6VFNESNZQCUKIQNS6UG4DHIBXE2"
    }
  ]
}
```

#### 4. Key Contract, CLI & Operational Boundaries

- **`revoke_pair` vs `revoke(grant_id)`:** `revoke_pair(agent, vendor)` is a reversible pause; `revoke(grant_id)` permanently cancels the grant and returns unspent balance to `unlocked`. `MAX_GRANTS = 32` is a mission lifetime cumulative cap; `MAX_APPROVED_PAIRS = 64` caps concurrently approved pairs.
- **Invoice Replay Lock:** `DataKey::Invoice(BytesN<32>)` guarantees uniqueness of the exact 32-byte `invoice_id` within one `MissionVault` instance; off-chain commercial delivery remains outside on-chain scope.
- **TTL, Asset & Environment Boundaries:** Built exclusively for Official Testnet USDC SAC (7 decimals); subject to Stellar trustline, freeze, and clawback controls; `518_400`-ledger target Soroban TTL extension clamped to network `max_ttl()`; explicit **Mainnet NO-GO**.
- **CLI Exit Codes & Simulation Scope:** Exit `0` on valid `--offline` preflight or verified online state/time inspection; exit `1` on parse/network/stale-state/invariant failure or `--strict-manifest` error. `preparedUnsignedXdr` is non-null only on valid RPC simulation with verified `closeTime` and never constitutes cryptographic signature proof; multi-op simulations are independent single-tx probes (`batchExecutable: false`).

</details>

---

## <a id="turkce"></a>Türkçe

### Stellar Hacks: Full Orbit 2026 İçin Sıfırdan Tasarlandı

**Float402 Mission Control**, **Stellar Soroban** ve **Resmi Testnet USDC Stellar Asset Contract (SAC)** üzerinde sıfırdan geliştirilmiş kurumsal bir hazine ve AI harcama güvenliği konsoludur. Yapay zekâ araçlarına ve ekiplere şirket bütçesi kullanma yetkisi verilirken yaşanan üç somut sorunu çözer: **AI'ın kasayı boşaltmasını engellemek, aynı faturanın iki kez ödenmesini önlemek ve yaklaşan maaş/fatura nakdini DeFi likidite riskinden korumak.**

### 20 Saniyede Float402 Nedir?

| Bugünkü Riskli Düzen | Stellar Soroban Üzerinde Float402 Çözümü |
| :--- | :--- |
| **Ortak cüzdan anahtarı paylaşmak veya metin uyarısına güvenmek**, AI ajan hata yaptığında tüm şirket kasasını riske atar. | **3 rollü tek Soroban kasası (`MissionVault` v2):** Şirket Sahibi yalnızca onaylı `(ajan, tedarikçi)` eşleşmelerine izin verir; Yönetici **çekim yetkisi olmadan** görev limiti atar; Ajan yalnız kendi sınırında ödeme yapabilir. |
| **Harcamadan kalan küçük bakiyeler** farklı cüzdanlarda dağılıp unutulur. | **Şirket Sahibi'nin tek `close()` işlemiyle** kullanılmayan tüm rezerv ve kalan bütçe şirkete döner (`1.00 yatırıldı = 0.30 harcandı + 0.70 iade`, kayıp fark `0.00`). |
| **Fatura eşleştirme ve mutabakat** saatler sürer, mükerrer ödeme riskini artırır. | **Canlı Fatura İnceleme (`/reconcile`)** PDF, taranmış görsel (OCR) ve CSV listelerini cihaz dışına çıkarmadan tarayıcıda okur, hash değerlerini canlı Stellar Testnet RPC üzerinden doğrular. |
| **Kasada duran para fatura vadesi hesaplanmadan DeFi'ye sokulursa** ödeme günü likidite sıkışması yaşanır. | **30 Günlük Hazine Planı (`/treasury`)** 7 ondalıklı tam sayı (`bigint`) hesabıyla önce maaş, fatura ve güvenlik tamponunu ayırır; kalan serbest tutar için **Blend v2 ve DeFindex** Testnet havuzlarını hata durumunda kilitleyen 13 kuralla canlı denetler. |

> [!IMPORTANT]
> **Dürüst Kapsam Sınırı:** Float402 **yalnızca salt okunur canlı izleme ve Testnet vitrinidir** (**Mainnet KAPALI**, sunucuda özel anahtar ve tarayıcıda işlem imzalama yoktur). Canlı Testnet RPC ekranları yerel tarayıcı simülatörlerinden açık rozetlerle ayrılmıştır.

---

### Nasıl çalıştırılır

**Kurulumsuz:** canlı uygulamayı açın: **[float402.vercel.app](https://float402.vercel.app/?lang=tr)**.

**Kendi bilgisayarınızda** (Node.js 24 ve npm; cüzdan ya da Stellar hesabı gerekmez):

```bash
git clone https://github.com/WalAngeL06/float402-mission-control-stellar.git
cd float402-mission-control-stellar
npm --prefix web ci && npm --prefix web run build && npm --prefix web run start
```

Ardından <http://localhost:3000> adresini açın. Zincir kanıtını kendiniz doğrulamak için `npm ci && npm run verify:testnet` çalıştırın.

**Ortam değişkenleri:** zorunlu olan yok. `GEMINI_API_KEY` isteğe bağlıdır (yalnız sunucuda) ve `/treasury` sayfasında Gemini yanıtlarını açar; yoksa yerleşik motor yanıtlar.

**Ne gerçek, ne simülasyon:** `MissionVault` sözleşmesi, 11 işlemi ve `/panel` Stellar Testnet üzerinde **gerçektir**; `/reconcile` canlı kontrolü ve `/treasury` havuz sorgusu **gerçek**, salt okunur Testnet sorgularıdır. `/sandbox`, `/rescue` ve `/checkout` tarayıcıda çalışan **simülasyonlardır**. DeFi'ye para yatırma, Mainnet ve web üzerinden cüzdan imzası **yapılmadı**.

### Mainnet yol haritası

Float402 bugün **yalnız Testnet** üzerinde çalışır. Hackathon'dan sonra da geliştirmeye devam etmeyi planlıyoruz; hedefimiz mainnet. Aşağıdaki adımların hepsi bitmeden gerçek para tutmayacağız:

1. **Bağımsız denetim:** `MissionVault` için dış güvenlik denetimi; bulunan her sorun düzeltilip yeniden test edilir.
2. **Daha güvenli anahtarlar:** Şirket Sahibi için çok imzalı ya da donanım destekli saklama ve denenmiş bir anahtar kurtarma süreci.
3. **USDC dondurma ve geri alma planı:** ihraççı parayı dondurur ya da geri alırsa izlenecek net adımlar.
4. **Cüzdanla imza:** Sahip ve Yönetici, görevleri web uygulamasından kendi cüzdanıyla yürütür; sunucuda yine özel anahtar tutulmaz.
5. **Testnet pilotu:** gerçek ekipler uçtan uca görev çalıştırır; başarısız ödemeler ve sözleşme verisinin süresi izlenir, uyarı verilir.
6. **Sınırlı mainnet açılışı:** resmî mainnet USDC, düşük kasa limitleri ve az sayıda ekip; limitler yalnız sorunsuz kullanımdan sonra artar.

DeFi'ye para yatırma bundan sonra, kendi denetimiyle gelir. O zamana kadar `/treasury` kontrolleri salt okunur kalır.

### Önem Sırasına Göre Özellikler (Çekirdekten Ek Modüllere)

```mermaid
flowchart LR
  O["1. Şirket Sahibi<br/>(ajan, tedarikçi) çiftini onaylar<br/>1.00 USDC yatırır · Kapatır ve iade alır"] --> V["MissionVault v2 Kasası<br/>(Stellar Soroban Testnet)<br/>Resmi Testnet USDC SAC tutar"]
  M["2. Görev Yöneticisi<br/>Çekim ve Liste Yetkisi YOK<br/>Sınırlı Görev Tahsisi Atar"] --> V
  V -->|"0.40 limit · 0.20 işlem başı"| W1["3A. Araştırma Ajanı<br/>Yalnız Onaylı Tedarikçiye Öder<br/>0.12 + 0.08 = 0.20 USDC"]
  V -->|"0.30 limit · 0.25 işlem başı"| W2["3B. Görsel Ajan<br/>Yalnız Onaylı Tedarikçiye Öder<br/>0.10 USDC"]
  W1 -->|"close() iadesi"| R["Şirkete Dönen Bakiye<br/>+0.70 USDC (açık fark 0.00)"]
  W2 -->|"close() iadesi"| R
```

1. **Çekirdek — 3 Rollü Ortak Soroban Kasası (`contracts/mission-vault`):** Şirket nakdini tek `MissionVault` v2 sözleşmesinde kilitler; Sahip onaylı `(ajan, tedarikçi)` listesi, çekim yetkisiz Yönetici dağıtımı, tekil ajan `require_auth()` ödemeleri, `BytesN<32>` fatura tekrar kilidi ve tek adımda kapanış iadesi (`close()`) uygular.
2. **Canlı Kontrol Merkezi ve Yazdırılabilir CFO Makbuzu (`/panel`):** Cüzdan bağlamadan Stellar Testnet Soroban RPC durumunu canlı sorgular, WASM SHA-256 ve muhasebe dengesini (`yatırılan == harcanan + serbest + aktif + iade`) doğrular, yazdırılabilir `#cfo-receipt` denetim makbuzu üretir.
3. **Canlı Fatura İnceleme ve Ödeme Mutabakatı (`/reconcile`):** PDF, görsel (OCR) ve CSV faturalarını tamamen tarayıcı içinde ayrıştırır; **Canlı Testnet doğrulaması** açıldığında Stellar Testnet ödeme kayıtlarıyla tutar, alıcı ve mükerrer işlem kontrolü yapar.
4. **30 Günlük Likidite Koruması, Sıfır Kurulumlu AI ve Canlı DeFi Denetçisi (`/treasury`):**
   - **7 ondalıklı `bigint` nakit akışı:** Girişsiz stres senaryosu ile beklenen tahsilatları yan yana koyup güvenle değerlendirilebilir tavanı (`1.995,00 USDC`) hesaplar.
   - **3 katmanlı sıfır kurulumlu AI:** Ekstra kurulum olmadan anında çalışan yerleşik yanıt motoru, isteğe bağlı sunucu `GEMINI_API_KEY` (`/api/treasury/ai-brief`) ve isteğe bağlı yerel AI sunucuları (`Ollama`, `LM Studio`, `Jan`, `llama.cpp` — canlı bağlantı testi ve *"Yerel AI'ımı nasıl kullanırım?"* rehberi).
   - **Hata durumunda otomatik durduran DeFi koruma katmanı:** Blend v2 ve DeFindex Testnet havuzlarını canlı RPC ile okuyup `ASSET_MISMATCH` (Testnet mock USDC koruması), kullanım oranı devre kesicisi ve `60` saniyelik tazelik denetimiyle korur.
5. **Yeni Başlayan Dostu `Basit / İleri` Mod, `/learn` Rehberi ve Tam `EN / TR` Desteği:** İlk açılışta sade **Basit** görünüm ve **30 Saniyelik Güvenli Nakit Kontrolü** gelir; `/learn` sayfası konuyu sıfırdan anlatır (`trading` borsası olmadığı vurgusuyla), üst çubuktan tek tıkla **İleri** görünüme ve **EN / TR** dillerine geçilir.
6. **Yalıtılmış Yerel Kural Simülatörleri (`sdk/`, `/sandbox`, `/rescue`, `/checkout`):** A/B kural karşılaştırması, 9 aşamalı yedek tedarikçi tatbikatı (`0.32 / 0.68`) ve yerel HTTP 402 akışı canlı Testnet kanıtından tamamen yalıtılmıştır.

---

### 8 Ekranlık Birleşik Kontrol Merkezi Tablosu

| Rota | Çalışma Alanı | Güven Rozeti | Gerçek Çalışma Sınırı |
| :--- | :--- | :--- | :--- |
| [`/`](https://float402-mission-control-stellar.vercel.app/?lang=tr) | **Genel Bakış** *(Basit / İleri)* | `Testnet Kanıtı + Merkez` | **Basit (varsayılan):** sade özet, canlı kanıt düğmesi ve yerel `bigint` Güvenli Nakit Kontrolü. **İleri:** doğrulanmış v2 kanıtları + 6 çalışma alanı |
| [`/learn`](https://float402-mission-control-stellar.vercel.app/learn?lang=tr) | **Öğrenme Rehberi** | `Başlangıç Rehberi` | Sade Türkçe/İngilizce anlatım, 4 adımlı güvenlik şeması, filtrelenebilir 8 kavramlık sözlük ve İleri ekran rehberi |
| [`/panel`](https://float402-mission-control-stellar.vercel.app/panel?lang=tr) | **Kontrol Merkezi** | `Canlı Testnet Salt Okunur` | Canlı Soroban RPC sorgulaması + yazdırılabilir CFO Görev Makbuzu (`1.00 = 0.30 + 0.70 USDC`) |
| [`/reconcile`](https://float402-mission-control-stellar.vercel.app/reconcile?lang=tr) | **Fatura İnceleme** | `Canlı RPC + Yerel AI` | Tarayıcı içi PDF/OCR/CSV okuma + isteğe bağlı canlı Testnet RPC hash doğrulaması |
| [`/treasury`](https://float402-mission-control-stellar.vercel.app/treasury?lang=tr) | **Hazine Planı** | `Yerel Plan + Canlı Havuz RPC` | 30 günlük tam sayı nakit tahmini + 3 katmanlı sıfır kurulumlu AI + canlı Blend v2 / DeFindex havuz denetimi |
| [`/sandbox`](https://float402-mission-control-stellar.vercel.app/sandbox?lang=tr) | **Kural Deneme Alanı** | `Yerel Simülasyon` | Tarayıcı içi kural motoru, A/B karşılaştırma ve imzasız Testnet kural dosyası çıktısı |
| [`/checkout`](https://float402-mission-control-stellar.vercel.app/checkout?lang=tr) | **Ajan Ödeme Akışı** | `Yerel Simülasyon (402)` | HTTP 402 simülasyonu; canlı sitede tarayıcı içinde, bilgisayarınızda yerel sunucuyla (`127.0.0.1:4021`) çalışır ve CFO makbuzundan hariç tutulur |
| [`/rescue`](https://float402-mission-control-stellar.vercel.app/rescue?lang=tr) | **Görev Kurtarma** | `Yerel Simülasyon` | Geçmiş `0.30 / 0.70` Testnet kanıtından bağımsız 9 aşamalı (`0.32 / 0.68`) tedarikçi geçiş tatbikatı |

---

### Doğrulanmış Stellar Testnet Kanıtı (`1.00 = 0.30 + 0.70 USDC`)

- **Canlı Adres:** https://float402-mission-control-stellar.vercel.app · [90 Saniyelik Hakem Rehberi](JUDGE.md)
- **Sözleşme (`MissionVault` v2):** [`CCDEJYHJV5E7DXK2HJANNU4W4GFBAFMY4IBG5XAZS7WIY3JFLUH3TOBQ`](https://stellar.expert/explorer/testnet/contract/CCDEJYHJV5E7DXK2HJANNU4W4GFBAFMY4IBG5XAZS7WIY3JFLUH3TOBQ) (`WASM SHA-256`: `d4470ebb...`, `19.235 B`)
- **Onaylı İşlemler:** `6494323–6494335` defterleri arasında **11 onaylı Testnet işlemi** ve **5 USDC SAC transfer olayı** (`1.00 USDC` şirket fonlaması, `0.30 USDC` onaylı tedarikçi ödemesi, `0.70 USDC` Sahip kapanış iadesi, `0.00 USDC` açık fark).
- **Dürüst Red Kayıtları (5 adet):** Yayınlanmış başarısız işlem gibi gösterilmez; **3 Soroban sözleşme simülasyon reddi** (`#15` limit aşımı, `#13` yanlış tedarikçi, `#21` yetkisiz çift) ve **2 tarihli yerel CLI imzalayıcı reddi** (`close()` ve `approve_pair()` için yerel anahtar eksikliği; sözleşme düzeyindeki yetki kilidi `contracts/mission-vault/src/test.rs` içindeki `mock_all_auths` kullanmayan testlerle doğrudan doğrulanmıştır).

### Tek Komutla Bağımsız Doğrulama

```bash
# 1. Tüm 11 Testnet işlemini, 5 transfer olayını ve WASM özetini fail-closed doğrula
npm ci && npm run verify:testnet && npm run test:verifier

# 2. Web birim testlerini (201 test), güvenlik taramalarını ve üretimi çalıştır
npm --prefix web ci
npm --prefix web test && npm --prefix web run check:no-mock && npm --prefix web run lint && npm --prefix web run build
```

---

## Documentation / Belgeler

[`JUDGE.md`](JUDGE.md) · [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) · [`docs/SECURITY-MODEL.md`](docs/SECURITY-MODEL.md) · [`docs/TREASURY.md`](docs/TREASURY.md) · [`docs/DEMO-SCENARIO.md`](docs/DEMO-SCENARIO.md) · [`docs/TESTNET-EVIDENCE.md`](docs/TESTNET-EVIDENCE.md) · [`docs/AUDIT-REPORT.md`](docs/AUDIT-REPORT.md) · [`docs/LIMITATIONS.md`](docs/LIMITATIONS.md) · [`docs/SUBMISSION-DRAFT.md`](docs/SUBMISSION-DRAFT.md)

## License

MIT License (`Copyright (c) 2026 Angel Dev Studio and Float402 Mission Control contributors`) — see [`LICENSE`](LICENSE). Third-party package licenses are preserved via [`package-lock.json`](package-lock.json) and [`contracts/mission-vault/Cargo.lock`](contracts/mission-vault/Cargo.lock).
