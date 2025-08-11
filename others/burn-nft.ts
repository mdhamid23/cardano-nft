import { BlockfrostPluts } from "@harmoniclabs/blockfrost-pluts";
import {
  Address,
  jsonToMetadata,
  TxMetadata,
  Value,
} from "@harmoniclabs/plu-ts";
import { BlockfrostProvider, IWallet, MeshWallet } from "@meshsdk/core";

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

import { fromHex } from "@harmoniclabs/uint8array-utils";
import { writeFile } from "node:fs/promises";

const MNEMONIC =
  "weird tissue tobacco danger term found crash sing crystal album will detail alarm knee bubble name orphan word myth manual excess enact wish survey";
const BLOCKFROST_API_KEY = "preprod1HoQffOJRmGBGpHJhKPgi2bNMMoR24CC";

function toPlutsValue(units) {
  return units
    .map(({ unit, quantity }) => {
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

function toPlutsUtxo(u) {
  return new UTxO({
    utxoRef: {
      id: u.input?.txHash ?? "",
      index: u.input?.outputIndex ?? 0,
    },
    resolved: {
      address: Address.fromString(u.output?.address ?? ""),
      value: toPlutsValue(u.output?.amount ?? []),
      datum:
        u.output?.plutusData !== undefined
          ? dataFromCbor(u.output.plutusData)
          : u.output?.dataHash !== undefined
            ? new Hash32(u.output.dataHash)
            : undefined,
      refScript:
        u.output?.scriptRef !== undefined
          ? new Script("PlutusScriptV2", fromHex(u.output.scriptRef))
          : undefined,
    },
  });
}

const contract = pfn(
  [PScriptContext.type],
  unit,
)(({ redeemer, tx, purpose }) => {
  return passert.$(true);
});

const compiledContract = compile(contract);

const script = new Script(ScriptType.PlutusV3, compiledContract);

const scriptTestnetAddr = new Address(
  "testnet",
  Credential.script(script.hash),
);

export async function burnNft(wallet, projectId, assetUnit) {
  const recipient = Address.fromString(await wallet.getChangeAddress());

  const Blockfrost = new BlockfrostPluts({ projectId });

  const parameters = await Blockfrost.epochsLatestParameters();

  if (!parameters) {
    throw new Error("Invalid protocol parameters");
  }

  const txBuilder = new TxBuilder(parameters);

  const meshUtxos = await wallet.getUtxos();
  const myUTxOs = meshUtxos.map(toPlutsUtxo);

  if (myUTxOs.length === 0) {
    throw new Error("No UTXOs found, please fund your wallet");
  }

  const utxo = myUTxOs.find((u) => u.resolved.value.lovelaces > 15_000_000);

  if (utxo === undefined) {
    throw new Error("Not enough ADA");
  }

  const policyIdStr = scriptTestnetAddr.paymentCreds.hash.toString();

  const metadata = new TxMetadata({
    20: jsonToMetadata({
      [policyIdStr]: {
        [assetUnit]: {
          name: assetUnit,
          action: "burn",
        },
      },
    }),
  });

  const unsignedTx = txBuilder.buildSync({
    inputs: [{ utxo }],
    changeAddress: recipient,
    collaterals: [utxo],
    collateralReturn: {
      address: utxo.resolved.address,
      value: Value.sub(utxo.resolved.value, Value.lovelaces(10_000_000)),
    },
    mints: [
      {
        value: Value.singleAsset(
          scriptTestnetAddr.paymentCreds.hash,
          Buffer.from(assetUnit),
          -1 
        ),
        script: {
          inline: script,
          policyId: scriptTestnetAddr.paymentCreds.hash,
          redeemer: recipient.toData(),
        },
      },
    ],
    metadata: metadata,
  });

  await writeFile("unsigned-burn-tx.txt", unsignedTx.toCbor().toString());
  const txStr = await wallet.signTx(unsignedTx.toCbor().toString());
  await writeFile("signed-burn-tx.txt", txStr);

  const res = await fetch("https://preprod.koios.rest/api/v1/ogmios", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      method: "submitTransaction",
      params: { transaction: { cbor: txStr } },
    }),
  });

  return await res.json();
}

const main = async () => {
  const blockchainProvider = new BlockfrostProvider(BLOCKFROST_API_KEY);

  const wallet = new MeshWallet({
    networkId: 0,
    fetcher: blockchainProvider,
    submitter: blockchainProvider,
    key: {
      type: "mnemonic",
      words: MNEMONIC.split(" "),
    },
  });

  const assetUnit = "MyToken";
  const txHash = await burnNft(wallet, BLOCKFROST_API_KEY, assetUnit);
  console.log("Burn transaction hash:", txHash);
};

main().catch(console.error);
