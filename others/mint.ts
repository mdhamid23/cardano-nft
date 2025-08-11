import { BlockfrostPluts } from "@harmoniclabs/blockfrost-pluts";
import {
  Address,
  data,
  int,
  pBool,
  pdelay,
  perror,
  pIntToData,
  plet,
  pmatch,
  PMaybe,
  pStr,
  pstruct,
  ptraceIfFalse,
  punsafeConvertType,
  Value,
} from "@harmoniclabs/plu-ts";
import { BlockfrostProvider, IWallet, MeshWallet } from "@meshsdk/core";
// import { BrowserWallet } from "@meshsdk/core";

import {
  Hash28,
  Hash32,
  TxBuilder,
  UTxO,
  dataFromCbor,
  Credential,
  PScriptContext,
  Script,
  ScriptType,
  compile,
  passert,
  pfn,
  unit,
  isProtocolParameters,
  defaultProtocolParameters,
} from "@harmoniclabs/plu-ts";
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

const CheckSummyDatum = pstruct({
  CheckSummyDatum: {
    deadline: int,
  },
});

const contract = pfn(
  [PScriptContext.type],
  unit,
)(({ redeemer, tx, purpose }) => {
  const maybeDatum = plet(
    pmatch(purpose)
      .onSpending(({ datum }) => datum)
      ._((_) => perror(PMaybe(data).type)),
  );
  const datum = plet(
    punsafeConvertType(maybeDatum.unwrap, CheckSummyDatum.type),
  );

  const deadlineReached = plet(
    pmatch(tx.interval.from.bound)
      .onPFinite(({ n: lowerInterval }) => datum.deadline.ltEq(lowerInterval))
      ._((_) => pBool(true)),
  );

  return passert.$(
    ptraceIfFalse.$(pdelay(pStr("deadline not reached"))).$(deadlineReached),
  );
});

const compiledContract = compile(contract);

const script = new Script(ScriptType.PlutusV3, compiledContract);

const scriptTestnetAddr = new Address(
  "testnet",
  Credential.script(script.hash),
);

export async function mintNft(wallet: IWallet, projectId: string) {
  const recipient = Address.fromString(await wallet.getChangeAddress());

  const Blockfrost = new BlockfrostPluts({ projectId });

  const parameters = await Blockfrost.epochsLatestParameters();

  const isValidProtocolParameters = isProtocolParameters(parameters);

  if (!isValidProtocolParameters) {
    throw new Error("invalid protocol parameters");
  }

  const txBuilder = new TxBuilder({
    ...parameters,
    ...defaultProtocolParameters,
  } as any);

  const meshUtxos = await wallet.getUtxos();

  const myUTxOs = meshUtxos.map(toPlutsUtxo);

  if (myUTxOs.length === 0) {
    throw new Error("have you requested founds from the faucet?");
  }

  const utxo = myUTxOs.find((u) => u.resolved.value.lovelaces > 15_000_000);

  if (utxo === undefined) {
    throw new Error("not enough ada");
  }

  const deadline = 1738857177411;
  // const deadline = 1738857177;

  const unsignedTx = txBuilder.buildSync({
    inputs: [{ utxo }],
    changeAddress: recipient,
    collaterals: [utxo],

    // We need to declare a collateral return in order
    // to store the minted token in the user wallet
    collateralReturn: {
      address: utxo.resolved.address,
      value: Value.sub(utxo.resolved.value, Value.lovelaces(5_000_000)),
    },

    outputs: [
      {
        address: scriptTestnetAddr,
        value: Value.lovelaces(2_000_000),
        datum: CheckSummyDatum.CheckSummyDatum({
          deadline: pIntToData.$(deadline + 10_000),
        }),
      },
    ],
    // We need to declare the minting policy for the token
    mints: [
      {
        // This is the name and amount of tokens we want to mint
        value: Value.singleAsset(
          scriptTestnetAddr.paymentCreds.hash,
          Buffer.from("Test Token With Deadline"),
          1,
        ),
        // We pass the script as inline and the redeemer address
        script: {
          inline: script,
          policyId: scriptTestnetAddr.paymentCreds.hash,
          redeemer: recipient.toData(),
        },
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

  const hash = await mintNft(wallet, BLOCKFROST_API_KEY);
  console.log(hash);
};

main().catch(console.error);
