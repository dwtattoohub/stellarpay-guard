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
const short = (a) => (a ? `${String(a).slice(0, 6)}…${String(a).slice(-6)}` : "—");
const fmtDate = (ts) =>
  Number(ts) > 0 ? new Date(Number(ts) * 1000).toLocaleString() : "—";
function stroopsToXlm(v) {
  const n = BigInt(v);
  const whole = n / 10_000_000n;
  const frac = String(n % 10_000_000n).padStart(7, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : String(whole);
}
function xlmToStroops(xlm) {
  const [whole, frac = ""] = String(xlm).trim().split(".");
  if (!/^\d+$/.test(whole || "0") || !/^\d{0,7}$/.test(frac)) {
    throw new Error("Amount must be a positive XLM value with at most 7 decimals.");
  }
  const v = BigInt(whole || "0") * 10_000_000n + BigInt((frac + "0000000").slice(0, 7) || "0");
  if (v <= 0n) throw new Error("Amount must be greater than zero.");
  return v;
}
function assertAddress(a, label) {
  if (!/^G[A-Z2-7]{55}$/.test(a)) throw new Error(`${label} must be a valid G… Stellar address.`);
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

const u64 = (n) => nativeToScVal(BigInt(n), { type: "u64" });
const addr = (a) => nativeToScVal(a, { type: "address" });

function statusName(inv) {
  const s = inv.status;
  if (typeof s === "string") return s;
  if (Array.isArray(s)) return s[0];
  return Object.keys(s ?? {})[0] ?? "Unknown";
}

function renderInvoice(inv) {
  const status = statusName(inv);
  const isNative = String(inv.token) === cfg.nativeToken;
  const amount = isNative ? `${stroopsToXlm(inv.amount)} XLM` : `${inv.amount} (token units)`;
  const share = `${location.origin}${location.pathname}?invoice=${inv.id}`;
  $("lookup-out").innerHTML = "";
  const card = document.createElement("div");
  card.className = "invoice-card";
  card.innerHTML = `
    <p><span class="pill pill-${status.toLowerCase()}">${status}</span>
       <strong>Invoice #${inv.id} — ${amount}</strong></p>
    <dl class="invoice-grid">
      <div><dt>Payee (fixed)</dt><dd title="${inv.payee}">${short(inv.payee)}</dd></div>
      <div><dt>Expected payer</dt><dd>${inv.expected_payer ? short(inv.expected_payer) : "anyone"}</dd></div>
      <div><dt>Paid by</dt><dd>${inv.payer ? short(inv.payer) : "—"}</dd></div>
      <div><dt>Token</dt><dd>${isNative ? "Native XLM (SAC)" : short(inv.token)}</dd></div>
      <div><dt>Memo</dt><dd></dd></div>
      <div><dt>Created</dt><dd>${fmtDate(inv.created_at)}</dd></div>
      <div><dt>Due</dt><dd>${fmtDate(inv.due_at)}</dd></div>
      <div><dt>Paid at</dt><dd>${fmtDate(inv.paid_at)}</dd></div>
    </dl>
    <p class="trust">✓ Amount and destination are read from the contract — paying
    this invoice cannot send a different amount or pay someone else.</p>`;
  card.querySelectorAll("dd")[4].textContent = inv.memo ?? "";
  const copy = document.createElement("button");
  copy.type = "button";
  copy.textContent = "Copy shareable invoice link";
  copy.addEventListener("click", async () => {
    await navigator.clipboard.writeText(share);
    copy.textContent = "Link copied ✓";
  });
  card.appendChild(copy);
  const raw = document.createElement("details");
  raw.innerHTML = "<summary>Raw on-chain invoice (JSON)</summary>";
  const pre = document.createElement("pre");
  pre.textContent = JSON.stringify(inv, (_, v) => (typeof v === "bigint" ? String(v) : v), 2);
  raw.appendChild(pre);
  card.appendChild(raw);
  $("lookup-out").appendChild(card);
  $("pay-id").value = inv.id;
  $("cancel-id").value = inv.id;
  const ext = $("extend-id");
  if (ext) ext.value = inv.id;
}

async function lookup(id) {
  show("lookup-out", "Loading from testnet…");
  const inv = await simulateRead("get_invoice", [u64(id)]);
  renderInvoice(inv);
  if (walletAddress) {
    const ok = await simulateRead("is_payable", [u64(id), addr(walletAddress)]);
    show("wallet-out", `Connected: ${walletAddress} — invoice #${id} payable by you: ${ok ? "yes ✓" : "no"}`);
  }
  return inv;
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
  try {
    await lookup($("lookup-id").value);
  } catch (e) {
    show("lookup-out", `Error: ${e.message}`);
  }
});

$("recent-btn")?.addEventListener("click", async () => {
  show("recent-out", "Loading…");
  try {
    const count = Number(await simulateRead("invoice_count"));
    const start = Math.max(1, count - 9);
    const list = await simulateRead("get_invoices", [u64(start), nativeToScVal(10, { type: "u32" })]);
    show(
      "recent-out",
      list
        .map((i) => `#${i.id} ${statusName(i)} — ${stroopsToXlm(i.amount)} XLM — ${i.memo}`)
        .join("\n") || "No invoices yet.",
    );
  } catch (e) {
    show("recent-out", `Error: ${e.message}`);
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
    show(
      "action-out",
      `Transaction ${sent.hash}: ${result.status}\nhttps://stellar.expert/explorer/testnet/tx/${sent.hash}`,
    );
    await refreshMeta();
  } catch (e) {
    show("action-out", `Error: ${e.message}\n\n${cliFallback(method, cliArgsText)}`);
  }
}

$("create-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  try {
    const amount = xlmToStroops($("create-amount").value);
    const expectedPayer = $("create-payer").value.trim();
    if (expectedPayer) assertAddress(expectedPayer, "Expected payer");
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
        u64(dueAt),
      ],
      cli,
    );
  } catch (e) {
    show("action-out", `Error: ${e.message}`);
  }
});

$("pay-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const id = BigInt($("pay-id").value);
  await invokeWrite(
    "pay_invoice",
    [addr(walletAddress ?? cfg.readOnlySource), u64(id)],
    `--payer <your-G-address> --id ${id}`,
  );
});

$("cancel-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const id = BigInt($("cancel-id").value);
  await invokeWrite(
    "cancel_invoice",
    [addr(walletAddress ?? cfg.readOnlySource), u64(id)],
    `--payee <your-G-address> --id ${id}`,
  );
});

$("extend-form")?.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const id = BigInt($("extend-id").value);
  const newDue = BigInt(Math.floor(Date.now() / 1000) + Number($("extend-days").value) * 86400);
  await invokeWrite(
    "extend_due_date",
    [addr(walletAddress ?? cfg.readOnlySource), u64(id), u64(newDue)],
    `--payee <your-G-address> --id ${id} --new-due-at ${newDue}`,
  );
});

// Shareable invoice link: ?invoice=<id> pre-fills and loads the invoice.
const sharedInvoice = new URLSearchParams(location.search).get("invoice");
if (sharedInvoice) {
  $("lookup-id").value = sharedInvoice;
  $("pay-id").value = sharedInvoice;
  lookup(sharedInvoice).catch((e) => show("lookup-out", `Error: ${e.message}`));
}

refreshMeta();
