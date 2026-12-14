# Judge guide — 2-minute demo

1. Open `frontend/` (`cd frontend && python3 -m http.server 8000`) or read
   the contract on Stellar Expert (link in README). Header shows live
   `version()` and `invoice_count()` from testnet RPC — no wallet needed.
2. Look up invoice **1**: status Paid, 25 XLM, payee/payer/memo/dates read
   from chain, plus a copyable shareable link (`?invoice=1`).
3. Look up invoice **3**: Pending, due date extended on-chain by the payee.
4. Click **Show recent invoices**: one `get_invoices` call pages the ledger.
5. Try paying invoice 1 again (Freighter testnet or the CLI command the page
   generates): simulation rejects it — double payment is impossible.
6. Verify evidence: `docs/evidence-v1.1.md` lists every transaction hash;
   `cargo test` runs 16 unit tests including atomicity, expiry boundary,
   extension rules and `is_payable` preflight.

## Why this matters (market fit)

Freelancers, studios and small sellers already share payment links; the
failure mode is wrong amount, altered address, double payment, or "I paid"
with no proof. StellarPay Guard makes the invoice itself the payment
instruction: terms fixed by the payee, executed by the contract, settled
directly payer → payee (no custody), with public paid state as receipt.
A tattoo studio deposit, a design milestone, or a marketplace sale all map
to the same primitive. Next: SEP-7 links/QR, USDC allowlist UI, webhook
receipts from events, mainnet review.
