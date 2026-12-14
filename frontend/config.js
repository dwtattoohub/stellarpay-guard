// StellarPay Guard — testnet configuration.
// Filled in after the real testnet deploy (see ../docs/evidence.md).
// Testnet only: no real funds, ever, in this demo.
window.STELLARPAY_CONFIG = {
  network: "testnet",
  networkPassphrase: "Test SDF Network ; September 2015",
  rpcUrl: "https://soroban-testnet.stellar.org",
  horizonUrl: "https://horizon-testnet.stellar.org",
  // Native XLM Stellar Asset Contract on testnet
  // (verified: `stellar contract id asset --asset native --network testnet`)
  nativeToken: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  contractId: "CAU2IDQDC5JLJYKW6XKK4IUUIZZSXZJGUF3ZXBX5CX3WXD7REG2KP5GA",
  // Public key used only as the source account for read-only simulations.
  readOnlySource: "GDPZBHDFY5UGH76JJGPNYLTKLSB7MZXMYJ6V7P6GV2HS2NNCXEMLB5DK",
  explorerContractUrl: "https://stellar.expert/explorer/testnet/contract/CAU2IDQDC5JLJYKW6XKK4IUUIZZSXZJGUF3ZXBX5CX3WXD7REG2KP5GA",
};
