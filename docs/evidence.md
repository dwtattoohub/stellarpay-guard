# Testnet evidence — StellarPay Guard

All values below are real outputs from the 2026-12-14 testnet run
(after the Stellar Hacks opening at 13:00 BRT). Machine-readable copy:
`evidence.json`, written by `scripts/deploy-testnet.mjs` during the run.
No real funds were used; accounts were funded by Friendbot with test XLM.

## Environment

- Stellar CLI 30.0.1, `soroban-sdk` 29, Rust 1.100.1, `wasm32v1-none`
- Project created with `stellar contract init stellarpay-guard --name stellarpay-guard`
  after the opening; the pre-opening scaffold was not reused.
- Note: the Stellar CLI could not reach the RPC endpoint from this network
  (`client error (Connect)`), while HTTPS via proxy could. Deploy therefore
  ran through `scripts/deploy-testnet.mjs` (`@stellar/stellar-sdk` 17.5.0)
  against the official RPC `https://soroban-testnet.stellar.org`, which
  reported `healthy`. `scripts/deploy-testnet.sh` is the equivalent CLI flow.
- An earlier upload attempt with an outdated SDK succeeded on-chain before
  its response parsing failed: upload tx
  `61d1b60b86d23b367102c86025a66b35d92f5a4f8780bdfa69805712a0b6e425`.
  The recorded run re-uploaded the same WASM successfully.

## Build

- `cargo test`: **13 passed, 0 failed**
- `stellar contract build`: `stellarpay_guard.wasm`, 8,947 bytes optimized
- WASM SHA-256: `13e847521e0e6a65faeccecb6b2673b477be70abf63aa98f63d4b233140e42ae`
- Exported functions: `cancel_invoice`, `create_invoice`, `get_invoice`,
  `invoice_count`, `pay_invoice`, `version`

## Accounts (testnet, Friendbot-funded)

- Payee: `GDPZBHDFY5UGH76JJGPNYLTKLSB7MZXMYJ6V7P6GV2HS2NNCXEMLB5DK`
  (funding tx `e9bcbec15c168a4c98f9fccf6fd5850cd214f88d92b7e9b70e5081b2115f8345`)
- Payer: `GAUJX654MH63YEPUDWQEC7CRPHU5JDC42XM4ATVUAA7HZFVG7IQ3XA3O`
  (funding tx `319ad08562a8e87090a1e818f40c97fb75b84182c3b8794aa1b8f2e97145d37e`)

## Contract and transactions (all SUCCESS)

- Contract: `CAU2IDQDC5JLJYKW6XKK4IUUIZZSXZJGUF3ZXBX5CX3WXD7REG2KP5GA`
  https://stellar.expert/explorer/testnet/contract/CAU2IDQDC5JLJYKW6XKK4IUUIZZSXZJGUF3ZXBX5CX3WXD7REG2KP5GA
- Upload WASM: `ddca71e872a8e6f5fd1a7401edd4bb55cfa7b2ad730b5393c739a3b64157acb6`
- Create contract: `b5fc976bf11c5fb198fe1c366f0a400d434389ace5ada94295dc90911b67508c`
- `version()` → `stellarpay-guard/1.0.0`; `invoice_count()` → 0, later 2
- Create invoice #1 (25 XLM = 250,000,000 stroops, expected payer fixed,
  memo "Logo design - milestone 1"):
  `94ddceea2ae8751fd5d1691be0e930450fd22967fdf8683a66ac7977ed70fa47`
- Pay invoice #1: `20a4d2332b2dea39360d21e497cdb1f98b8ceed0c8f1a76e85ce06f4ccb32081`
  — invoice state after: `Paid`, payer recorded, `paid_at` set.
- Double payment on invoice #1: simulated and **rejected** (`AlreadyPaid`).
- Create invoice #2 (10 XLM): `3933636807d259982bdb90d79f04d9fc2ed82777c1498e27350d6f055a137375`
- Cancel invoice #2: `2221790497aba188b7b3ba402aeea0ec45abbff44de87d26502cef729d28c1e4`
  — invoice state after: `Cancelled`.

Explorer pattern: `https://stellar.expert/explorer/testnet/tx/<hash>`

## Balance check (Horizon testnet, after the run)

- Payee: 10,023.0278784 XLM (10,000 Friendbot + 25 invoice − fees)
- Payer: 9,974.9978981 XLM (10,000 Friendbot − 25 invoice − fees)

Exactly the invoice amount moved payer → payee; the contract holds no funds.
