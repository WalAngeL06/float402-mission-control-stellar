"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { formatAssetAmount, shortAddress, stroopsToDecimal } from "@/lib/stellar/format";
import type { ConfirmedTxRecord, ExpectedAccounting } from "@/lib/stellar/evidence";
import { BRAND, BrandMark, Roll } from "@/components/brand";
import s from "@/app/landing.module.css";

type LandingHomeProps = {
  contractId: string;
  wasmHash: string;
  wasmByteLength: number;
  explorerBase: string;
  assetSymbol: string;
  assetContractId: string;
  expectedAccounting: ExpectedAccounting;
  confirmedTxs: ConfirmedTxRecord[];
  contractSimRejectionCount: number;
  localCliSignerFailureCount: number;
  researchAgentLabel: string;
  researchVendorName: string;
};

const iconProps = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true as const,
};

function LockCardIcon() {
  return (
    <svg {...iconProps}>
      <rect x="2.5" y="5" width="19" height="14" rx="2.5" />
      <path d="M2.5 9.5h19M6.5 14.5h5" />
    </svg>
  );
}

function ShieldSplitIcon() {
  return (
    <svg {...iconProps}>
      <path d="M12 3l7 3v6c0 4.5-3 7.7-7 9-4-1.3-7-4.5-7-9V6l7-3z" />
      <path d="M9.5 12l2 2 3.5-3.5" />
    </svg>
  );
}

function ReclaimIcon() {
  return (
    <svg {...iconProps}>
      <path d="M4 12a8 8 0 1 0 2.35-5.65" />
      <path d="M4 4.5v4h4" />
      <path d="M12 8v4l2.8 1.8" />
    </svg>
  );
}

function InfoIcon() {
  return (
    <svg {...iconProps}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5.5M12 7.6v.1" />
    </svg>
  );
}

function CompanyIcon() {
  return (
    <svg {...iconProps}>
      <path d="M4 20V6l6-2v16M10 9h8a2 2 0 0 1 2 2v9M4 20h16M14 13h2M14 16h2M6.5 9h1M6.5 13h1" />
    </svg>
  );
}

function VaultIcon() {
  return (
    <svg {...iconProps}>
      <path d="M3 10h18L12 3 3 10zM3 21h18M5 12v7m5-7v7m4-7v7m5-7v7" />
    </svg>
  );
}

function ReceiptIcon() {
  return (
    <svg {...iconProps}>
      <path d="M6 3h12v18l-2-1.4-2 1.4-2-1.4-2 1.4-2-1.4L6 21z" />
      <path d="M9 8h6M9 11.5h6M9 15h3.5" />
    </svg>
  );
}

const cssVars = (vars: Record<string, string>) => vars as CSSProperties;

const GLOSSARY = [
  {
    term: "MissionVault v2",
    def: "Single Soroban contract holding funded corporate USDC and enforcing pair allowlists, caps, and expiry rules on-chain.",
  },
  {
    term: "Owner Pair Allowlist",
    def: "Explicit (worker, vendor) pairs approved on-chain by the Owner via approve_pair() before any Manager grant can activate.",
  },
  {
    term: "Zero-Withdraw Manager",
    def: "Delegates bounded task budgets to approved pairs while blocked from transferring funds to itself or calling close().",
  },
  {
    term: "7-Decimal SAC Stroops",
    def: "Official Stellar Asset Contract USDC uses integer base units where 1.00 USDC equals 10_000_000 stroops (zero floats).",
  },
  {
    term: "Simulation Rejection",
    def: "Forbidden pay or sybil calls abort in Soroban RPC pre-flight simulation with Contract #13, #15, or #21 and no tx hash.",
  },
  {
    term: "Policy Sandbox",
    def: "Browser-local simulator running the shared integer policy engine so teams stress-test budgets before touching Testnet.",
  },
] as const;

function utcClockLabel(raw: string): string {
  const trimmed = raw.trim();
  if (/^\d+$/.test(trimmed)) {
    const ms = Number(trimmed) * 1000;
    if (Number.isFinite(ms)) {
      return new Date(ms).toISOString().slice(11, 19);
    }
  }
  const idx = trimmed.indexOf("T");
  if (idx !== -1 && trimmed.length >= idx + 9) {
    return trimmed.slice(idx + 1, idx + 9);
  }
  return "UTC";
}

export default function LandingHome({
  contractId,
  wasmHash,
  wasmByteLength,
  explorerBase,
  assetSymbol,
  assetContractId,
  expectedAccounting,
  confirmedTxs,
  contractSimRejectionCount,
  localCliSignerFailureCount,
  researchAgentLabel,
  researchVendorName,
}: LandingHomeProps) {
  const flowRef = useRef<HTMLElement>(null);
  const [flowPlaying, setFlowPlaying] = useState(false);

  useEffect(() => {
    const el = flowRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setFlowPlaying(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setFlowPlaying(true);
          io.disconnect();
        }
      },
      { threshold: 0.25 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const fundedTotal = stroopsToDecimal(BigInt(expectedAccounting.fundedStroops));
  const spentTotal = stroopsToDecimal(BigInt(expectedAccounting.totalSpentStroops));
  const refundedTotal = stroopsToDecimal(BigInt(expectedAccounting.refundedStroops));
  const researchCap = stroopsToDecimal(BigInt(expectedAccounting.researchCapStroops));
  const visionCap = stroopsToDecimal(BigInt(expectedAccounting.visionCapStroops));
  const researchSpent = stroopsToDecimal(BigInt(expectedAccounting.researchSpentStroops));
  const visionSpent = stroopsToDecimal(BigInt(expectedAccounting.visionSpentStroops));

  const payTxs = confirmedTxs.filter((tx) => tx.action === "pay");
  const fundTx = confirmedTxs.find((tx) => tx.action === "fund");
  const closeTx = confirmedTxs.find((tx) => tx.action === "close");
  const deployTx = confirmedTxs.find((tx) => tx.action === "deploy");

  const proofItems = [
    {
      label: "MissionVault v2 Contract",
      value: shortAddress(contractId),
      full: contractId,
      href: `${explorerBase}/contract/${contractId}`,
    },
    {
      label: `Official Testnet ${assetSymbol} SAC`,
      value: shortAddress(assetContractId),
      full: assetContractId,
      href: `${explorerBase}/contract/${assetContractId}`,
    },
    ...(fundTx
      ? [
          {
            label: `Stage 1 Owner Fund (${fundedTotal} ${assetSymbol})`,
            value: `${fundTx.txHash.slice(0, 8)}...`,
            full: fundTx.txHash,
            href: `${explorerBase}/tx/${fundTx.txHash}`,
          },
        ]
      : []),
    ...payTxs.map((tx, idx) => ({
      label: `Stage ${tx.stage} Payment #${idx + 1} (${tx.amountStroops ? stroopsToDecimal(BigInt(tx.amountStroops)) : "0"} ${assetSymbol})`,
      value: `${tx.txHash.slice(0, 8)}...`,
      full: tx.txHash,
      href: `${explorerBase}/tx/${tx.txHash}`,
    })),
    ...(closeTx
      ? [
          {
            label: `Stage 5 Close & Reclaim (${refundedTotal} ${assetSymbol})`,
            value: `${closeTx.txHash.slice(0, 8)}...`,
            full: closeTx.txHash,
            href: `${explorerBase}/tx/${closeTx.txHash}`,
          },
        ]
      : []),
    ...(deployTx
      ? [
          {
            label: `Deploy v2 WASM (${wasmByteLength.toLocaleString("en-US")} B)`,
            value: `${deployTx.txHash.slice(0, 8)}...`,
            full: deployTx.txHash,
            href: `${explorerBase}/tx/${deployTx.txHash}`,
          },
        ]
      : []),
  ];

  const devSnippet = [
    `# 1. Verify all 11 Stellar Testnet txs, WASM hash & invariants fail-closed`,
    `npm ci && npm run verify:testnet && npm run test:verifier`,
    ``,
    `# 2. Plan & preflight unsigned Soroban calls with 0 server private keys`,
    `node sdk/cli.mjs --manifest sdk/examples/mission-v2-inspect.json --json`,
    ``,
    `# Active contract: ${contractId}`,
    `# WASM SHA-256:    ${wasmHash}`,
  ].join("\n");

  return (
    <div className={s.page} id="top">
      <header className={s.nav}>
        <Link className={s.brand} href="/" aria-label={`${BRAND.name} Home`}>
          <BrandMark className={s.brandSvg} />
          <span>{BRAND.name}</span>
        </Link>

        <nav className={s.navLinks} aria-label="Primary navigation">
          <a className={s.navLink} href="#intro">
            How it works
          </a>
          <a className={s.navLink} href="#proof">
            Testnet proof
          </a>
          <a className={s.navLink} href="#controls">
            Guardrails
          </a>
          <a className={s.navLink} href="#dev">
            Developers
          </a>
          <a
            className={s.navLink}
            href={BRAND.repoUrl}
            target="_blank"
            rel="noreferrer"
          >
            GitHub ↗
          </a>
          <Link className={s.navLink} href="/checkout">
            Checkout Demo
          </Link>
          <Link className={s.navLink} href="/rescue">
            Mission Rescue
          </Link>
          <Link className={`${s.btn} ${s.btnLine} ${s.btnSm}`} href="/sandbox">
            Policy Sandbox
          </Link>
          <Link className={`${s.btn} ${s.btnInk} ${s.btnSm}`} href="/panel">
            Mission Control
          </Link>
        </nav>
      </header>

      <main>
        <div className={s.heroShell}>
          <section className={s.heroMain} aria-label="Product overview">
            <div>
              <p className={s.kicker}>Stellar Soroban · MissionVault v2 (Testnet)</p>
              <h1 className={s.display}>
                Scoped budgets for AI teams, enforced on Stellar.
              </h1>
              <p className={s.lede}>
                Corporate funds stay locked in one Soroban vault. Owner approves exact{" "}
                <span className={s.mono}>(worker, vendor)</span> pairs, Manager allocates bounded
                task budgets with zero withdraw rights, and unspent USDC sweeps safely back to the
                company.
              </p>
              <div className={s.cta}>
                <Link className={`${s.btn} ${s.btnInk}`} href="/panel">
                  Open Mission Control
                </Link>
                <Link className={`${s.btn} ${s.btnLine}`} href="/checkout">
                  Agent Checkout Demo
                </Link>
                <Link className={`${s.btn} ${s.btnLine}`} href="/sandbox">
                  Try Policy Sandbox
                </Link>
                <Link className={`${s.btn} ${s.btnLine}`} href="/rescue">
                  Mission Rescue Demo
                </Link>
                <a className={`${s.btn} ${s.btnLine}`} href="#dev">
                  Verify CLI Proof
                </a>
              </div>
              <a className={s.introLink} href="#intro">
                How it works in 30 seconds <span aria-hidden="true">↓</span>
              </a>
            </div>

            <div className={s.stage} aria-label="Recorded MissionVault v2 card and receipt">
              <div className={s.cardObj}>
                <div className={s.cardTop}>
                  <span className={s.cardTopBrand}>
                    <BrandMark className={s.brandSvg} />
                    <span>{BRAND.name}</span>
                  </span>
                  <span className={s.cardBadge}>Testnet v2</span>
                </div>
                <span className={s.chipm} aria-hidden="true" />
                <div>
                  <div className={s.cardName}>{researchAgentLabel}</div>
                  <div className={s.cardLim}>
                    {researchCap} {assetSymbol} <span>grant cap</span>
                    <br />
                    0.20 {assetSymbol} <span>max / tx</span>
                    <br />
                    <span className={s.cardVendor}>Vendor: {researchVendorName}</span>
                  </div>
                </div>
              </div>

              <div className={s.rcptWrap}>
                <span className={s.stamp} aria-hidden="true">
                  <span>
                    <b>v2</b>7 dec
                  </span>
                </span>
                <div className={s.rcpt}>
                  <div className={s.slot} />
                  <div className={s.paper}>
                    <div className={s.rcRoute}>
                      <span>
                        <b>MissionVault v2</b> → Approved Vendors
                      </span>
                    </div>
                    <div className={s.rcLabel}>Verified Testnet Spend</div>
                    <div className={s.rcTotal}>
                      <Roll text={spentTotal} />
                      <span className={s.rcUnit}>{assetSymbol}</span>
                    </div>
                    <div className={s.rcMeta}>
                      <span>{payTxs.length} paid txs</span>
                      <span>{refundedTotal} {assetSymbol} refunded</span>
                    </div>
                    <hr className={s.rcRule} />
                    <ul className={s.rcLines}>
                      {fundTx ? (
                        <li className={s.rcLine}>
                          <span>{utcClockLabel(fundTx.createdAt)}</span>
                          <span className={s.rcLineDesc}>Owner fund vault</span>
                          <span className={s.rcAmt}>
                            +{fundedTotal} {assetSymbol}
                          </span>
                        </li>
                      ) : null}
                      {payTxs.map((tx) => (
                        <li
                          key={tx.txHash}
                          className={`${s.rcLine} ${s.rcLineHighlight}`}
                        >
                          <span>{utcClockLabel(tx.createdAt)}</span>
                          <span className={s.rcLineDesc}>
                            {tx.grantId === "research" ? "Research pay" : "Vision pay"} (
                            <a
                              className={s.rcFootLink}
                              href={`${explorerBase}/tx/${tx.txHash}`}
                              target="_blank"
                              rel="noreferrer"
                            >
                              {tx.txHash.slice(0, 6)}
                            </a>
                            )
                          </span>
                          <span className={s.rcAmt}>
                            -
                            {tx.amountStroops
                              ? stroopsToDecimal(BigInt(tx.amountStroops))
                              : "0.00"}
                          </span>
                        </li>
                      ))}
                      {closeTx ? (
                        <li className={s.rcLine}>
                          <span>{utcClockLabel(closeTx.createdAt)}</span>
                          <span className={s.rcLineDesc}>Owner close sweep</span>
                          <span className={s.rcAmt}>
                            +{refundedTotal} {assetSymbol}
                          </span>
                        </li>
                      ) : null}
                    </ul>
                    <div className={s.rcFoot}>
                      <span>Ledgers 6494323–6494335</span>
                      <Link className={s.rcFootLink} href="/panel">
                        Live RPC verify →
                      </Link>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>

          <div className={s.slogan}>
            <p>
              Explore the <Link href="/panel#tree">3-tier budget tree</Link>, inspect{" "}
              <Link href="/panel#denials">blocked simulations &amp; auth checks</Link>, stress-test rules in{" "}
              <Link href="/sandbox">Policy Sandbox</Link>, or audit every{" "}
              <Link href="/panel#ledger">on-chain payment</Link>.
            </p>
            <div className={s.fact}>
              <b>
                {confirmedTxs.length} / {confirmedTxs.length}
              </b>
              verified Stellar Testnet txs · {contractSimRejectionCount} contract simulation rejections + {localCliSignerFailureCount} local CLI signer failures
            </div>
          </div>
        </div>

          {/* SECTION 01: PLAIN EXPLANATION */}
          <section id="intro" className={s.sec} aria-labelledby="intro-title">
            <div className={s.secHead}>
              <p className={s.kicker}>Plain English · 30 seconds</p>
              <h2 id="intro-title" className={s.secTitle}>
                How scoped treasury delegation works.
              </h2>
              <p className={s.secLede}>
                Instead of splitting cash across loose wallets or sharing Owner keys with AI
                workers, MissionVault enforces every boundary directly inside Soroban contract
                storage.
              </p>
            </div>

            <ol className={s.steps}>
              <li className={s.step}>
                <div className={s.stepTop}>
                  <span className={s.stepIc}>
                    <LockCardIcon />
                  </span>
                  <span className={s.stepNo}>01</span>
                </div>
                <p className={s.stepTag}>Owner Custody</p>
                <h3 className={s.stepHead}>Fund Vault &amp; Approve Pairs</h3>
                <p className={s.stepBody}>
                  Corporate Owner deposits {fundedTotal} {assetSymbol} into MissionVault v2 and
                  curates an on-chain <span className={s.mono}>(worker, vendor)</span> allowlist.
                  Nobody else can withdraw or close.
                </p>
              </li>

              <li className={s.step}>
                <div className={s.stepTop}>
                  <span className={s.stepIc}>
                    <ShieldSplitIcon />
                  </span>
                  <span className={s.stepNo}>02</span>
                </div>
                <p className={s.stepTag}>Manager Allocation</p>
                <h3 className={s.stepHead}>Delegate Task Budgets</h3>
                <p className={s.stepBody}>
                  Mission Manager allocates {researchCap} {assetSymbol} to Research and {visionCap}{" "}
                  {assetSymbol} to Vision, holding 0.30 {assetSymbol} reserve — with zero transfer
                  power.
                </p>
              </li>

              <li className={s.step}>
                <div className={s.stepTop}>
                  <span className={s.stepIc}>
                    <ReclaimIcon />
                  </span>
                  <span className={s.stepNo}>03</span>
                </div>
                <p className={s.stepTag}>Worker Execution &amp; Close</p>
                <h3 className={s.stepHead}>Pay Bounded Calls, Sweep Rest</h3>
                <p className={s.stepBody}>
                  Workers pay bound vendors ({researchSpent} + {visionSpent} {assetSymbol}). Over-cap
                  (#15) and wrong-vendor (#13) calls fail simulation; <span className={s.mono}>close()</span>{" "}
                  returns {refundedTotal} {assetSymbol}.
                </p>
              </li>
            </ol>

            <div className={s.forBlock}>
              <h3 className={s.forTitle}>Built for every side of autonomous ops</h3>
              <ul className={s.forList}>
                <li>
                  <b>AI Engineering Teams</b> isolate Research and Vision runtimes with their own
                  Stellar Testnet keys — zero treasury seed exposure.
                </li>
                <li>
                  <b>Treasury Owners</b> retain reversible pair pause (<span className={s.mono}>revoke_pair</span>),
                  grant cancellation, and one-click <span className={s.mono}>close()</span> sweeps.
                </li>
                <li>
                  <b>API Vendors &amp; Auditors</b> receive direct SAC transfers tied to unique
                  32-byte invoice hashes, publicly auditable on Stellar Expert.
                </li>
              </ul>
            </div>

            <details className={s.gloss}>
              <summary>
                <span className={s.glossTitle}>Protocol &amp; Treasury Glossary</span>
                <span className={s.glossHint}>{GLOSSARY.length} key concepts</span>
                <i className={s.chev} aria-hidden="true" />
              </summary>
              <dl className={s.terms}>
                {GLOSSARY.map((item) => (
                  <div key={item.term}>
                    <dt>{item.term}</dt>
                    <dd>{item.def}</dd>
                  </div>
                ))}
              </dl>
            </details>

            <p className={s.plainNote}>
              <InfoIcon />
              <span>
                Testnet-only verification &amp; planning release (explicit Mainnet NO-GO). Static
                figures above reflect the verified Stellar Testnet MissionVault v2 run; use{" "}
                <Link className={s.rcFootLink} href="/panel">
                  Mission Control
                </Link>{" "}
                to check live RPC status or{" "}
                <Link className={s.rcFootLink} href="/sandbox">
                  Policy Sandbox
                </Link>{" "}
                /{" "}
                <Link className={s.rcFootLink} href="/sandbox#policy-compare">
                  Policy Compare
                </Link>{" "}
                or run the local{" "}
                <Link className={s.rcFootLink} href="/checkout">
                  Agent Checkout Demo
                </Link>
                .
              </span>
            </p>
          </section>

          {/* SECTION 02: MEASURED ON TESTNET */}
          <section id="proof" className={`${s.sec} ${s.secProof}`} aria-labelledby="proof-title">
            <div className={s.proofTop}>
              <div className={s.secHead}>
                <p className={s.kicker}>On-chain evidence</p>
                <h2 id="proof-title" className={s.secTitle}>
                  Every stroop measured on Stellar Testnet.
                </h2>
                <p className={s.secLede}>
                  Recorded across ledgers 6494323–6494335 and independently reproducible via live
                  Soroban RPC XDR verification.
                </p>
              </div>
              <dl className={s.stats}>
                <div>
                  <dt>
                    {fundedTotal} {assetSymbol}
                  </dt>
                  <dd>Funded &amp; reconciled with zero untracked surplus</dd>
                </div>
                <div>
                  <dt>
                    {spentTotal} / {refundedTotal}
                  </dt>
                  <dd>Verified vendor spend vs. swept back to Owner</dd>
                </div>
                <div>
                  <dt>{confirmedTxs.length}</dt>
                  <dd>
                    Confirmed Testnet transactions + {contractSimRejectionCount} contract simulation rejections &amp; {localCliSignerFailureCount} local CLI signer failures
                  </dd>
                </div>
              </dl>
            </div>

            <ul className={s.tech} aria-label="Core architecture stack">
              <li>Stellar Soroban</li>
              <li>Official Testnet USDC SAC</li>
              <li>Owner (worker, vendor) Allowlist</li>
              <li>7-Decimal BigInt Arithmetic</li>
              <li>Fail-Closed XDR Verifier</li>
              <li>Browser-Safe Policy Engine</li>
            </ul>

            <div className={s.proofList}>
              <h3>Verified Contract, Asset &amp; Explorer Proofs</h3>
              <ul>
                {proofItems.map((item) => (
                  <li key={item.label}>
                    <span>{item.label}</span>
                    <a
                      className={s.mono}
                      href={item.href}
                      target="_blank"
                      rel="noreferrer"
                      title={item.full}
                    >
                      {item.value} ↗
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          </section>

          {/* SECTION 03: GUARDRAILS & MONEY FLOW */}
          <section id="engines" className={s.sec} aria-labelledby="eng-title">
            <div className={s.secHead}>
              <p className={s.kicker}>Architecture</p>
              <h2 id="eng-title" className={s.secTitle}>
                Three guardrails. One treasury.
              </h2>
              <p className={s.secLede}>
                Separate custody, delegation, and execution keys at the contract boundary so no
                compromised worker can drain company funds.
              </p>
            </div>

            <ol className={s.engines}>
              <li className={s.eng}>
                <span className={s.engTop}>
                  <span className={s.engIdx}>01</span>
                  <VaultIcon />
                </span>
                <h3>Lock &amp; Allowlist</h3>
                <p className={s.engHighlight}>Owner holds sole custody &amp; pair control</p>
                <p>
                  Only the Owner calls <span className={s.mono}>approve_pair</span>,{" "}
                  <span className={s.mono}>revoke_pair</span>, <span className={s.mono}>fund</span>,{" "}
                  <span className={s.mono}>revoke</span>, and <span className={s.mono}>close</span>.
                </p>
                <Link className={s.tlink} href="/panel#tree">
                  Inspect 3-tier tree →
                </Link>
              </li>

              <li className={s.eng}>
                <span className={s.engTop}>
                  <span className={s.engIdx}>02</span>
                  <ShieldSplitIcon />
                </span>
                <h3>Enforce &amp; Isolate</h3>
                <p className={s.engHighlight}>Contract checks caps, vendors &amp; replay</p>
                <p>
                  Direct RPC calls bypassing the UI still hit Soroban checks for grant remaining
                  (#15), bound vendor (#13), invoice reuse (#16), and expiry (#11).
                </p>
                <Link className={s.tlink} href="/panel#denials">
                  View blocked simulations →
                </Link>
              </li>

              <li className={s.eng}>
                <span className={s.engTop}>
                  <span className={s.engIdx}>03</span>
                  <ReceiptIcon />
                </span>
                <h3>Plan &amp; Simulate</h3>
                <p className={s.engHighlight}>Local integer preflight &amp; manifest SDK</p>
                <p>
                  Design policies interactively in Policy Sandbox, stress-test failure rules, and
                  export deterministic manifests for unsigned Soroban simulation.
                </p>
                <Link className={s.tlink} href="/sandbox">
                  Open Policy Sandbox →
                </Link>
              </li>
            </ol>

            <figure
              id="flow"
              ref={flowRef}
              className={`${s.flowCard} ${flowPlaying ? s.play : ""}`}
              aria-labelledby="flow-title"
            >
              <h3 id="flow-title" className={s.flowHead}>
                Recorded MissionVault v2 settlement &amp; enforcement flow
              </h3>
              <ol className={s.mflow}>
                <li
                  className={s.flStep}
                  style={cssVars({ "--lit-delay": "0ms", "--link-delay": "1000ms" })}
                >
                  <div className={s.flNode}>
                    <span className={s.flIc}>
                      <CompanyIcon />
                    </span>
                    <span className={s.flTx}>
                      <b>1. Company Owner</b>
                      <span>Funds &amp; curates pairs</span>
                      <span className={s.flVal}>{fundedTotal} {assetSymbol} deposited</span>
                    </span>
                  </div>
                  <span className={s.flLink} aria-hidden="true">
                    <i />
                  </span>
                </li>

                <li
                  className={s.flStep}
                  style={cssVars({ "--lit-delay": "2000ms", "--link-delay": "3000ms" })}
                >
                  <div className={s.flNode}>
                    <span className={s.flIc}>
                      <VaultIcon />
                    </span>
                    <span className={s.flTx}>
                      <b>2. MissionVault v2</b>
                      <span>Holds SAC escrow · 0.30 reserve</span>
                      <span className={s.flVal}>{shortAddress(contractId)}</span>
                    </span>
                  </div>
                  <div className={`${s.flBranch} ${s.flReclaim}`}>
                    <svg className={s.flRing} viewBox="0 0 32 32" aria-hidden="true">
                      <circle
                        cx="16"
                        cy="16"
                        r="11"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="3"
                        strokeDasharray="52 17"
                        strokeLinecap="round"
                      />
                      <path
                        d="M24.5 4.5l1.6 6.1-6.1-1.2"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="3"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                    <span className={s.flTx}>
                      <b>Close Reclaim Sweep</b>
                      <span>Unused reserve + grant remainder</span>
                      <span className={s.flVal}>
                        +{refundedTotal} {assetSymbol} returned to Owner
                      </span>
                    </span>
                  </div>
                  <span className={s.flLink} aria-hidden="true">
                    <i />
                  </span>
                </li>

                <li
                  className={s.flStep}
                  style={cssVars({ "--lit-delay": "4000ms", "--link-delay": "5000ms" })}
                >
                  <div className={s.flNode}>
                    <span className={s.flIc}>
                      <LockCardIcon />
                    </span>
                    <span className={s.flTx}>
                      <b>3. Manager &amp; Workers</b>
                      <span>Zero-withdraw scoped grants</span>
                      <span className={s.flVal}>
                        Research {researchCap} · Vision {visionCap}
                      </span>
                    </span>
                  </div>
                  <span className={s.flLink} aria-hidden="true">
                    <i />
                  </span>
                </li>

                <li
                  className={s.flStep}
                  style={cssVars({ "--lit-delay": "6000ms" })}
                >
                  <div className={s.flNode}>
                    <span className={s.flIc}>
                      <ReceiptIcon />
                    </span>
                    <span className={s.flTx}>
                      <b>4. Approved Vendors</b>
                      <span>Direct SAC invoice settlement</span>
                      <span className={s.flVal}>
                        Research {researchSpent} · Vision {visionSpent} {assetSymbol}
                      </span>
                    </span>
                  </div>
                  <div
                    className={`${s.flBranch} ${s.flDenyBranch}`}
                    style={cssVars({ "--lit-delay": "8000ms" })}
                  >
                    <span className={s.flBrakeIc} aria-hidden="true">
                      !
                    </span>
                    <span className={s.flTx}>
                      <b>Simulation Boundaries</b>
                      <span>Rejected without touching funds</span>
                      <span className={s.flVal}>
                        #15 over-cap · #13 wrong vendor · #21 sybil
                      </span>
                    </span>
                  </div>
                </li>
              </ol>

              <div className={s.flowBar}>
                <span className={s.mono}>
                  {formatAssetAmount(BigInt(expectedAccounting.fundedStroops), assetSymbol)} funded ={" "}
                  {spentTotal} spent + {refundedTotal} refunded (vault ends 0.00)
                </span>
                <span className={s.flowPulse}>
                  <i aria-hidden="true" />
                  Zero untracked surplus
                </span>
              </div>
              <p className={s.flowNote}>
                Historical figures verified from 11 Stellar Testnet transactions and Soroban RPC{" "}
                <span className={s.mono}>resultMetaXdr</span> transfer events.
              </p>
            </figure>
          </section>

          {/* SECTION 04: CONTROLS */}
          <section id="controls" className={`${s.sec} ${s.secSplit}`} aria-labelledby="ctl-title">
            <div>
              <div className={s.secHead}>
                <p className={s.kicker}>Contract security model</p>
                <h2 id="ctl-title" className={s.secTitle}>
                  Authorization lives in Soroban, not in prompts.
                </h2>
                <p className={s.secLede}>
                  Whether invoked via CLI, custom SDK, or raw RPC transaction, MissionVault
                  validates signers, pair allowlists, caps, and invoice uniqueness on-chain.
                </p>
              </div>
              <ul className={s.liveTx}>
                <li>
                  <span>Frozen WASM SHA-256</span>
                  <span className={s.mono} title={wasmHash}>
                    {wasmHash.slice(0, 14)}… ({wasmByteLength} B)
                  </span>
                </li>
                <li>
                  <span>Recorded Over-Cap Denial (#15)</span>
                  <Link href="/panel#denials">Rejected during simulation →</Link>
                </li>
                <li>
                  <span>Recorded Sybil Grant Denial (#21)</span>
                  <Link href="/panel#denials">PairNotApproved →</Link>
                </li>
              </ul>
              <p className={s.links}>
                <Link className={s.tlink} href="/panel">
                  Live RPC Verifier →
                </Link>
                <Link className={s.tlink} href="/sandbox">
                  Test Rules in Sandbox →
                </Link>
              </p>
            </div>

            <ol className={s.points}>
              <li>
                <span className={s.pointChip}>01</span>
                <h3>Owner Pair Allowlist</h3>
                <p>
                  Every grant requires an Owner-approved <span className={s.mono}>(agent, vendor)</span>{" "}
                  pair, closing sybil redirection vectors; <span className={s.mono}>revoke_pair</span>{" "}
                  pauses spending cleanly.
                </p>
              </li>
              <li>
                <span className={s.pointChip}>02</span>
                <h3>Zero-Withdraw Manager</h3>
                <p>
                  Mission Manager can partition budgets across approved grants up to{" "}
                  <span className={s.mono}>unlocked</span> reserve, yet holds zero withdraw or
                  <span className={s.mono}> close()</span> capability.
                </p>
              </li>
              <li>
                <span className={s.pointChip}>03</span>
                <h3>Per-Tx Cap &amp; Replay Lock</h3>
                <p>
                  Each call must pass worker <span className={s.mono}>require_auth()</span>, stay
                  within <span className={s.mono}>max_per_payment</span> and remaining balance, and
                  register a unique 32-byte invoice hash.
                </p>
              </li>
              <li>
                <span className={s.pointChip}>04</span>
                <h3>Fail-Closed Verification</h3>
                <p>
                  Our verifier decodes raw envelopes, SAC transfer events, WASM bytes, and
                  accounting invariants, separating live RPC proof from cached or simulated views.
                </p>
              </li>
            </ol>
          </section>

          {/* SECTION 05: WHY STELLAR SOROBAN */}
          <section id="stellar" className={s.sec} aria-labelledby="stellar-title">
            <div className={s.secHead}>
              <p className={s.kicker}>Stellar Testnet · Soroban + SAC</p>
              <h2 id="stellar-title" className={s.secTitle}>
                Why autonomous budgets fit Stellar Soroban.
              </h2>
            </div>

            <ul className={s.pillars}>
              <li>
                <h3>~5s Deterministic Finality</h3>
                <p>
                  Worker payments, pair pauses, and Owner close sweeps settle in seconds with clear
                  ledger ordering across ledgers 6494323–6494335.
                </p>
              </li>
              <li>
                <h3>Native 7-Decimal USDC SAC</h3>
                <p>
                  Stellar Asset Contracts unify asset custody and contract math in integer{" "}
                  <span className={s.mono}>10_000_000</span> stroop base units with zero rounding.
                </p>
              </li>
              <li>
                <h3>Pre-Submit Simulation Guard</h3>
                <p>
                  Soroban RPC preflight catches cap overruns (#15) and unauthorized vendors (#13)
                  before any ledger fee is spent on forbidden calls.
                </p>
              </li>
              <li>
                <h3>Explicit Signer Separation</h3>
                <p>
                  First-class <span className={s.mono}>require_auth()</span> binds every treasury
                  call directly to Owner, Manager, or Worker StrKey identities.
                </p>
              </li>
            </ul>

            <p className={s.links}>
              <Link className={s.tlink} href="/panel">
                Open live verification dashboard →
              </Link>
              <a
                className={s.tlink}
                href={`${explorerBase}/contract/${contractId}`}
                target="_blank"
                rel="noreferrer"
              >
                View MissionVault v2 on Stellar Expert ↗
              </a>
            </p>
          </section>

          {/* SECTION 06: DEVELOPERS & AUDITORS */}
          <section id="dev" className={`${s.sec} ${s.secDev} ${s.secSplit}`} aria-labelledby="dev-title">
            <div>
              <div className={s.secHead}>
                <p className={s.kicker}>Developers &amp; auditors</p>
                <h2 id="dev-title" className={s.secTitle}>
                  Reproduce every claim locally in one command.
                </h2>
                <p className={s.secLede}>
                  Run the fail-closed Soroban RPC &amp; XDR verifier, inspect the pure ESM policy
                  engine, or plan unsigned Testnet operations from the CLI with zero private keys.
                </p>
              </div>
              <p className={s.links}>
                <Link className={s.tlink} href="/rescue">
                  Mission Rescue (Local Vendor Failover Sim · 0.32/0.68) →
                </Link>
                <Link className={s.tlink} href="/checkout">
                  Agent Checkout Demo (402 + SVG) →
                </Link>
                <Link className={s.tlink} href="/panel#cfo-receipt">
                  Inspect CFO Mission Receipt →
                </Link>
                <Link className={s.tlink} href="/sandbox#policy-compare">
                  Compare Policies A vs B →
                </Link>
                <Link className={s.tlink} href="/sandbox">
                  Launch Policy Sandbox →
                </Link>
                <Link className={s.tlink} href="/panel">
                  Inspect Live RPC Verification →
                </Link>
                <a className={s.tlink} href={BRAND.repoUrl} target="_blank" rel="noreferrer">
                  Browse GitHub repository ↗
                </a>
              </p>
            </div>

            <figure className={s.devCode}>
              <figcaption>
                Independent RPC verification &amp; unsigned SDK planner (zero signing keys)
              </figcaption>
              <pre tabIndex={0}>
                <code>{devSnippet}</code>
              </pre>
            </figure>
          </section>

          {/* SECTION 07: FINAL CALL TO ACTION */}
          <section id="start" className={`${s.sec} ${s.secEnd}`} aria-labelledby="end-title">
            <div className={s.end}>
              <div>
                <h2 id="end-title">Inspect live proof or test your own policy.</h2>
                <p>
                  Verify the 11 recorded Stellar Testnet transactions against live RPC state, or
                  stress-test grants and rejection boundaries locally in Policy Sandbox.
                </p>
              </div>
              <div className={s.cta}>
                <Link className={`${s.btn} ${s.btnLime}`} href="/panel">
                  Open Mission Control
                </Link>
                <Link className={`${s.btn} ${s.btnOnInk}`} href="/checkout">
                  Agent Checkout Demo
                </Link>
                <Link className={`${s.btn} ${s.btnOnInk}`} href="/sandbox#policy-compare">
                  Policy Compare
                </Link>
              </div>
            </div>
          </section>
      </main>

      <footer className={s.foot}>
        <p>
          <strong>Strictly Read-Only &amp; Testnet-Only Release:</strong> Zero private keys, zero
          server signers, and explicit Mainnet NO-GO. Built on Stellar Soroban MissionVault v2 with{" "}
          <span className={s.mono}>require_auth()</span>, Owner pair allowlists, and integer
          7-decimal USDC SAC transfers.
        </p>
        <nav aria-label="Footer navigation">
          <Link className={`${s.btn} ${s.btnLine} ${s.btnSm}`} href="/rescue">
            Mission Rescue
          </Link>
          <Link className={`${s.btn} ${s.btnLine} ${s.btnSm}`} href="/panel#cfo-receipt">
            CFO Receipt
          </Link>
          <Link className={`${s.btn} ${s.btnLine} ${s.btnSm}`} href="/checkout">
            Checkout Demo
          </Link>
          <Link className={`${s.btn} ${s.btnLine} ${s.btnSm}`} href="/sandbox">
            Policy Sandbox
          </Link>
          <a
            className={`${s.btn} ${s.btnInk} ${s.btnSm}`}
            href={BRAND.repoUrl}
            target="_blank"
            rel="noreferrer"
          >
            GitHub ↗
          </a>
        </nav>
      </footer>
    </div>
  );
}
