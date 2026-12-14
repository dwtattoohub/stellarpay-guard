# Testnet evidence — StellarPay Guard v1.1.0

Real outputs from the 2026-12-14 v1.1 testnet run. Machine-readable copy:
`evidence-v1.1.json`. Testnet only, Friendbot-funded accounts, no real funds.
v1.0 evidence remains in `evidence.md` / `evidence.json`.

- Contract: `CB2RCPA6S6QYQWT4VICTNJDB4H5LHWXX6E4NKVZ6YR6MIQS4YO35G2FJ`
  https://stellar.expert/explorer/testnet/contract/CB2RCPA6S6QYQWT4VICTNJDB4H5LHWXX6E4NKVZ6YR6MIQS4YO35G2FJ
- Version: `stellarpay-guard/1.1.0`
- WASM: 10926 bytes, SHA-256 `508dfa4c0cb7cd6991a95cd85f98d12ca05a279022f246d4efbe4d3993d31717`
- Exported: cancel_invoice, create_invoice, extend_due_date, get_invoice,
  get_invoices, invoice_count, is_payable, pay_invoice, version

Transactions (all SUCCESS):

| Step | Hash |
|---|---|
| uploadWasm | `9796aa7d1ef335d77b73ea60d8bb5683b77445e2bec74ab4db0f57821ca8b60a` |
| createContract | `baf1c4b4b29018cee5d44bbbb9b616855c8a3f9f32655abbb1eed0bb460bbb39` |
| createInvoice1 | `973f0addf095b5cf1f380dbe873c98ed4288e58c0037b1d966f1140bfe3a26b5` |
| payInvoice1 | `3cbb08eaf97fc03f2cdc6e49909f7ad653cfc557b1fb57ee85f5ff9791f343c0` |
| createInvoice2 | `e6ed972f3aa73ae0c3e091adc87653d1e5c8f54ee1bb99e02df753cd9a181df5` |
| cancelInvoice2 | `8908dfef6571868ee2de0c7b517d7b5f90db5fea373c73e21ecf5d15484be60d` |
| createInvoice3 | `2917ccb35c349bc35021d23e355da2175bf1f839f08512971f56416beeb4d95d` |
| extendInvoice3 | `15cf2e41c05da6b11a7a33370d457fe2937e8bb9a640958cbaae5c4714dea108` |

Guard checks observed on-chain:

- Double payment on invoice #1 simulated and rejected: `true`
- `is_payable` pending invoice #3 for expected payer: `true`
- `is_payable` already-paid invoice #1: `false`
- `extend_due_date` moved invoice #3 due date forwards (tx above)
- `get_invoices(1, 20)` returned 3 invoices
- Final `invoice_count`: 3
