#!/usr/bin/env bash
# StellarPay Guard — reproducible testnet deploy + smoke flow.
# Testnet only. Creates local CLI identities (keys stay in ~/.config/stellar,
# never in this repo) and funds them with Friendbot test XLM.
set -euo pipefail
export PATH="$HOME/.cargo/bin:$HOME/.local/bin:$PATH"
cd "$(dirname "$0")/.."

PAYEE_IDENTITY="${PAYEE_IDENTITY:-stellarpay-payee}"
PAYER_IDENTITY="${PAYER_IDENTITY:-stellarpay-payer}"
ALIAS="${ALIAS:-stellarpay-guard}"

stellar --version
cargo test
stellar contract build

for identity in "$PAYEE_IDENTITY" "$PAYER_IDENTITY"; do
  if ! stellar keys public-key "$identity" >/dev/null 2>&1; then
    stellar keys generate "$identity" --network testnet --fund
  else
    stellar keys fund "$identity" --network testnet || true
  fi
  echo "$identity = $(stellar keys public-key "$identity")"
done

PAYEE="$(stellar keys public-key "$PAYEE_IDENTITY")"
PAYER="$(stellar keys public-key "$PAYER_IDENTITY")"
NATIVE_TOKEN="$(stellar contract id asset --asset native --network testnet)"
echo "native XLM SAC (testnet) = $NATIVE_TOKEN"

CONTRACT_ID="$(stellar contract deploy \
  --wasm target/wasm32v1-none/release/stellarpay_guard.wasm \
  --source-account "$PAYEE_IDENTITY" \
  --network testnet \
  --alias "$ALIAS")"
echo "CONTRACT_ID=$CONTRACT_ID"

invoke() { # identity, method, args...
  local identity="$1"; shift
  stellar contract invoke --id "$CONTRACT_ID" --network testnet \
    --source-account "$identity" -- "$@"
}

invoke "$PAYEE_IDENTITY" version
DUE_AT=$(( $(date +%s) + 7*24*60*60 ))
# 25 XLM = 250,000,000 stroops
INVOICE_ID="$(invoke "$PAYEE_IDENTITY" create_invoice \
  --payee "$PAYEE" --expected-payer "$PAYER" --token "$NATIVE_TOKEN" \
  --amount 250000000 --memo "Logo design - milestone 1" --due-at "$DUE_AT")"
echo "INVOICE_ID=$INVOICE_ID"
invoke "$PAYER_IDENTITY" get_invoice --id "$INVOICE_ID"
invoke "$PAYER_IDENTITY" pay_invoice --payer "$PAYER" --id "$INVOICE_ID"
invoke "$PAYER_IDENTITY" get_invoice --id "$INVOICE_ID"
invoke "$PAYEE_IDENTITY" invoice_count
echo "Done. Contract: $CONTRACT_ID (testnet)"
