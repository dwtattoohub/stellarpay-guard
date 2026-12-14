// StellarPay Guard — testnet deploy + end-to-end smoke flow via Stellar RPC.
//
// Why not only the Stellar CLI? `scripts/deploy-testnet.sh` does the same
// with the CLI. This Node variant exists for environments where the CLI
// cannot reach the RPC endpoint but HTTPS (via proxy) can.
//
// Testnet only. Identities are read from the local Stellar CLI config
// (~/.config/stellar/identity/<name>.toml); secret keys are never printed
// or written to the evidence file.
//
// Usage: node scripts/deploy-testnet.mjs [evidence-output.json]
import { readFileSync, writeFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import * as StellarSdk from "@stellar/stellar-sdk";
import StellarHDWallet from "stellar-hd-wallet";

const { rpc, TransactionBuilder, Operation, Keypair, Networks, BASE_FEE, Contract, nativeToScVal, scValToNative, Address } = StellarSdk;

const RPC_URL = process.env.STELLAR_RPC_URL ?? "https://soroban-testnet.stellar.org";
const PASSPHRASE = Networks.TESTNET;
const NATIVE_TOKEN = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC"; // testnet XLM SAC
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const wasmPath = join(root, "target/wasm32v1-none/release/stellarpay_guard.wasm");
const outPath = process.argv[2] ?? join(root, "docs/evidence.json");

function loadIdentity(name) {
  const toml = readFileSync(join(homedir(), ".config/stellar/identity", `${name}.toml`), "utf8");
  const secret = toml.match(/secret_key\s*=\s*"([^"]+)"/);
  if (secret) return Keypair.fromSecret(secret[1]);
  const phrase = toml.match(/seed_phrase\s*=\s*"([^"]+)"/);
  if (phrase) return Keypair.fromSecret(StellarHDWallet.fromMnemonic(phrase[1]).getKeypair(0).secret());
  throw new Error(`no secret_key/seed_phrase found for identity ${name}`);
}

const payee = loadIdentity(process.env.PAYEE_IDENTITY ?? "stellarpay-payee");
const payer = loadIdentity(process.env.PAYER_IDENTITY ?? "stellarpay-payer");
const server = new rpc.Server(RPC_URL);
const evidence = {
  network: "testnet",
  rpcUrl: RPC_URL,
  startedAt: new Date().toISOString(),
  payee: payee.publicKey(),
  payer: payer.publicKey(),
  nativeToken: NATIVE_TOKEN,
  transactions: {},
};

async function submit(keypair, operation, label) {
  const account = await server.getAccount(keypair.publicKey());
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(operation)
    .setTimeout(120)
    .build();
  const prepared = await server.prepareTransaction(tx);
  prepared.sign(keypair);
  const sent = await server.sendTransaction(prepared);
  if (sent.status === "ERROR") throw new Error(`${label}: send failed ${JSON.stringify(sent)}`);
  let result = await server.getTransaction(sent.hash);
  for (let i = 0; i < 60 && result.status === "NOT_FOUND"; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    result = await server.getTransaction(sent.hash);
  }
  console.log(`${label}: ${sent.hash} -> ${result.status}`);
  evidence.transactions[label] = { hash: sent.hash, status: result.status };
  if (result.status !== "SUCCESS") throw new Error(`${label} failed: ${result.status}`);
  return { hash: sent.hash, returnValue: result.returnValue ? scValToNative(result.returnValue) : null };
}

async function simulate(keypair, contractId, method, args) {
  const account = await server.getAccount(keypair.publicKey());
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(60)
    .build();
  const sim = await server.simulateTransaction(tx);
  return sim;
}

const addr = (a) => nativeToScVal(a, { type: "address" });
const u64 = (n) => nativeToScVal(BigInt(n), { type: "u64" });

// 1. Upload WASM
const wasm = readFileSync(wasmPath);
const wasmHash = createHash("sha256").update(wasm).digest();
evidence.wasmSha256 = wasmHash.toString("hex");
evidence.wasmBytes = wasm.length;
try {
  await submit(payee, Operation.uploadContractWasm({ wasm }), "uploadWasm");
} catch (e) {
  // Re-running after a successful upload: the WASM hash is already on-chain.
  console.log(`uploadWasm note: ${e.message} (continuing; wasm hash ${evidence.wasmSha256})`);
  evidence.transactions.uploadWasm = evidence.transactions.uploadWasm ?? { note: String(e.message) };
}

// 2. Create contract instance
const salt = randomBytes(32);
const created = await submit(
  payee,
  Operation.createCustomContract({ address: Address.fromString(payee.publicKey()), wasmHash, salt }),
  "createContract",
);
const contractId = created.returnValue;
evidence.contractId = contractId;
console.log(`CONTRACT_ID=${contractId}`);
const contract = new Contract(contractId);

// 3. version + count (read-only simulations, recorded)
for (const method of ["version", "invoice_count"]) {
  const sim = await simulate(payee, contractId, method, []);
  if (!rpc.Api.isSimulationSuccess(sim)) throw new Error(`${method} simulation failed`);
  evidence[method] = String(scValToNative(sim.result.retval));
  console.log(`${method} = ${evidence[method]}`);
}

// 4. Create invoice #1: 25 XLM, expected payer fixed, due in 7 days
const dueAt = Math.floor(Date.now() / 1000) + 7 * 24 * 60 * 60;
const inv1 = await submit(
  payee,
  contract.call(
    "create_invoice",
    addr(payee.publicKey()),
    addr(payer.publicKey()),
    addr(NATIVE_TOKEN),
    nativeToScVal(250_000_000n, { type: "i128" }),
    nativeToScVal("Logo design - milestone 1", { type: "string" }),
    u64(dueAt),
  ),
  "createInvoice1",
);
evidence.invoice1 = { id: String(inv1.returnValue), amountStroops: "250000000", dueAt };

// 5. Read it back, then pay it as the payer
let sim = await simulate(payer, contractId, "get_invoice", [u64(inv1.returnValue)]);
evidence.invoice1BeforePay = JSON.parse(JSON.stringify(scValToNative(sim.result.retval), (_, v) => (typeof v === "bigint" ? String(v) : v)));

const paid = await submit(payer, contract.call("pay_invoice", addr(payer.publicKey()), u64(inv1.returnValue)), "payInvoice1");
evidence.invoice1Paid = JSON.parse(JSON.stringify(paid.returnValue, (_, v) => (typeof v === "bigint" ? String(v) : v)));

// 6. Double payment must be rejected (simulation error = guard works)
sim = await simulate(payer, contractId, "pay_invoice", [addr(payer.publicKey()), u64(inv1.returnValue)]);
evidence.doublePayRejected = !rpc.Api.isSimulationSuccess(sim);
console.log(`doublePayRejected = ${evidence.doublePayRejected}`);

// 7. Invoice #2 then cancel it as payee
const inv2 = await submit(
  payee,
  contract.call(
    "create_invoice",
    addr(payee.publicKey()),
    nativeToScVal(null),
    addr(NATIVE_TOKEN),
    nativeToScVal(100_000_000n, { type: "i128" }),
    nativeToScVal("Cancelled demo invoice", { type: "string" }),
    u64(dueAt),
  ),
  "createInvoice2",
);
const cancelled = await submit(payee, contract.call("cancel_invoice", addr(payee.publicKey()), u64(inv2.returnValue)), "cancelInvoice2");
evidence.invoice2 = { id: String(inv2.returnValue), statusAfterCancel: JSON.parse(JSON.stringify(cancelled.returnValue, (_, v) => (typeof v === "bigint" ? String(v) : v))) };

// 8. v1.1 surface: is_payable preflight, extend_due_date, get_invoices page
sim = await simulate(payer, contractId, "is_payable", [u64(inv1.returnValue), addr(payer.publicKey())]);
evidence.isPayableAfterPaid = scValToNative(sim.result.retval);
const inv3 = await submit(
  payee,
  contract.call("create_invoice", addr(payee.publicKey()), addr(payer.publicKey()), addr(NATIVE_TOKEN),
    nativeToScVal(50_000_000n, { type: "i128" }), nativeToScVal("Tattoo session deposit - milestone 2", { type: "string" }), u64(dueAt)),
  "createInvoice3",
);
sim = await simulate(payer, contractId, "is_payable", [u64(inv3.returnValue), addr(payer.publicKey())]);
evidence.isPayablePending = scValToNative(sim.result.retval);
const extendedDue = dueAt + 7 * 24 * 60 * 60;
const extended = await submit(payee, contract.call("extend_due_date", addr(payee.publicKey()), u64(inv3.returnValue), u64(extendedDue)), "extendInvoice3");
evidence.invoice3 = { id: String(inv3.returnValue), extendedDueAt: extendedDue, status: JSON.parse(JSON.stringify(extended.returnValue, (_, v) => (typeof v === "bigint" ? String(v) : v))) };
sim = await simulate(payee, contractId, "get_invoices", [u64(1), nativeToScVal(20, { type: "u32" })]);
evidence.getInvoicesCount = scValToNative(sim.result.retval).length;
console.log(`isPayable pending=${evidence.isPayablePending} afterPaid=${evidence.isPayableAfterPaid} getInvoices=${evidence.getInvoicesCount}`);

sim = await simulate(payee, contractId, "invoice_count", []);
evidence.invoiceCountFinal = String(scValToNative(sim.result.retval));
evidence.finishedAt = new Date().toISOString();

writeFileSync(outPath, JSON.stringify(evidence, null, 2) + "\n");
console.log(`Evidence written to ${outPath}`);
