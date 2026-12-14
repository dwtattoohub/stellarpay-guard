#![no_std]
//! StellarPay Guard — guarded freelance invoices on Stellar (Soroban).
//!
//! A payee (freelancer / seller) creates an invoice that fixes, on-chain:
//! who gets paid, in which token, exactly how much, an optional expected
//! payer, a memo and a due timestamp. The payer then pays *that* invoice:
//! the contract itself moves the tokens from payer to payee, so the amount
//! and destination cannot be altered at payment time, and an invoice can
//! never be paid twice. The payee can cancel a still-pending invoice.
//!
//! Testnet / hackathon scope: no custody (funds move payer -> payee in the
//! same transaction), no admin key, no upgrade path.

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, Env,
    String, Vec,
};

/// Ledgers to keep invoice entries alive for (~30 days at ~5s/ledger).
const TTL_EXTEND_TO: u32 = 518_400;
const TTL_THRESHOLD: u32 = 100_000;
/// Memo length cap (bytes) — keeps storage small and predictable.
const MAX_MEMO_LEN: u32 = 128;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    InvoiceNotFound = 1,
    InvalidAmount = 2,
    InvalidDueDate = 3,
    MemoTooLong = 4,
    AlreadyPaid = 5,
    InvoiceCancelled = 6,
    NotPayee = 7,
    PayerMismatch = 8,
    InvoiceExpired = 9,
    SelfPayment = 10,
    InvalidExtension = 11,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum InvoiceStatus {
    Pending,
    Paid,
    Cancelled,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Invoice {
    pub id: u64,
    /// Who receives the funds. Fixed at creation, cannot be changed.
    pub payee: Address,
    /// Optional expected payer. If set, only this address can pay.
    pub expected_payer: Option<Address>,
    /// Who actually paid (set on payment).
    pub payer: Option<Address>,
    /// SEP-41 token contract (e.g. the native XLM Stellar Asset Contract).
    pub token: Address,
    /// Exact amount in the token's smallest unit (stroops for XLM).
    pub amount: i128,
    pub memo: String,
    pub status: InvoiceStatus,
    pub created_at: u64,
    /// Unix timestamp after which payment is refused (payee re-issues).
    pub due_at: u64,
    /// Unix timestamp of payment, 0 while unpaid.
    pub paid_at: u64,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    NextId,
    Invoice(u64),
}

#[contractevent]
pub struct InvoiceCreated {
    #[topic]
    pub id: u64,
    #[topic]
    pub payee: Address,
    pub amount: i128,
}

#[contractevent]
pub struct InvoicePaid {
    #[topic]
    pub id: u64,
    #[topic]
    pub payer: Address,
    pub amount: i128,
}

#[contractevent]
pub struct InvoiceCancelled {
    #[topic]
    pub id: u64,
    #[topic]
    pub payee: Address,
    pub amount: i128,
}

#[contractevent]
pub struct InvoiceDueDateExtended {
    #[topic]
    pub id: u64,
    #[topic]
    pub payee: Address,
    pub old_due_at: u64,
    pub new_due_at: u64,
}

#[contract]
pub struct StellarPayGuard;

#[contractimpl]
impl StellarPayGuard {
    /// Create a pending invoice. Only the payee can create one for
    /// themselves (`payee` must authorize), so nobody can spam invoices
    /// in someone else's name. Returns the new invoice id (starting at 1).
    pub fn create_invoice(
        env: Env,
        payee: Address,
        expected_payer: Option<Address>,
        token: Address,
        amount: i128,
        memo: String,
        due_at: u64,
    ) -> Result<u64, Error> {
        payee.require_auth();

        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        let now = env.ledger().timestamp();
        if due_at <= now {
            return Err(Error::InvalidDueDate);
        }
        if memo.len() > MAX_MEMO_LEN {
            return Err(Error::MemoTooLong);
        }
        if let Some(p) = &expected_payer {
            if *p == payee {
                return Err(Error::SelfPayment);
            }
        }

        let id: u64 = env
            .storage()
            .instance()
            .get(&DataKey::NextId)
            .unwrap_or(1u64);

        let invoice = Invoice {
            id,
            payee: payee.clone(),
            expected_payer,
            payer: None,
            token,
            amount,
            memo,
            status: InvoiceStatus::Pending,
            created_at: now,
            due_at,
            paid_at: 0,
        };

        let key = DataKey::Invoice(id);
        env.storage().persistent().set(&key, &invoice);
        env.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
        env.storage().instance().set(&DataKey::NextId, &(id + 1));
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);

        InvoiceCreated { id, payee, amount }.publish(&env);
        Ok(id)
    }

    /// Pay a pending invoice. The contract transfers exactly
    /// `invoice.amount` of `invoice.token` from `payer` to the fixed
    /// `invoice.payee`, then marks the invoice paid — a second payment
    /// is rejected. Returns the updated invoice.
    pub fn pay_invoice(env: Env, payer: Address, id: u64) -> Result<Invoice, Error> {
        payer.require_auth();

        let key = DataKey::Invoice(id);
        let mut invoice: Invoice = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(Error::InvoiceNotFound)?;

        match invoice.status {
            InvoiceStatus::Paid => return Err(Error::AlreadyPaid),
            InvoiceStatus::Cancelled => return Err(Error::InvoiceCancelled),
            InvoiceStatus::Pending => {}
        }
        if payer == invoice.payee {
            return Err(Error::SelfPayment);
        }
        if let Some(expected) = &invoice.expected_payer {
            if *expected != payer {
                return Err(Error::PayerMismatch);
            }
        }
        let now = env.ledger().timestamp();
        if now > invoice.due_at {
            return Err(Error::InvoiceExpired);
        }

        // The guard: destination and amount come from the stored invoice,
        // never from payment-time input.
        token::Client::new(&env, &invoice.token).transfer(&payer, &invoice.payee, &invoice.amount);

        invoice.status = InvoiceStatus::Paid;
        invoice.payer = Some(payer.clone());
        invoice.paid_at = now;
        env.storage().persistent().set(&key, &invoice);
        env.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);

        InvoicePaid {
            id,
            payer,
            amount: invoice.amount,
        }
        .publish(&env);
        Ok(invoice)
    }

    /// Read one invoice by id.
    pub fn get_invoice(env: Env, id: u64) -> Result<Invoice, Error> {
        env.storage()
            .persistent()
            .get(&DataKey::Invoice(id))
            .ok_or(Error::InvoiceNotFound)
    }

    /// Cancel a still-pending invoice. Only its payee can cancel, and a
    /// paid invoice can never be cancelled (no clawback).
    pub fn cancel_invoice(env: Env, payee: Address, id: u64) -> Result<Invoice, Error> {
        payee.require_auth();

        let key = DataKey::Invoice(id);
        let mut invoice: Invoice = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(Error::InvoiceNotFound)?;

        if invoice.payee != payee {
            return Err(Error::NotPayee);
        }
        match invoice.status {
            InvoiceStatus::Paid => return Err(Error::AlreadyPaid),
            InvoiceStatus::Cancelled => return Err(Error::InvoiceCancelled),
            InvoiceStatus::Pending => {}
        }

        invoice.status = InvoiceStatus::Cancelled;
        env.storage().persistent().set(&key, &invoice);
        env.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);

        InvoiceCancelled {
            id,
            payee,
            amount: invoice.amount,
        }
        .publish(&env);
        Ok(invoice)
    }

    /// Extend the due date of a still-pending invoice. Only its payee can
    /// extend, and only forwards — a payer who was shown an earlier due
    /// date can never have the window silently shortened, and paid or
    /// cancelled invoices are immutable.
    pub fn extend_due_date(
        env: Env,
        payee: Address,
        id: u64,
        new_due_at: u64,
    ) -> Result<Invoice, Error> {
        payee.require_auth();
        let key = DataKey::Invoice(id);
        let mut invoice: Invoice = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(Error::InvoiceNotFound)?;
        if invoice.payee != payee {
            return Err(Error::NotPayee);
        }
        match invoice.status {
            InvoiceStatus::Paid => return Err(Error::AlreadyPaid),
            InvoiceStatus::Cancelled => return Err(Error::InvoiceCancelled),
            InvoiceStatus::Pending => {}
        }
        if new_due_at <= invoice.due_at || new_due_at <= env.ledger().timestamp() {
            return Err(Error::InvalidExtension);
        }
        let old_due_at = invoice.due_at;
        invoice.due_at = new_due_at;
        env.storage().persistent().set(&key, &invoice);
        env.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
        InvoiceDueDateExtended {
            id,
            payee,
            old_due_at,
            new_due_at,
        }
        .publish(&env);
        Ok(invoice)
    }

    /// Preflight for wallets/UIs: would `pay_invoice(payer, id)` pass the
    /// guard checks right now (ignoring token balance)? Lets a payer see
    /// "not payable" before signing anything.
    pub fn is_payable(env: Env, id: u64, payer: Address) -> bool {
        let invoice: Option<Invoice> = env.storage().persistent().get(&DataKey::Invoice(id));
        match invoice {
            None => false,
            Some(inv) => {
                inv.status == InvoiceStatus::Pending
                    && payer != inv.payee
                    && inv
                        .expected_payer
                        .as_ref()
                        .map(|expected| *expected == payer)
                        .unwrap_or(true)
                    && env.ledger().timestamp() <= inv.due_at
            }
        }
    }

    /// Read a page of invoices by id range for dashboards. `limit` is
    /// capped at 20; missing/archived ids are skipped.
    pub fn get_invoices(env: Env, start_id: u64, limit: u32) -> Vec<Invoice> {
        let mut out = Vec::new(&env);
        let capped = if limit > 20 { 20 } else { limit };
        let mut id = if start_id == 0 { 1 } else { start_id };
        let mut checked = 0u32;
        while checked < capped {
            if let Some(inv) = env
                .storage()
                .persistent()
                .get::<_, Invoice>(&DataKey::Invoice(id))
            {
                out.push_back(inv);
            }
            id += 1;
            checked += 1;
        }
        out
    }

    /// How many invoices have ever been created (ids run 1..=count).
    pub fn invoice_count(env: Env) -> u64 {
        let next: u64 = env
            .storage()
            .instance()
            .get(&DataKey::NextId)
            .unwrap_or(1u64);
        next - 1
    }

    /// Contract version string, for frontends / smoke checks.
    pub fn version(env: Env) -> String {
        String::from_str(&env, "stellarpay-guard/1.1.0")
    }
}

mod test;
