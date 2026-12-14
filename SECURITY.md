# Security notes

- **Testnet only.** This hackathon build is deployed to Stellar testnet.
  Never send real funds to the demo contract or accounts in this repo.
- **No custody.** `pay_invoice` transfers directly from payer to the payee
  fixed at invoice creation, in the same transaction. The contract never
  holds a balance.
- **No admin / no upgrade.** There is no admin key, pause switch or upgrade
  path in this contract. What is deployed is what runs.
- **Authorization.** `create_invoice`, `cancel_invoice` and `extend_due_date` require the
  payee's authorization; `pay_invoice` requires the payer's. Token transfer
  authorization is enforced by the SEP-41 token contract.
- **Keys.** Testnet identities used for deployment live in the local Stellar
  CLI config (`~/.config/stellar`), never in this repository. `.gitignore`
  excludes `.stellar/`, `.soroban/`, `.env` and `*.secret`.
- **Known limits (hackathon scope):** no partial payments, no refunds /
  dispute flow, no fiat pricing, invoices expire at `due_at`; the payee may extend a pending
  invoice forwards only, never shorten it, memo is public on-chain (do not put private data in it).
