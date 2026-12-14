// StellarPay Guard frontend — testnet only, no build step.
// Read path: Soroban RPC simulation (no wallet needed).
// Write path: Freighter wallet signing; if unavailable, the exact Stellar
// CLI command is shown so the same call can be run from a terminal.
import * as StellarSdk from "https://cdn.jsdelivr.net/npm/@stellar/stellar-sdk@17/+esm";

const cfg = window.STELLARPAY_CONFIG;
const { rpc, Contract, TransactionBuilder, BASE_FEE, nativeToScVal, scValToNative } = StellarSdk;
const server = new rpc.Server(cfg.rpcUrl);
const contract = new Contract(cfg.contractId);
let walletAddress = null;

const $ = (id) => document.getElementById(id);
const show = (id, value) => {
  $(id).textContent = typeof value === "string" ? value : JSON.stringify(value, null, 2);
};

function xlmToStroops(xlm) {
  const [whole, frac = ""] = String(xlm).trim().split(".");
  return BigInt(whole || "0") * 10_000_000n + BigInt((frac + "0000000").slice(0, 7) || "0");
}

async function simulateRead(method, args = []) {
  const account = await server.getAccount(cfg.readOnlySource);
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: cfg.networkPassphrase,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim)) {
    throw new Error(`Simulation failed: ${JSON.stringify(sim.error ?? sim)}`);
  }
  return scValToNative(sim.result.retval);
}

async function refreshMeta() {
  $("contract-id").textContent = cfg.contractId;
  if (cfg.explorerContractUrl) {
    $("explorer-link").innerHTML =
      `<a href="${cfg.explorerContractUrl}" target="_blank" rel="noopener">View contract on Stellar Expert (testnet)</a>`;
  }
  try {
    $("contract-version").textContent = await simulateRead("version");
    $("invoice-count").textContent = String(await simulateRead("invoice_count"));
  } catch (e) {
    $("contract-version").textContent = `unavailable (${e.message})`;
  }
}

$("lookup-btn").addEventListener("click", async () => {
  const id = BigInt($("lookup-id").value);
  show("lookup-out", "Loading…");
  try {
    const inv = await simulateRead("get_invoice", [nativeToScVal(id, { type: "u64" })]);
    show("lookup-out", inv);
  } catch (e) {
    show("lookup-out", `Error: ${e.message}`);
  }
});

async function connectWallet() {
  const freighter = await import("https://cdn.jsdelivr.net/npm/@stellar/freighter-api@6/+esm");
  const connected = await freighter.isConnected();
  if (!connected?.isConnected) throw new Error("Freighter extension not detected.");
  const access = await freighter.requestAccess();
  if (access?.error) throw new Error(access.error.message ?? "Access denied.");
  walletAddress = access.address;
  return freighter;
}

$("connect-btn").addEventListener("click", async () => {
  try {
    await connectWallet();
    show("wallet-out", `Connected (make sure Freighter is on testnet): ${walletAddress}`);
  } catch (e) {
    show("wallet-out", `Wallet unavailable: ${e.message} Use the CLI commands shown after each action instead.`);
  }
});

function cliFallback(method, argsText) {
  return [
    "Run it with the Stellar CLI instead (testnet):",
    "",
    `stellar contract invoke --id ${cfg.contractId} --network testnet --source-account <your-identity> -- ${method} ${argsText}`,
  ].join("\n");
}

async function invokeWrite(method, args, cliArgsText) {
  if (!walletAddress) {
    show("action-out", cliFallback(method, cliArgsText));
    return;
  }
  try {
    const freighter = await import("https://cdn.jsdelivr.net/npm/@stellar/freighter-api@6/+esm");
    const account = await server.getAccount(walletAddress);
    const tx = new TransactionBuilder(account, {
      fee: BASE_FEE,
      networkPassphrase: cfg.networkPassphrase,
    })
      .addOperation(contract.call(method, ...args))
      .setTimeout(60)
      .build();
    const prepared = await server.prepareTransaction(tx);
    const signed = await freighter.signTransaction(prepared.toXDR(), {
      networkPassphrase: cfg.networkPassphrase,
      address: walletAddress,
    });
    if (signed?.error) throw new Error(signed.error.message ?? "Signing rejected.");
    const signedXdr = signed.signedTxXdr ?? signed;
    const sent = await server.sendTransaction(
      StellarSdk.TransactionBuilder.fromXDR(signedXdr, cfg.networkPassphrase),
    );
    show("action-out", `Submitted: ${sent.hash}\nWaiting for confirmation…`);
    let result = await server.getTransaction(sent.hash);
    while (result.status === "NOT_FOUND") {
      await new Promise((r) => setTimeout(r, 2000));
      result = await server.getTransaction(sent.hash);
    }
    show("action-out", `Transaction ${sent.hash}: ${result.status}`);
    await // Shareable invoice link: ?invoice=<id> pre-fills and loads the invoice.
const sharedInvoice = new URLSearchParams(location.search).get("invoice");
if (sharedInvoice) {
  $("lookup-id").value = sharedInvoice;
  $("pay-id").value = sharedInvoice;
  $("lookup-btn").click();
}

refreshMeta();
  } catch (e) {
    show("action-out", `Error: ${e.message}\n\n${cliFallback(method, cliArgsText)}`);
  }
}

const addr = (a) => nativeToScVal(a, { type: "address" });

$("create-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const amount = xlmToStroops($("create-amount").value);
  const expectedPayer = $("create-payer").value.trim();
  const memo = $("create-memo").value;
  const dueAt = BigInt(Math.floor(Date.now() / 1000) + Number($("create-days").value) * 86400);
  const cli = `--payee <your-G-address> ${expectedPayer ? `--expected-payer ${expectedPayer}` : ""} --token ${cfg.nativeToken} --amount ${amount} --memo "${memo}" --due-at ${dueAt}`;
  await invokeWrite(
    "create_invoice",
    [
      addr(walletAddress ?? cfg.readOnlySource),
      expectedPayer ? addr(expectedPayer) : nativeToScVal(null),
      addr(cfg.nativeToken),
      nativeToScVal(amount, { type: "i128" }),
      nativeToScVal(memo, { type: "string" }),
      nativeToScVal(dueAt, { type: "u64" }),
    ],
    cli,
  );
});

$("pay-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const id = BigInt($("pay-id").value);
  await invokeWrite(
    "pay_invoice",
    [addr(walletAddress ?? cfg.readOnlySource), nativeToScVal(id, { type: "u64" })],
    `--payer <your-G-address> --id ${id}`,
  );
});

$("cancel-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const id = BigInt($("cancel-id").value);
  await invokeWrite(
    "cancel_invoice",
    [addr(walletAddress ?? cfg.readOnlySource), nativeToScVal(id, { type: "u64" })],
    `--payee <your-G-address> --id ${id}`,
  );
});

// Shareable invoice link: ?invoice=<id> pre-fills and loads the invoice.
const sharedInvoice = new URLSearchParams(location.search).get("invoice");
if (sharedInvoice) {
  $("lookup-id").value = sharedInvoice;
  $("pay-id").value = sharedInvoice;
  $("lookup-btn").click();
}

refreshMeta();
