import {
  Address,
  DataConstr,
  Value,
  dataToCbor,
  Constr,
  DataI,
} from "@harmoniclabs/plu-ts";
import {
  BlockfrostProvider,
  resolvePaymentKeyHash,
  Transaction,
  resolvePlutusScriptAddress,
  UTxO as MeshUTxO,
  MeshWallet,
  PlutusScript,
} from "@meshsdk/core";
import { UTxO } from "@meshsdk/core";

import { toHex } from "@harmoniclabs/uint8array-utils";
import { readFileSync } from "fs";
import { BlockfrostPluts } from "@harmoniclabs/blockfrost-pluts";

// ---------------------- CONFIG ---------------------
const networkId = 0; // 0 = testnet
const BF_API_KEY = "preprod1HoQffOJRmGBGpHJhKPgi2bNMMoR24CC";
// const blockfrost = new BlockfrostPluts({ projectId: BF_API_KEY });
const SCRIPT_CBOR = JSON.parse(
  readFileSync("./../ak/swap_validator/plutus.json", "utf8")
);
const validatorScript = SCRIPT_CBOR.validators.find((v) =>
  v.title.includes("spend")
);
console.log("Validator script found:", validatorScript);
const plutusScript: PlutusScript = {
  version: "V2", // ✅ this is important
  code: validatorScript.compiledCode,
};

const scriptAddress = resolvePlutusScriptAddress(plutusScript, networkId);
// "addr_test1wrwuwux3ar3mpl7emz9d7ue2l54efu3hc6a6quutlqmgelge0y993";
console.log("Script address:", scriptAddress);
//addr_test1wz90hyclpkqzfk0fvqjsre5mcj77u8p8xye58psld0gjvjqzlz4ea
// FROM and TO token info
const fromTokenUnit =
  "d18b0b8c52f49ed7ed2c00eb770469d3ec7a3cafdaad2ec7ac31a04858595a"; // string
const toTokenUnit =
  "d18b0b8c52f49ed7ed2c00eb770469d3ec7a3cafdaad2ec7ac31a048504c54"; // string
const expectedAmountToReceive = "10"; // string ADA or token amount
const amountToSwap = "5"; // string

// Customer private key
const CUSTOMER_PRIVATE_KEY =
  "xprv1qqls0n4yck6n0n7pat4238lmuvx9rly3hehxg7y9xph6raku83ws04l6v7daxyq9dlycpr0dxwnpx9lfqfrnahtwwvh7z706z7jy5yjy0ahmxz4jj207es9z7xxslatezlydf79682d797e888hz66f2c5zs4uaz";
const PLATFORM_PRIVATE_KEY =
  "xprv1wzwkwpt962vr5pqpn4xt3a2mlahchynztp7ckg0xrdkv4kg5qdtrtrlas4820psvxdpskdrsld9dekzsv2ju4lejwr9xjsuncasyy9m77k0dxc52aalrrj55rwwhq92kjws34za2ajm42k9qwqfzz6093g65s47x";

// --------------------- EXECUTION ---------------------

async function swapToken() {
  const provider = new BlockfrostProvider(BF_API_KEY);

  const customerWallet = new MeshWallet({
    fetcher: provider,
    submitter: provider,
    key: {
      type: "root",
      bech32: CUSTOMER_PRIVATE_KEY,
    },
    networkId,
  });

  const platformWallet = new MeshWallet({
    fetcher: provider,
    submitter: provider,
    key: {
      type: "root",
      bech32: PLATFORM_PRIVATE_KEY,
    },
    networkId,
  });

  const customerAddr = await customerWallet.getChangeAddress();
  const platformAddr = await platformWallet.getChangeAddress();
  //   console.log("Customer address:", customerAddr);
  //   console.log("cusotmer balance:", await customerWallet.getBalance());
  // Fetch script UTxOs
  const scriptUtxos: MeshUTxO[] = await provider.fetchAddressUTxOs(
    scriptAddress
  );
  const utxossss = await provider.fetchAddressUTxOs(scriptAddress);
  console.log(JSON.stringify(utxossss, null, 2));
  //   console.log("Script UTxOs:", scriptUtxos);

  console.log("UTxOs at script address:");
  for (const utxo of scriptUtxos) {
    for (const amt of utxo.output.amount) {
      console.log(`unit: ${amt.unit} qty ${amt.quantity}`);
    }
  }

  // Pick UTxO with correct datum & fromToken (or hardcode known UTxO)
  const liquidityUtxo = scriptUtxos.find((utxo) =>
    utxo.output.amount.some((a) => a.unit === fromTokenUnit)
  );
  if (!liquidityUtxo) throw new Error("No matching UTxO in script address");

  // Build redeemer — send expectedAmountToReceive
  //   const redeemer = new DataConstr(new Constr(0, [BigInt(expectedAmountToReceive)]));
  //   const redeemerHex = toHex(dataToCbor(redeemer));
  //   const redeemer = new DataConstr(0, [
  //     new DataI(BigInt(expectedAmountToReceive)),
  //   ]);
  const redeemer = new DataConstr(0, [
    new DataI(BigInt(expectedAmountToReceive)),
  ]);

  const redeemerHex = toHex(dataToCbor(redeemer).toBuffer());

  // const parameters = await blockfrost.epochsLatestParameters();
  // const tx = new TxBuilder(parameters);

  //   const tx = new Transaction({ initiator: customerWallet });
  const protocolParams = await provider.fetchProtocolParameters();

  const tx = new Transaction({
    initiator: customerWallet,
    fetcher: provider, // ✅ this is what you're missing
    params: protocolParams, // ✅ add protocol params
  });

  //   tx.redeemValue({
  //     value: liquidityUtxo,
  //     script: {
  //       version: "V2",
  //       code: validatorScript.compiledCode,
  //     },
  //     datum: liquidityUtxo.output.plutusData!,
  //     redeemer: {
  //       data: redeemerHex,
  //     },
  //   });
  tx.redeemValue({
    value: scriptUtxos[0], // UTxO with fromToken
    script: {
      version: "V2",
      code: validatorScript.compiledCode,
    },
    datum: scriptUtxos[0].output.plutusData!,
    redeemer: { data: redeemerHex }, // same or separate redeemer depending on logic
  });

  tx.redeemValue({
    value: scriptUtxos[1], // UTxO with toToken
    script: {
      version: "V2",
      code: validatorScript.compiledCode,
    },
    datum: scriptUtxos[1].output.plutusData!,
    redeemer: { data: redeemerHex }, // same or separate redeemer depending on logic
  });

  tx.sendAssets(customerWallet.getChangeAddress(), [
    {
      unit: toTokenUnit,
      quantity: expectedAmountToReceive,
    },
  ]);

  const utxos = await customerWallet.getUtxos();
  const collateralUtxo = utxos.find(
    (u) =>
      u.output.amount.length === 1 &&
      u.output.amount[0].unit === "lovelace" &&
      BigInt(u.output.amount[0].quantity) >= 1000000n
  );

  if (!collateralUtxo) throw new Error("No valid collateral UTxO found");

  tx.setCollateral([collateralUtxo]);

  const unsignedTx = await tx.build();
  //   const signedTx = await customerWallet.signTx(unsignedTx);
  //   const txHash = await customerWallet.submitTx(signedTx);
  //   console.log("Transaction submitted:", txHash);
  //   return txHash;

  const signed = await customerWallet.signTx(unsignedTx);

  const rsp = await fetch("https://preprod.koios.rest/api/v1/ogmios", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      method: "submitTransaction",
      params: { transaction: { cbor: signed } },
    }),
  }).then((r) => r.json());

  if (rsp.error) throw new Error(`node rejected tx: ${rsp.error.message}`);
  return { txhash: rsp.result.transaction.id };
}

async function addLiquidity() {
  const provider = new BlockfrostProvider(BF_API_KEY);

  const platformWallet = new MeshWallet({
    fetcher: provider,
    submitter: provider,
    key: {
      type: "root",
      bech32: PLATFORM_PRIVATE_KEY,
    },
    networkId,
  });

  const tx = new Transaction({ initiator: platformWallet });

  const datum = new DataConstr(0, [new DataI(BigInt(amountToSwap))]);
  const encodedDatum = dataToCbor(datum).toString(); // hex string

  // Use `sendAssets` instead of `sendValue`
  tx.sendAssets(
    {
      address: scriptAddress,
      datum: {
        value: encodedDatum,
        inline: true,
      },
    },
    [
      {
        unit: toTokenUnit,
        quantity: "1000",
      },
    ]
  );

  const unsignedTx = await tx.build();
  const signedTx = await platformWallet.signTx(unsignedTx);
  const txHash = await platformWallet.submitTx(signedTx);

  console.log("Liquidity added to script:", txHash);
}

// addLiquidity().catch(console.error);
swapToken().catch(console.error);
