// deps: @harmoniclabs/plu-ts@0.9.0  @meshsdk/core@1.9.0-beta.1
import {
  dataFromCbor,
  DataB,
  DataConstr,
  DataI,
  Address as PlutusAddress,
  Data,
} from "@harmoniclabs/plu-ts";
import {
  IWallet,
  Transaction,
  BlockfrostProvider,
  PlutusScript,
  Asset,
  MeshWallet,
  resolvePlutusScriptAddress,
  resolveScriptHash,
  deserializeAddress,
  UTxO,
  scriptAddress,
} from "@meshsdk/core";
import { readFileSync } from "fs";

const BLOCKFROST_API_KEY = "preprod1HoQffOJRmGBGpHJhKPgi2bNMMoR24CC";
/** unit helper */

const hex = (u8: Uint8Array) => Buffer.from(u8).toString("hex");

export function decodeSwapDatumFromPlutusDataHexSafe(inlineHex: string) {
  if (!inlineHex || typeof inlineHex !== "string") {
    throw new Error("No inline datum hex provided");
  }

  // 1) First decode whatever we got
  let d: Data;
  try {
    d = dataFromCbor(Buffer.from(inlineHex, "hex"));
  } catch (e) {
    throw new Error(
      `Cannot CBOR-decode inline datum hex (len=${inlineHex.length}): ${String(
        e
      )}`
    );
  }

  // 2) Some providers wrap as DataB (bytes-of-CBOR). Unwrap once.
  if (d instanceof DataB) {
    try {
      d = dataFromCbor(d.bytes.toBuffer());
    } catch (e) {
      throw new Error(
        `Inline datum is bytes, but inner CBOR failed: ${String(e)}`
      );
    }
  }

  if (!(d instanceof DataConstr)) {
    throw new Error(
      `Unexpected datum top-level type: ${d.constructor.name} (expected DataConstr)`
    );
  }

  const f = d.fields;
  if (!Array.isArray(f) || f.length !== 7) {
    throw new Error(
      `Unexpected datum arity: got ${
        Array.isArray(f) ? f.length : "?"
      }, expected 7. ` +
        `Raw inline datum hex (first 80): ${inlineHex.slice(0, 80)}…`
    );
  }

  const f0 = f[0] as any,
    f1 = f[1] as any,
    f3 = f[3] as any,
    f4 = f[4] as any;
  if (!f0?.bytes || !f1?.bytes || !f3?.bytes || !f4?.bytes) {
    throw new Error(
      "Datum fields not in expected ByteString/DataB form for policies/names."
    );
  }

  const tokenA_policy = hex(f0.bytes.toBuffer());
  const tokenA_name = hex(f1.bytes.toBuffer());
  const amountA = (f[2] as DataI).int;

  const tokenB_policy = hex(f3.bytes.toBuffer());
  const tokenB_name = hex(f4.bytes.toBuffer());
  const amountB = (f[5] as DataI).int;

  // Address field (can be nested constrs)
  const sellerAddrData = f[6];
  let sellerBech32Guess: string;
  try {
    sellerBech32Guess = PlutusAddress.fromData(sellerAddrData).toString();
  } catch {
    throw new Error("Failed to decode seller Address from datum.");
  }

  return {
    tokenA_policy,
    tokenA_name,
    amountA,
    tokenB_policy,
    tokenB_name,
    amountB,
    sellerAddrData,
    sellerBech32Guess,
  };
}

async function findSwapUtxoWith7FieldDatum(
  provider: BlockfrostProvider,
  scriptAddress: string,
  expectTokenUnit?: string
) {
  const utxos = await provider.fetchAddressUTxOs(scriptAddress);
  const candidates: any = [];

  for (const u of utxos) {
    const out: any = u.output;
    const inlineHex = out.plutusData || out.inline_datum || out.inlineDatum;
    if (!inlineHex) continue;

    try {
      // peek datum shape
      let d = dataFromCbor(Buffer.from(inlineHex, "hex"));
      if (d instanceof DataB) d = dataFromCbor(d.bytes.toBuffer());

      if (d instanceof DataConstr && Array.isArray(d.fields)) {
        const arity = d.fields.length;
        // optional: also require the tokenA unit to be present in the output
        const hasExpectedUnit = expectTokenUnit
          ? out.amount.some((a: any) => a.unit === expectTokenUnit)
          : true;

        candidates.push({ u, arity, hasExpectedUnit, inlineHex });
      }
    } catch {
      // ignore bad decode
    }
  }

  // Log what we found
  for (const c of candidates) {
    console.log(
      `UTxO ${c.u.input.txHash}#${c.u.input.outputIndex} -> datum fields: ${c.arity}, hasExpectedUnit=${c.hasExpectedUnit}`
    );
  }

  // Prefer arity 7 + expected token, otherwise arity 7
  let chosen =
    candidates.find((c) => c.arity === 7 && c.hasExpectedUnit)?.u ??
    candidates.find((c) => c.arity === 7)?.u;

  return chosen ?? null;
}

/**
 * Spend the script UTxO to complete the swap.
 * - Pays tokenB to seller (from datum)
 * - Releases tokenA to buyer (initiator or given address)
 */
export async function spendSwapUTxO(params: {
  wallet: IWallet; // buyer wallet
  provider: BlockfrostProvider;
  plutusScript: PlutusScript; // { version: "V3", code: "..." }
  scriptAddress: string;
  txHash?: string;
  outputIndex?: number;
  buyerReceiveAddress?: string; // defaults to wallet change
  sellerPayoutBech32?: string; // override to preprod bech32 if needed
}) {
  const {
    wallet,
    provider,
    plutusScript,
    scriptAddress,
    txHash,
    outputIndex,
    buyerReceiveAddress = await wallet.getChangeAddress(),
    sellerPayoutBech32,
  } = params;

  // 1) locate script UTxO
  const utxos = await provider.fetchAddressUTxOs(scriptAddress);
  //   let scriptUtxo =
  //     txHash !== undefined
  //       ? utxos.find(
  //           (u) =>
  //             u.input.txHash === txHash &&
  //             (outputIndex == null || u.input.outputIndex === outputIndex)
  //         )
  //       : null;

  //   if (!scriptUtxo) {
  //     // safer fallback: pick UTxO that has datum + any nonzero token besides lovelace
  //     scriptUtxo =
  //       utxos.find(
  //         (u) =>
  //           ((u.output as any).plutusData ||
  //             (u.output as any).inline_datum ||
  //             (u.output as any).inlineDatum ||
  //             (u.output as any).dataHash) &&
  //           u.output.amount.some((a) => a.unit !== "lovelace")
  //       ) ?? utxos[0];
  //   }
  //   if (!scriptUtxo) throw new Error("No script UTxO found to spend");

  // instead of your current fallback picking utxos[0]
  const tokenAUnitGuess = undefined; // or set to d.tokenA_policy + d.tokenA_name if you know it
  const scriptUtxo =
    txHash != null
      ? (await provider.fetchAddressUTxOs(scriptAddress)).find(
          (u) =>
            u.input.txHash === txHash &&
            (outputIndex == null || u.input.outputIndex === outputIndex)
        )
      : await findSwapUtxoWith7FieldDatum(
          provider,
          scriptAddress,
          tokenAUnitGuess
        );

  if (!scriptUtxo)
    throw new Error("No script UTxO with 7-field SwapDatum found.");

  const out = scriptUtxo.output as any;

  // 2) get inline datum hex
  const inlineHex = out.plutusData || out.inline_datum || out.inlineDatum;
  if (!inlineHex) {
    throw new Error(`No inline datum on selected UTxO ${scriptUtxo.input.txHash}#${scriptUtxo.input.outputIndex}
Address: ${scriptUtxo.output.address}`);
  }

  console.log("Inline datum (first 20):", inlineHex.slice(0, 40));
  // 3) parse datum
  const d = decodeSwapDatumFromPlutusDataHexSafe(inlineHex);

  // 4) compute units/quantities (strings for Mesh)
  const tokenAUnit = d.tokenA_policy + d.tokenA_name;
  const tokenBUnit = d.tokenB_policy + d.tokenB_name;
  const amountA = d.amountA.toString();
  const amountB = d.amountB.toString();

  // 5) seller payout address (ensure preprod bech32)
  const sellerAddress = sellerPayoutBech32 ?? d.sellerBech32Guess;

  // 6) preflight: buyer wallet must have tokenB >= amountB
  {
    const bal = await wallet.getBalance();
    const haveB = BigInt(
      bal.find((a) => a.unit === tokenBUnit)?.quantity ?? "0"
    );
    if (haveB < BigInt(amountB)) {
      throw new Error(
        `Buyer lacks tokenB. Need ${amountB} of ${tokenBUnit}, have ${haveB}.`
      );
    }
  }

  // 7) build tx
  const tx = new Transaction({ initiator: wallet, fetcher: provider })
    .redeemValue({
      value: scriptUtxo,
      script: plutusScript, // V3
      redeemer: { data: { alternative: 0, fields: [] } }, // Unit (typed)
      // no datum here; input already has INLINE datum
    })
    .sendAssets({ address: sellerAddress }, [
      { unit: tokenBUnit, quantity: amountB } as Asset,
    ])
    .sendAssets({ address: buyerReceiveAddress }, [
      { unit: tokenAUnit, quantity: amountA } as Asset,
    ]);

  // 8) collateral (optional but often needed for Plutus spends)
  try {
    const walletUtxos = await wallet.getUtxos();
    const collateral = walletUtxos.find(
      (u) =>
        u.output.amount.length === 1 && u.output.amount[0].unit === "lovelace"
    );
    if (collateral) tx.setCollateral([collateral]);
  } catch {
    // ignore; some wallets auto-manage collateral
  }

  // 9) sign & submit
  const unsigned = await tx.build();
  const signed = await wallet.signTx(unsigned, true);
  const swapTxHash = await wallet.submitTx(signed);
  return swapTxHash;
}

async function main() {
  const provider = new BlockfrostProvider(BLOCKFROST_API_KEY);

  const wallet = new MeshWallet({
    networkId: 0, // preprod
    fetcher: provider,
    submitter: provider,
    key: {
      type: "root",
      bech32:
        "xprv1qqls0n4yck6n0n7pat4238lmuvx9rly3hehxg7y9xph6raku83ws04l6v7daxyq9dlycpr0dxwnpx9lfqfrnahtwwvh7z706z7jy5yjy0ahmxz4jj207es9z7xxslatezlydf79682d797e888hz66f2c5zs4uaz",
    },
  });

  console.log("buyer wallet address:", await wallet.getChangeAddress());

  // load Aiken blueprint
  const bp = JSON.parse(
    readFileSync("./../ak/swap_validator/plutus.json", "utf8")
  );
  const spendEntry = bp.validators.find((v: any) => v.title.includes("spend"));

  const plutusScript: PlutusScript = {
    version: "V3",
    code: spendEntry.compiledCode,
  };

  // derive address from THIS script (guarantees hash consistency)
  const scriptAddress = resolvePlutusScriptAddress(plutusScript, 0);
  console.log("script address:", scriptAddress);

  // (optional) sanity: confirm the address’ script hash matches what we’ll attach
  const addrHash = deserializeAddress(scriptAddress).scriptHash;
  console.log("address script hash:", addrHash);

  // the tx that created your script UTxO (from your earlier fund step)
  const txHash =
    "9364abe806b8f225381d5282a29168731235df6a1e9dd574754c5d458e38b262";
  // if the script tx had multiple outputs to the script, set outputIndex = 0/1/...
  const outputIndex = 0; // or omit if there was only one output

  // call the spend
  const swapTxHash = await spendSwapUTxO({
    wallet,
    provider,
    plutusScript,
    scriptAddress,
    txHash,
    outputIndex, // optional
    sellerPayoutBech32: await wallet.getChangeAddress(), // since seller==funder in your test
    buyerReceiveAddress: await wallet.getChangeAddress(),
  });

  console.log("Swap submitted:", swapTxHash);
}

async function test() {
  const blockchainProvider = new BlockfrostProvider(BLOCKFROST_API_KEY);
  const SCRIPT_CBOR = JSON.parse(
    readFileSync("./../ak/swap_validator/plutus.json", "utf8")
  );
  const spendEntry = SCRIPT_CBOR.validators.find((v: any) =>
    v.title.includes("spend")
  );

  const plutusScript: PlutusScript = {
    version: "V3",
    code: spendEntry.compiledCode, // hex CBOR from Aiken
  };

  // Hash implied by *this* script:
  const addr = resolvePlutusScriptAddress(plutusScript, 0); // preprod
  const scriptHashFromScript = deserializeAddress(addr).scriptHash;

  console.log("script hash from script object:", scriptHashFromScript);

  const scriptUtxo: UTxO[] = await blockchainProvider.fetchAddressUTxOs(addr);
  // suppose you fetched the script UTxO -> `scriptUtxo`
  const scriptHashFromUtxoAddr = deserializeAddress(
    scriptUtxo[0].output.address
  ).scriptHash;

  console.log("utxo addr hash:", scriptHashFromUtxoAddr);
  console.log("from script   :", scriptHashFromScript);

  if (scriptHashFromUtxoAddr !== scriptHashFromScript) {
    throw new Error(
      "Hash mismatch: cannot spend this UTxO with the current script."
    );
  }
}

main().catch(console.error);
// test().catch(console.error);
