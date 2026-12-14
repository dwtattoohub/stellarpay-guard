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
| Contract | `CB2RCPA6S6QYQWT4VICTNJDB4H5LHWXX6E4NKVZ6YR6MIQS4YO35G2FJ` |
| Explorer | https://stellar.expert/explorer/testnet/contract/CB2RCPA6S6QYQWT4VICTNJDB4H5LHWXX6E4NKVZ6YR6MIQS4YO35G2FJ |
| Network | Stellar testnet (`Test SDF Network ; September 2015`) |
| RPC | `https://soroban-testnet.stellar.org` |
| Token used in demo | Native XLM SAC `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` |
| WASM SHA-256 | `508dfa4c0cb7cd6991a95cd85f98d12ca05a279022f246d4efbe4d3993d31717` (10,926 bytes) |

Real testnet transactions (all `SUCCESS`, see `docs/evidence-v1.1.md` /
`docs/evidence-v1.1.json`; v1.0 evidence kept in `docs/evidence.md`):

- Deploy: `baf1c4b4b29018cee5d44bbbb9b616855c8a3f9f32655abbb1eed0bb460bbb39`
- Create invoice #1 (25 XLM): `973f0addf095b5cf1f380dbe873c98ed4288e58c0037b1d966f1140bfe3a26b5`
- Pay invoice #1: `3cbb08eaf97fc03f2cdc6e49909f7ad653cfc557b1fb57ee85f5ff9791f343c0`
- Create + cancel invoice #2: `e6ed972f3aa73ae0c3e091adc87653d1e5c8f54ee1bb99e02df753cd9a181df5`,
  `8908dfef6571868ee2de0c7b517d7b5f90db5fea373c73e21ecf5d15484be60d`
- A second payment attempt on invoice #1 was simulated and **rejected**
  (`AlreadyPaid`) — the guard working as designed.
- Invoice #3 (5 XLM, pending) created and due date extended on-chain:
  `2917ccb35c349bc35021d23e355da2175bf1f839f08512971f56416beeb4d95d`,
  `15cf2e41c05da6b11a7a33370d457fe2937e8bb9a640958cbaae5c4714dea108`;
  `is_payable` returned true while pending, false after payment.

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
| `extend_due_date(payee, id, new_due_at) -> Invoice` | payee (auth) | Extends a pending invoice forwards only; never shortens, paid/cancelled immutable |
| `is_payable(id, payer) -> bool` | anyone | Wallet preflight: would the guard accept this payer right now? |
| `get_invoices(start_id, limit) -> Vec<Invoice>` | anyone | Dashboard paging, limit capped at 20 |
| `version() -> String` | anyone | `stellarpay-guard/1.1.0` |

Guards enforced on-chain (typed `Error`s): non-positive amount, past due
date, memo over 128 bytes, self-payment, wrong expected payer, expired
invoice, already-paid invoice, cancelled invoice, cancel by non-payee,
unknown id. Events: `InvoiceCreated`, `InvoicePaid`, `InvoiceCancelled`, `InvoiceDueDateExtended`.
No custody (funds move payer → payee in one transaction), no admin key, no
upgrade path. Invoice entries get ~30 days of TTL, extended on writes.

> Token trust note: the payee chooses the token contract at creation.
> Payers should verify `token` via `get_invoice` before paying — the
> frontend defaults to the native XLM Stellar Asset Contract.

## Run it

Prerequisites: Rust (with `wasm32v1-none` target) and Stellar CLI 30+.

```sh
cargo test                 # 16 unit tests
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
stellar contract invoke --id CB2RCPA6S6QYQWT4VICTNJDB4H5LHWXX6E4NKVZ6YR6MIQS4YO35G2FJ \
  --network testnet --source-account <your-identity> -- get_invoice --id 1
```

## Frontend

`frontend/` is a dependency-free static page (Stellar SDK + Freighter API
loaded from CDN, no build step):

```sh
cd frontend && python3 -m http.server 8000   # then open http://localhost:8000
```

- Look up any invoice read-only via RPC simulation (no wallet) as a human
  card (status pill, XLM amount, dates, trust checklist), including
  shareable links like `index.html?invoice=1` with one-click copy.
- Page recent invoices (`get_invoices`), preflight payability for the
  connected wallet (`is_payable`), and extend a pending due date.
- Connect Freighter (testnet) to create / pay / cancel, or copy the exact
  Stellar CLI command the page generates for each action.

## Tests

16 host-side unit tests (`contracts/stellarpay-guard/src/test.rs`) using a
real Stellar Asset Contract for token transfers: create/get/count, exact
transfer on pay, double-payment rejection, cancel flow, only-payee cancel,
paid-cannot-cancel, wrong expected payer, expiry (including the exact
due-date boundary), invalid inputs, unknown id, id increments, and a
failed transfer leaving the invoice pending (atomicity), due-date
extension rules, `is_payable` preflight, and invoice paging/cap.

## Project structure

```text
contracts/stellarpay-guard/   Soroban contract + tests
frontend/                     static demo UI (config.js holds the testnet contract id)
scripts/                      reproducible testnet deploy (CLI + Node variants)
docs/evidence-v1.1.md         current testnet evidence (hashes, guard checks)
docs/judge-guide.md           2-minute demo script for judges
docs/evidence.json            machine-readable evidence from the deploy run
SECURITY.md                   security notes and known limits
```

## Known limits / next steps

Hackathon scope: no partial payments, refunds or dispute flow, no fiat
pricing, expired invoices can be extended by the payee before payment (never shortened), memos are public on-chain.
Natural next steps: SEP-7 payment links / QR codes per invoice, USDC
support with a trusted-token allowlist in the UI, email/webhook receipts
from contract events, and a mainnet security review before any real funds.

## License

MIT — see `LICENSE`.
