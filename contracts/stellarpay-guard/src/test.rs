#![cfg(test)]

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger as _},
    token, Address, Env, String,
};

const NOW: u64 = 1_800_000_000;
const DUE: u64 = NOW + 7 * 24 * 60 * 60;

struct Fixture {
    env: Env,
    contract_id: Address,
    token: Address,
    payee: Address,
    payer: Address,
}

impl Fixture {
    fn client(&self) -> StellarPayGuardClient<'_> {
        StellarPayGuardClient::new(&self.env, &self.contract_id)
    }
}

fn setup() -> Fixture {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(NOW);

    let contract_id = env.register(StellarPayGuard, ());

    let admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(admin);
    let token = sac.address();
    let payee = Address::generate(&env);
    let payer = Address::generate(&env);
    token::StellarAssetClient::new(&env, &token).mint(&payer, &1_000_000_000);

    Fixture {
        env,
        contract_id,
        token,
        payee,
        payer,
    }
}

fn create(f: &Fixture, expected_payer: Option<Address>, amount: i128) -> u64 {
    f.client().create_invoice(
        &f.payee,
        &expected_payer,
        &f.token,
        &amount,
        &String::from_str(&f.env, "Logo design - milestone 1"),
        &DUE,
    )
}

#[test]
fn create_get_and_count() {
    let f = setup();
    assert_eq!(f.client().invoice_count(), 0);

    let id = create(&f, Some(f.payer.clone()), 250_000_000);
    assert_eq!(id, 1);
    assert_eq!(f.client().invoice_count(), 1);

    let inv = f.client().get_invoice(&id);
    assert_eq!(inv.payee, f.payee);
    assert_eq!(inv.expected_payer, Some(f.payer.clone()));
    assert_eq!(inv.payer, None);
    assert_eq!(inv.token, f.token);
    assert_eq!(inv.amount, 250_000_000);
    assert_eq!(inv.status, InvoiceStatus::Pending);
    assert_eq!(inv.created_at, NOW);
    assert_eq!(inv.due_at, DUE);
    assert_eq!(inv.paid_at, 0);
    assert_eq!(
        f.client().version(),
        String::from_str(&f.env, "stellarpay-guard/1.0.0")
    );
}

#[test]
fn pay_transfers_exact_amount_to_payee() {
    let f = setup();
    let id = create(&f, Some(f.payer.clone()), 250_000_000);
    let token_client = token::Client::new(&f.env, &f.token);
    assert_eq!(token_client.balance(&f.payer), 1_000_000_000);
    assert_eq!(token_client.balance(&f.payee), 0);

    let paid = f.client().pay_invoice(&f.payer, &id);
    assert_eq!(paid.status, InvoiceStatus::Paid);
    assert_eq!(paid.payer, Some(f.payer.clone()));
    assert_eq!(paid.paid_at, NOW);
    assert_eq!(token_client.balance(&f.payer), 750_000_000);
    assert_eq!(token_client.balance(&f.payee), 250_000_000);
}

#[test]
fn double_payment_is_rejected() {
    let f = setup();
    let id = create(&f, None, 100);
    f.client().pay_invoice(&f.payer, &id);
    assert!(f.client().try_pay_invoice(&f.payer, &id).is_err());
}

#[test]
fn cancel_then_pay_is_rejected() {
    let f = setup();
    let id = create(&f, None, 100);
    let cancelled = f.client().cancel_invoice(&f.payee, &id);
    assert_eq!(cancelled.status, InvoiceStatus::Cancelled);
    assert!(f.client().try_pay_invoice(&f.payer, &id).is_err());
    // Cancelling twice is also rejected.
    assert!(f.client().try_cancel_invoice(&f.payee, &id).is_err());
}

#[test]
fn only_payee_can_cancel() {
    let f = setup();
    let id = create(&f, None, 100);
    let stranger = Address::generate(&f.env);
    assert!(f.client().try_cancel_invoice(&stranger, &id).is_err());
    assert_eq!(f.client().get_invoice(&id).status, InvoiceStatus::Pending);
}

#[test]
fn paid_invoice_cannot_be_cancelled() {
    let f = setup();
    let id = create(&f, None, 100);
    f.client().pay_invoice(&f.payer, &id);
    assert!(f.client().try_cancel_invoice(&f.payee, &id).is_err());
}

#[test]
fn wrong_expected_payer_is_rejected() {
    let f = setup();
    let id = create(&f, Some(f.payer.clone()), 100);
    let stranger = Address::generate(&f.env);
    token::StellarAssetClient::new(&f.env, &f.token).mint(&stranger, &1_000);
    assert!(f.client().try_pay_invoice(&stranger, &id).is_err());
    assert_eq!(f.client().get_invoice(&id).status, InvoiceStatus::Pending);
}

#[test]
fn expired_invoice_cannot_be_paid() {
    let f = setup();
    let id = create(&f, None, 100);
    f.env.ledger().set_timestamp(DUE + 1);
    assert!(f.client().try_pay_invoice(&f.payer, &id).is_err());
}

#[test]
fn invalid_inputs_are_rejected() {
    let f = setup();
    let memo = String::from_str(&f.env, "x");
    // Zero / negative amount.
    assert!(f
        .client()
        .try_create_invoice(&f.payee, &None, &f.token, &0, &memo, &DUE)
        .is_err());
    assert!(f
        .client()
        .try_create_invoice(&f.payee, &None, &f.token, &-5, &memo, &DUE)
        .is_err());
    // Due date in the past.
    assert!(f
        .client()
        .try_create_invoice(&f.payee, &None, &f.token, &100, &memo, &(NOW - 1))
        .is_err());
    // Expected payer == payee.
    assert!(f
        .client()
        .try_create_invoice(
            &f.payee,
            &Some(f.payee.clone()),
            &f.token,
            &100,
            &memo,
            &DUE
        )
        .is_err());
    assert_eq!(f.client().invoice_count(), 0);
}

#[test]
fn missing_invoice_is_rejected() {
    let f = setup();
    assert!(f.client().try_get_invoice(&999).is_err());
    assert!(f.client().try_pay_invoice(&f.payer, &999).is_err());
    assert!(f.client().try_cancel_invoice(&f.payee, &999).is_err());
}

#[test]
fn ids_increment() {
    let f = setup();
    assert_eq!(create(&f, None, 1), 1);
    assert_eq!(create(&f, None, 2), 2);
    assert_eq!(create(&f, None, 3), 3);
    assert_eq!(f.client().invoice_count(), 3);
    assert_eq!(f.client().get_invoice(&2).amount, 2);
}

#[test]
fn payment_at_exact_due_date_is_allowed() {
    let f = setup();
    let id = create(&f, None, 100);
    f.env.ledger().set_timestamp(DUE);
    let paid = f.client().pay_invoice(&f.payer, &id);
    assert_eq!(paid.status, InvoiceStatus::Paid);
    assert_eq!(paid.paid_at, DUE);
}

#[test]
fn failed_transfer_leaves_invoice_pending() {
    let f = setup();
    // Payer was minted 1_000_000_000; invoice asks for more than that.
    let id = create(&f, Some(f.payer.clone()), 2_000_000_000);
    assert!(f.client().try_pay_invoice(&f.payer, &id).is_err());
    let inv = f.client().get_invoice(&id);
    assert_eq!(inv.status, InvoiceStatus::Pending);
    assert_eq!(inv.payer, None);
    assert_eq!(inv.paid_at, 0);
}
