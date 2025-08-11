// deps:
//   npm i @harmoniclabs/plu-ts @meshsdk/core
import {
  Address as PlutusAddress,
  Constr,
  Data,
  dataToCbor,
  DataB,
  DataI,
  DataConstr,
  dataFromCbor,
} from "@harmoniclabs/plu-ts";
import {
  IWallet,
  Transaction,
  Asset,
  MeshWallet,
  BlockfrostProvider,
  PlutusScript,
  resolvePlutusScriptAddress,
  UTxO,
} from "@meshsdk/core";
import { readFileSync } from "fs";
const BLOCKFROST_API_KEY = "preprod1HoQffOJRmGBGpHJhKPgi2bNMMoR24CC";
/**
 * Helper: unit string from policyId + assetNameHex (no "0x")
 */
const unit = (policyIdHex: string, nameHex: string) => policyIdHex + nameHex;

/**
 * Aiken SwapDatum encoder (matches your on-chain record layout)
 * type SwapDatum = {
 *   tokenA_policy: ByteArray
 *   tokenA_name:   ByteArray
 *   amountA:       Int
 *   tokenB_policy: ByteArray
 *   tokenB_name:   ByteArray
 *   amountB:       Int
 *   seller:        Address
 * }
 */
export function buildSwapDatum(args: {
  tokenA_policy: string; // hex (56 chars) – policy id without 0x
  tokenA_name: string; // hex asset name (can be empty "")
  amountA: bigint;

  tokenB_policy: string; // hex
  tokenB_name: string; // hex
  amountB: bigint;

  sellerBech32: string; // addr_test1... or addr1...
}) {
  const sellerAddr = PlutusAddress.fromString(args.sellerBech32);
  const sellerData = PlutusAddress.fromString(args.sellerBech32).toData(); // Data (Constr)

  const datum = new DataConstr(0, [
    new DataB(Buffer.from(args.tokenA_policy, "hex")),
    new DataB(Buffer.from(args.tokenA_name, "hex")),
    new DataI(args.amountA),

    new DataB(Buffer.from(args.tokenB_policy, "hex")),
    new DataB(Buffer.from(args.tokenB_name, "hex")),
    new DataI(args.amountB),

    sellerData, // already a Data value
  ]);

  const cbor = dataToCbor(datum);
  const cborHex = cbor.toString(); // ✅ hex string (no 0x)
  // alternatively: const cborHex = Buffer.from(cbor.toBuffer()).toString("hex");

  return { datum, cborHex };
}

/**
 * Lock value at script with INLINE datum (Plutus V3)
 * - Attaches your V3 script
 * - Sends lovelace + arbitrary tokens (e.g., tokenA) to the script address
 * - Uses inline datum built by `buildSwapDatum`
 */
export async function lockAtSwapScript(params: {
  wallet: IWallet;
  scriptAddress: string; // bech32 for the script (testnet/mainnet)
  plutusScript: PlutusScript; // from your plutus.json
  swapDatumCborHex: string; // buildSwapDatum(...).cborHex
  lovelace?: string | number; // optional extra ADA; Mesh auto-min-UTxO if omitted
  tokens?: Array<{ policyId: string; nameHex: string; qty: string | number }>;
}) {
  const {
    wallet,
    scriptAddress,
    plutusScript,
    swapDatumCborHex,
    lovelace = 2_000_000, // safe default; adjust if you’re also sending many tokens
    tokens = [],
  } = params;

  // Build the asset map for Mesh
  const assets: Asset[] = [];

  if (Number(lovelace) > 0) {
    assets.push({ unit: "lovelace", quantity: String(lovelace) });
  }

  for (const t of tokens) {
    assets.push({
      unit: unit(t.policyId, t.nameHex),
      quantity: String(t.qty),
    });
  }

  // Build & submit tx
  const tx = new Transaction({ initiator: wallet }).sendAssets(
    {
      address: scriptAddress,
      datum: { value: swapDatumCborHex, inline: true }, // INLINE datum
    },
    assets
  );

  const unsigned = await tx.build(); // fetches protocol params via provider set in wallet
  const signed = await wallet.signTx(unsigned, true);
  const txHash = await wallet.submitTx(signed);

  return txHash;
}

async function verifyLock(
  scriptAddress: string,
  txHash: string,
  provider: BlockfrostProvider
) {
  const utxos = await provider.fetchAddressUTxOs(scriptAddress);
  const hit = utxos.find((u) => u.input.txHash === txHash);
  if (!hit) {
    console.log("UTxO not found yet (index lag). Try again in a few seconds.");
    return;
  }

  console.log("Assets:", hit.output.amount);

  const out = hit.output as any;
  //   const inlineHex =
  //     out.plutusData || // Mesh provider camelCase
  //     out.inline_datum || // raw Blockfrost snake_case (if you ever hit API directly)
  //     out.inlineDatum; // some libs use this

  //   if (inlineHex) {
  //     const datum = dataFromCbor(Buffer.from(inlineHex, "hex"));
  //     console.log("Inline datum decoded:", datum);
  //   } else if (out.dataHash) {
  //     console.log("Datum is by hash only (not inline):", out.dataHash);
  //   } else {
  //     console.log("No datum on output (unexpected for this flow).");
  const inlineHex = out.plutusData || out.inline_datum || out.inlineDatum;
  const parsed = decodeSwapDatumFromPlutusDataHex(inlineHex);
}

// import {
//   dataFromCbor,
//   DataB,
//   DataConstr,
//   DataI,
//   Address as PlutusAddress,
// } from "@harmoniclabs/plu-ts";

const hexOfDataB = (d: DataB) =>
  Buffer.from(d.bytes.toBuffer()).toString("hex");

export function decodeSwapDatumFromPlutusDataHex(inlineHex: string) {
  // 1) first decode
  let data = dataFromCbor(Buffer.from(inlineHex, "hex"));

  // 2) unwrap “bytes-of-CBOR” case
  if (data instanceof DataB) {
    data = dataFromCbor(data.bytes.toBuffer());
  }

  if (!(data instanceof DataConstr)) {
    throw new Error("Unexpected datum shape (expected Constr).");
  }

  const f = data.fields;
  const tokenA_policy = hexOfDataB(f[0] as DataB);
  const tokenA_name = hexOfDataB(f[1] as DataB);
  const amountA = (f[2] as DataI).int;

  const tokenB_policy = hexOfDataB(f[3] as DataB);
  const tokenB_name = hexOfDataB(f[4] as DataB);
  const amountB = (f[5] as DataI).int;

  const sellerAddr = PlutusAddress.fromData(f[6]);
  const sellerBech32 = sellerAddr.toString();

  // optional: log
  console.log({
    tokenA_policy,
    tokenA_name,
    amountA: amountA.toString(),
    tokenB_policy,
    tokenB_name,
    amountB: amountB.toString(),
    sellerBech32,
  });

  return {
    tokenA_policy,
    tokenA_name,
    amountA,
    tokenB_policy,
    tokenB_name,
    amountB,
    sellerBech32,
  };
}

async function main() {
  const blockchainProvider = new BlockfrostProvider(BLOCKFROST_API_KEY);
  const privateKey =
    "xprv1wzwkwpt962vr5pqpn4xt3a2mlahchynztp7ckg0xrdkv4kg5qdtrtrlas4820psvxdpskdrsld9dekzsv2ju4lejwr9xjsuncasyy9m77k0dxc52aalrrj55rwwhq92kjws34za2ajm42k9qwqfzz6093g65s47x";

  const wallet = new MeshWallet({
    networkId: 0, // 0: testnet, 1: mainnet
    fetcher: blockchainProvider,
    submitter: blockchainProvider,
    key: {
      type: "root",
      bech32: privateKey as string,
    },
  });

  const funderAddress = await wallet.getChangeAddress();
  console.log("Funder address:", funderAddress);
  console.log("balance...", await wallet.getBalance());
  // 1) make the datum
  const { cborHex } = buildSwapDatum({
    tokenA_policy: "d18b0b8c52f49ed7ed2c00eb770469d3ec7a3cafdaad2ec7ac31a048",
    tokenA_name: "58595a", // "XYZ" => 58595a (example); empty: ""
    amountA: 777n,

    tokenB_policy: "d18b0b8c52f49ed7ed2c00eb770469d3ec7a3cafdaad2ec7ac31a048",
    tokenB_name: "504c54", // "PLT"
    amountB: 888n, // e.g., 2.5M lovelace worth of tokenB off-chain

    sellerBech32: funderAddress,
  });

  const SCRIPT_CBOR = JSON.parse(
    readFileSync("./../ak/swap_validator/plutus.json", "utf8")
  );
  const validatorScript = SCRIPT_CBOR.validators.find((v) =>
    v.title.includes("spend")
  );
  //   console.log("Validator script found:", validatorScript);
  const plutusScript: PlutusScript = {
    version: "V3", // ✅ this is important
    code: validatorScript.compiledCode,
  };
  const networkId = 0; // 0 = testnet, 1 = mainnet

  const scriptAddress = resolvePlutusScriptAddress(plutusScript, networkId);
  console.log("Script address:", scriptAddress);
  // 2) lock at script (send tokenA + ADA to the script with that inline datum)
  const txHash = await lockAtSwapScript({
    wallet, // your MeshWallet / CIP-30 wallet
    scriptAddress, // derived from your plutus.json entry (V3)
    plutusScript, // { version: "V3", code: "...compiledCode..." }
    swapDatumCborHex: cborHex,
    lovelace: 20_000_000, // ADA with the output (min-UTxO)
    tokens: [
      {
        policyId: "d18b0b8c52f49ed7ed2c00eb770469d3ec7a3cafdaad2ec7ac31a048",
        nameHex: "58595a", // tokenA name hex
        qty: "777", // matches amountA in datum (typical pattern)
      },
    ],
  });

  console.log("Locked at script. Tx:", txHash);
}

async function getLiquidity() {
  const provider = new BlockfrostProvider(BLOCKFROST_API_KEY);
  const SCRIPT_CBOR = JSON.parse(
    readFileSync("./../ak/swap_validator/plutus.json", "utf8")
  );
  const validatorScript = SCRIPT_CBOR.validators.find((v) =>
    v.title.includes("spend")
  );
  //   console.log("Validator script found:", validatorScript);
  const plutusScript: PlutusScript = {
    version: "V3", // ✅ this is important
    code: validatorScript.compiledCode,
  };
  const networkId = 0; // 0 = testnet, 1 = mainnet

  const scriptAddress = resolvePlutusScriptAddress(plutusScript, networkId);
  const utxossss = await provider.fetchAddressUTxOs(scriptAddress);
  console.log(JSON.stringify(utxossss, null, 2));
  //   console.log("Script UTxOs:", scriptUtxos);
  const scriptUtxos: UTxO[] = await provider.fetchAddressUTxOs(scriptAddress);
  //   console.log("UTxOs at script address:");
  //   for (const utxo of scriptUtxos) {
  //     for (const amt of utxo.output.amount) {
  //       console.log(`unit: ${amt.unit} qty ${amt.quantity}`);
  //     }
  //   }
  //   console.log(JSON.stringify(utxossss, null, 2));
}

async function verify() {
  const provider = new BlockfrostProvider(BLOCKFROST_API_KEY);
  const SCRIPT_CBOR = JSON.parse(
    readFileSync("./../ak/swap_validator/plutus.json", "utf8")
  );
  const validatorScript = SCRIPT_CBOR.validators.find((v) =>
    v.title.includes("spend")
  );
  //   console.log("Validator script found:", validatorScript);
  const plutusScript: PlutusScript = {
    version: "V3", // ✅ this is important
    code: validatorScript.compiledCode,
  };
  const networkId = 0; // 0 = testnet, 1 = mainnet

  const scriptAddress = resolvePlutusScriptAddress(plutusScript, networkId);

  const tx = await verifyLock(
    scriptAddress,
    "e66a131277876090c3520d7864d1575fa56c6ff4c7e6ccd04c801c6033e040e9",
    provider
  );
}

// verify().catch(console.error);
// getLiquidity().catch(console.error);
main().catch(console.error);
