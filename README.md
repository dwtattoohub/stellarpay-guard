# StellarPay Guard

**Guarded freelance invoices on Stellar.** A payee creates an invoice that
fixes — on-chain — who gets paid, in which token, exactly how much, an
optional expected payer, a memo and a due date. The payer pays *that*
invoice: the Soroban contract itself transfers the exact amount directly
from payer to payee. The amount and destination cannot be altered at
payment time, an invoice can never be paid twice, and the payee can cancel
a still-pending invoice.

Built for **Stellar Hacks: Full Orbit** (DoraHacks), starting from a clean
`stellar contract init` project created after the hackathon opened on
2026-12-14 13:00 BRT. Planning before the opening is disclosed; no
pre-opening scaffold code was reused. Testnet only — no real funds.

## Live on testnet

| Item | Value |
|---|---|
| Contract | `CAU2IDQDC5JLJYKW6XKK4IUUIZZSXZJGUF3ZXBX5CX3WXD7REG2KP5GA` |
| Explorer | https://stellar.expert/explorer/testnet/contract/CAU2IDQDC5JLJYKW6XKK4IUUIZZSXZJGUF3ZXBX5CX3WXD7REG2KP5GA |
| Network | Stellar testnet (`Test SDF Network ; September 2015`) |
| RPC | `https://soroban-testnet.stellar.org` |
| Token used in demo | Native XLM SAC `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` |
| WASM SHA-256 | `13e847521e0e6a65faeccecb6b2673b477be70abf63aa98f63d4b233140e42ae` (8,947 bytes) |

Real testnet transactions (all `SUCCESS`, see `docs/evidence.md` /
`docs/evidence.json`):

- Deploy: `b5fc976bf11c5fb198fe1c366f0a400d434389ace5ada94295dc90911b67508c`
- Create invoice #1 (25 XLM): `94ddceea2ae8751fd5d1691be0e930450fd22967fdf8683a66ac7977ed70fa47`
- Pay invoice #1: `20a4d2332b2dea39360d21e497cdb1f98b8ceed0c8f1a76e85ce06f4ccb32081`
- Create + cancel invoice #2: `3933636807d259982bdb90d79f04d9fc2ed82777c1498e27350d6f055a137375`,
  `2221790497aba188b7b3ba402aeea0ec45abbff44de87d26502cef729d28c1e4`
- A second payment attempt on invoice #1 was simulated and **rejected**
  (`AlreadyPaid`) — the guard working as designed.

## Problem

Freelancers and small sellers getting paid in crypto face a simple,
expensive failure mode: the payer sends the wrong amount, to a copied or
altered address, twice — or claims they paid when they didn't. A plain
payment link fixes none of that. StellarPay Guard turns the invoice itself
into the payment instruction: what the payer sees in `get_invoice` is
exactly what `pay_invoice` will execute, and the paid state is public
proof of settlement.

## Contract API

`contracts/stellarpay-guard/src/lib.rs` (Soroban, `soroban-sdk` 29)

| Function | Who | What |
|---|---|---|
| `create_invoice(payee, expected_payer?, token, amount, memo, due_at) -> u64` | payee (auth) | Creates a pending invoice; ids start at 1 and never repeat |
| `pay_invoice(payer, id) -> Invoice` | payer (auth) | Transfers exactly `amount` of `token` payer → fixed payee; marks paid |
| `get_invoice(id) -> Invoice` | anyone | Read/verify an invoice before paying |
| `cancel_invoice(payee, id) -> Invoice` | payee (auth) | Cancels a pending invoice; paid invoices can never be cancelled |
| `invoice_count() -> u64` | anyone | Total invoices created |
| `version() -> String` | anyone | `stellarpay-guard/1.0.0` |

Guards enforced on-chain (typed `Error`s): non-positive amount, past due
date, memo over 128 bytes, self-payment, wrong expected payer, expired
invoice, already-paid invoice, cancelled invoice, cancel by non-payee,
unknown id. Events: `InvoiceCreated`, `InvoicePaid`, `InvoiceCancelled`.
No custody (funds move payer → payee in one transaction), no admin key, no
upgrade path. Invoice entries get ~30 days of TTL, extended on writes.

> Token trust note: the payee chooses the token contract at creation.
> Payers should verify `token` via `get_invoice` before paying — the
> frontend defaults to the native XLM Stellar Asset Contract.

## Run it

Prerequisites: Rust (with `wasm32v1-none` target) and Stellar CLI 30+.

```sh
cargo test                 # 13 unit tests
stellar contract build     # WASM -> target/wasm32v1-none/release/stellarpay_guard.wasm
```

Deploy + full smoke flow on testnet (creates local CLI identities, funds
them with Friendbot test XLM, deploys, creates/pays/cancels invoices):

```sh
./scripts/deploy-testnet.sh          # Stellar CLI variant
# or, if the CLI cannot reach the RPC endpoint from your network:
cd scripts && npm install && node deploy-testnet.mjs   # Node / stellar-sdk variant
```

Manual invocation example:

```sh
stellar contract invoke --id CAU2IDQDC5JLJYKW6XKK4IUUIZZSXZJGUF3ZXBX5CX3WXD7REG2KP5GA \
  --network testnet --source-account <your-identity> -- get_invoice --id 1
```

## Frontend

`frontend/` is a dependency-free static page (Stellar SDK + Freighter API
loaded from CDN, no build step):

```sh
cd frontend && python3 -m http.server 8000   # then open http://localhost:8000
```

- Look up any invoice read-only via RPC simulation (no wallet), including
  shareable links like `index.html?invoice=1`.
- Connect Freighter (testnet) to create / pay / cancel, or copy the exact
  Stellar CLI command the page generates for each action.

## Tests

13 host-side unit tests (`contracts/stellarpay-guard/src/test.rs`) using a
real Stellar Asset Contract for token transfers: create/get/count, exact
transfer on pay, double-payment rejection, cancel flow, only-payee cancel,
paid-cannot-cancel, wrong expected payer, expiry (including the exact
due-date boundary), invalid inputs, unknown id, id increments, and a
failed transfer leaving the invoice pending (atomicity).

## Project structure

```text
contracts/stellarpay-guard/   Soroban contract + tests
frontend/                     static demo UI (config.js holds the testnet contract id)
scripts/                      reproducible testnet deploy (CLI + Node variants)
docs/evidence.md              real testnet evidence (hashes, balances)
docs/evidence.json            machine-readable evidence from the deploy run
SECURITY.md                   security notes and known limits
```

## Known limits / next steps

Hackathon scope: no partial payments, refunds or dispute flow, no fiat
pricing, expired invoices must be re-issued, memos are public on-chain.
Natural next steps: SEP-7 payment links / QR codes per invoice, USDC
support with a trusted-token allowlist in the UI, email/webhook receipts
from contract events, and a mainnet security review before any real funds.

## License

MIT — see `LICENSE`.
