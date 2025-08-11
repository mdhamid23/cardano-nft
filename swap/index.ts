import { BlockfrostPluts } from "@harmoniclabs/blockfrost-pluts";
import {
  Address,
  Constr,
  DataConstr,
  dataToCbor,
  isProtocolParameters,
  jsonToMetadata,
  pByteString,
  pInt,
  TxMetadata,
  Value,
} from "@harmoniclabs/plu-ts";
import {
  BlockfrostProvider,
  IWallet,
  MeshWallet,
  resolvePaymentKeyHash,
  Transaction,
  UTxO as MeshUTxO,
  Asset,
  deserializeAddress,
} from "@meshsdk/core";

import {
  compile,
  passert,
  pfn,
  PScriptContext,
  unit,
  Credential,
  Hash28,
  Script,
  ScriptType,
  TxBuilder,
  UTxO,
  dataFromCbor,
  Hash32,
} from "@harmoniclabs/plu-ts";
import * as Data from "@harmoniclabs/plu-ts";
import { fromHex } from "@harmoniclabs/uint8array-utils";
// import { swapScriptAddress } from "./swap-contract-copy";

const networkId = 0;

import { DataB, DataI } from "@harmoniclabs/plu-ts";
import { scriptAddress, swapValidator, swapValidator2 } from "./swap-contract";

// import { fromHex } from "@harmoniclabs/uint8array-utils";

const createSwapDatum = (
  fromToken: string,
  toToken: string,
  amount: bigint
) => {
  return new DataConstr(0, [
    new DataB(fromHex(fromToken)),
    new DataB(fromHex(toToken)),
    new DataI(amount),
  ]);
};

function toPlutsValue(units: Asset[]): Value {
  return units
    .map(({ unit, quantity }): Value => {
      if (unit.length === 0 || unit === "lovelace") {
        return Value.lovelaces(BigInt(quantity));
      }
      const policy = new Hash28(unit.slice(0, 56));
      const assetName = fromHex(unit.slice(56));
      return new Value([
        {
          policy,
          assets: [
            {
              name: assetName,
              quantity: BigInt(quantity),
            },
          ],
        },
      ]);
    })
    .reduce((a, b) => Value.add(a, b));
}

function toPlutsUtxo(u: MeshUTxO): UTxO {
  return new UTxO({
    utxoRef: {
      id: u.input.txHash,
      index: u.input.outputIndex,
    },
    resolved: {
      address: Address.fromString(u.output.address),
      value: toPlutsValue(u.output.amount),
      datum:
        u.output.plutusData !== undefined
          ? dataFromCbor(u.output.plutusData)
          : u.output.dataHash !== undefined
          ? new Hash32(u.output.dataHash)
          : undefined,
      refScript: undefined, // ✅ Set this when needed
    },
  });
}

const MIN_TOKEN_OUTPUT_ADA = 1_500_000n; // adjust as needed
const BLOCKFROST_API_KEY = "preprod1HoQffOJRmGBGpHJhKPgi2bNMMoR24CC";
const blockfrost = new BlockfrostPluts({ projectId: BLOCKFROST_API_KEY });

// const scriptAddress = Address.fromString(
//   "addr_test1wzmw6w79wzt9d0wcwa5q2vymldh5a23uk8sxqwqlt87j6eggcrn3j"
// );
// const paymentCredHash = scriptAddress.paymentCreds.hash;
// if (!paymentCredHash) {
//   throw new Error("Could not extract payment credential from script address");
// }
const policyId = scriptAddress.paymentCreds.hash; // 28-byte policy ID
const policyIdStr = policyId.toString();
const paymentCredHash = scriptAddress.paymentCreds.hash;

function parseAssetUnit(unit: string): {
  policyId: string;
  assetName: Uint8Array;
} {
  const policyId = unit.slice(0, 56);
  const assetNameHex = unit.slice(56); // hex encoded asset name
  return {
    policyId,
    assetName: fromHex(assetNameHex),
  };
}

export async function swapToken({
  wallet,
  fromToken,
  toToken,
  fromAmount,
  expectedToAmount,
  liquidityUtxo, // This UTXO should have `refScript` attached from the findLiquidityUtxo function
  recipientAddress,
  datumCbor,
  redeemerCbor,
}: {
  wallet: MeshWallet;
  fromToken: string;
  toToken: string;
  fromAmount: bigint;
  expectedToAmount: bigint;
  liquidityUtxo: UTxO;
  recipientAddress: string;
  datumCbor: string;
  redeemerCbor: string;
}): Promise<string> {
  // 1. Get user's address and UTxOs
  const userAddressStr = await wallet.getChangeAddress();
  const userAddress = Address.fromString(userAddressStr);
  const walletUtxos = (await wallet.getUtxos()).map(toPlutsUtxo);

  // 2. Find a UTxO for funding the transaction and providing collateral
  const fundingUtxo = walletUtxos.find(
    (u) =>
      u.resolved.value.lovelaces > 5_000_000n && u.resolved.datum === undefined
  );
  if (!fundingUtxo) {
    throw new Error(
      "Could not find a suitable funding UTxO in the wallet. Need at least 5 ADA."
    );
  }

  // 3. Get the latest blockchain parameters
  const parameters = await blockfrost.epochsLatestParameters();
  const builder = new TxBuilder(parameters);

  // 4. Prepare script-related data
  const swapDatum = dataFromCbor(datumCbor);
  const swapRedeemer = dataFromCbor(redeemerCbor);
  const parsedTo = parseAssetUnit(toToken);

  // 5. Define the transaction inputs
  // This is the critical part that fixes the error.
  const inputs = [
    // Input #1: The UTXO from the smart contract
    {
      utxo: liquidityUtxo,
      datum: swapDatum,
      redeemer: swapRedeemer,
      // Explicitly provide the script source for this input
      script: {
        script: swapValidator2,
        version: "V2" as const, // IMPORTANT: Make sure this matches your script's Plutus version ("V1", "V2", or "V3")
      },
    },
    // Input #2: The funding UTXO from the user's wallet
    {
      utxo: fundingUtxo,
    },
  ];

  // 6. Build the transaction synchronously
  const tx = builder.buildSync({
    inputs,
    collaterals: [fundingUtxo], // Collateral is required when spending from a script
    changeAddress: userAddress,
    outputs: [
      {
        address: Address.fromString(recipientAddress), // Send the swapped tokens to the recipient
        value: Value.add(
          Value.lovelaces(2_000_000n), // Minimum ADA for an output with a native token
          Value.singleAsset(
            new Hash28(parsedTo.policyId),
            Buffer.from(parsedTo.assetName),
            expectedToAmount
          )
        ),
      },
      // The builder will automatically add a change output for the remaining funds
    ],
  });

  // 7. Sign and submit the transaction
  console.log("Transaction built. Awaiting signature...");
  const signed = await wallet.signTx(tx.toCbor().toString());
  console.log("Transaction signed. Submitting...");
  const txHash = await wallet.submitTx(signed);

  return txHash;
}

async function findLiquidityUtxo(fromToken: string): Promise<UTxO | undefined> {
  const provider = new BlockfrostProvider(BLOCKFROST_API_KEY);
  const utxos = await provider.fetchAddressUTxOs(scriptAddress.toString());

  console.log("🔍 Total UTxOs at script address:", utxos.length);

  for (const utxo of utxos) {
    const hasToken = utxo.output.amount.some((a) => a.unit === fromToken);
    const hasDatum =
      utxo.output.plutusData !== undefined ||
      utxo.output.dataHash !== undefined;

    // ... (console logs)

    if (hasToken && hasDatum) {
      const datum =
        utxo.output.plutusData !== undefined
          ? dataFromCbor(utxo.output.plutusData)
          : new Hash32(utxo.output.dataHash!);

      console.log("✅ Found matching liquidity UTxO");

      // ✅ --- FIX IS HERE ---
      // When creating the UTxO object, add the validator script to the `refScript` property.
      // This explicitly tells any consumer of this object which script it belongs to.
      return new UTxO({
        utxoRef: {
          id: utxo.input.txHash,
          index: utxo.input.outputIndex,
        },
        resolved: {
          address: Address.fromString(utxo.output.address),
          value: toPlutsValue(utxo.output.amount),
          datum,
          refScript: swapValidator2, // Attach the script here!
        },
      });
    }
  }

  console.log("❌ No valid liquidity UTxO found with both token and datum");
  // This error was incorrect, let's fix it too.
  throw new Error("No valid liquidity UTxO found for the specified token.");
}

const main = async () => {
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
  const address = await wallet.getChangeAddress();

  const fromToken =
    "d18b0b8c52f49ed7ed2c00eb770469d3ec7a3cafdaad2ec7ac31a04858595a";
  const toToken =
    "d18b0b8c52f49ed7ed2c00eb770469d3ec7a3cafdaad2ec7ac31a048504c54";
  const liquidityUtxo = await findLiquidityUtxo(toToken);
  console.log("Liquidity UTxO:", liquidityUtxo);
  const fromAmount = 100n;
  const expectedToAmount = 100n;
  const datum = new DataConstr(0, [
    new DataB(fromHex(fromToken)),
    new DataB(fromHex(toToken)),
    new DataI(fromAmount),
  ]);

  const redeemer = new DataConstr(0, [
    new DataB(fromHex(fromToken)), // not toToken
    new DataB(fromHex(toToken)),
    new DataI(fromAmount), // not expectedToAmount
  ]);

  if (!liquidityUtxo) {
    throw new Error("No liquidity UTxO found for the specified token");
  }
  //   console.log("Swap validator:", swapValidator2);
  const txHash = await swapToken({
    wallet,
    fromToken,
    toToken,
    fromAmount,
    expectedToAmount,
    liquidityUtxo, // must include swapDatum
    recipientAddress: await wallet.getChangeAddress(),
    datumCbor: dataToCbor(datum).toString(),
    redeemerCbor: dataToCbor(redeemer).toString(),
  });

  console.log("Transaction Hash:", txHash);
};

main().catch(console.error);
