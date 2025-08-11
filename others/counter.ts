import { BlockfrostPluts } from "@harmoniclabs/blockfrost-pluts";
import {
  Address,
  compile,
  int,
  passert,
  pBSToData,
  pByteString,
  pfn,
  pIntToData,
  PPubKeyHash,
  PScriptContext,
  pstruct,
  unit,
  Value,
} from "@harmoniclabs/plu-ts";
import { BlockfrostProvider, IWallet, MeshWallet } from "@meshsdk/core";

import {
  Credential,
  dataFromCbor,
  Hash28,
  Hash32,
  isProtocolParameters,
  Script,
  ScriptType,
  TxBuilder,
  UTxO,
} from "@harmoniclabs/buildooor";
import { fromHex } from "@harmoniclabs/uint8array-utils";
import { Asset, UTxO as MeshUTxO } from "@meshsdk/core";

const MNEMONIC =
  "weird tissue tobacco danger term found crash sing crystal album will detail alarm knee bubble name orphan word myth manual excess enact wish survey";
const BLOCKFROST_API_KEY = "preprod1HoQffOJRmGBGpHJhKPgi2bNMMoR24CC";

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
      refScript:
        u.output.scriptRef !== undefined
          ? new Script("PlutusScriptV2", fromHex(u.output.scriptRef))
          : undefined,
    },
  });
}

const CounterDatum = pstruct({
  CounterDatum: {
    counter: int,
    counter2: int,
    counter3: int,
    address: PPubKeyHash.type,
  },
});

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

export async function run(wallet: IWallet, projectId: string) {
  const recipient = Address.fromString(await wallet.getChangeAddress());

  const Blockfrost = new BlockfrostPluts({ projectId });

  const parameters = await Blockfrost.epochsLatestParameters();

  const isValidProtocolParameters = isProtocolParameters(parameters);

  if (!isValidProtocolParameters) {
    throw new Error("invalid protocol parameters");
  }
  const txBuilder = new TxBuilder(parameters);
  const meshUtxos = await wallet.getUtxos();
  const myUTxOs = meshUtxos.map(toPlutsUtxo);
  if (myUTxOs.length === 0) {
    throw new Error("have you requested founds from the faucet?");
  }
  const utxo = myUTxOs.find((u) => u.resolved.value.lovelaces > 15_000_000);
  if (utxo === undefined) throw new Error("not enough ada");
  const unsignedTx = txBuilder.buildSync({
    inputs: [{ utxo }],
    changeAddress: recipient,
    collaterals: [utxo],
    outputs: [
      {
        address: scriptTestnetAddr,
        value: Value.lovelaces(2_000_000),
        datum: CounterDatum.CounterDatum({
          counter: pIntToData.$(1111),
          counter2: pIntToData.$(2222),
          counter3: pIntToData.$(3333),
          address: pBSToData.$(pByteString(recipient.toBuffer())),
        }),
      },
    ],
  });
  const txStr = await wallet.signTx(unsignedTx.toCbor().toString());
  return await Blockfrost.submitTx(txStr);
}

const main = async () => {
  const blockchainProvider = new BlockfrostProvider(BLOCKFROST_API_KEY);
  const wallet = new MeshWallet({
    networkId: 0, // 0: testnet, 1: mainnet
    fetcher: blockchainProvider,
    submitter: blockchainProvider,
    key: {
      type: "mnemonic",
      words: MNEMONIC.split(" "),
    },
  });
  const txHash = await run(wallet, BLOCKFROST_API_KEY);
  console.log("txHash", txHash);
};

main().catch(console.error);
