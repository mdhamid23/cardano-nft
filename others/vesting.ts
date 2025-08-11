import { BlockfrostPluts } from "@harmoniclabs/blockfrost-pluts";
import {
  Address,
  data,
  int,
  jsonToMetadata,
  pBool,
  pdelay,
  perror,
  plet,
  pmatch,
  PMaybe,
  PPubKeyHash,
  pStr,
  pstruct,
  ptraceIfFalse,
  punsafeConvertType,
  TxMetadata,
  Value,
} from "@harmoniclabs/plu-ts";
import { BlockfrostProvider, IWallet, MeshWallet } from "@meshsdk/core";

import {
  compile,
  Credential,
  dataFromCbor,
  Hash28,
  Hash32,
  isProtocolParameters,
  passert,
  pfn,
  PScriptContext,
  Script,
  ScriptType,
  TxBuilder,
  unit,
  UTxO,
} from "@harmoniclabs/plu-ts";
import { fromHex } from "@harmoniclabs/uint8array-utils";
import { Asset, UTxO as MeshUTxO } from "@meshsdk/core";

const MNEMONIC =
  "solution solution solution..............................................";
const BLOCKFROST_API_KEY = "preprod........................................";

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

const VestingDatum = pstruct({
  VestingDatum: {
    beneficiary: PPubKeyHash.type,
    deadline: int, // posix time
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

  const datum = plet(punsafeConvertType(maybeDatum.unwrap, VestingDatum.type));

  const signedByBeneficiary = tx.signatories.some(datum.beneficiary.eq);

  // inlined
  const deadlineReached = plet(
    pmatch(tx.interval.from.bound)
      .onPFinite(({ n: lowerInterval }) => datum.deadline.ltEq(lowerInterval))
      ._((_) => pBool(false)),
  );

  return passert.$(
    ptraceIfFalse
      .$(pdelay(pStr("Error in signedByBenificiary")))
      .$(signedByBeneficiary)
      .and(
        ptraceIfFalse
          .$(pdelay(pStr("deadline not reached or not specified")))
          .$(deadlineReached),
      ),
  );
  // return passert.$(true);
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

  const txBuilder = new TxBuilder(parameters);

  const meshUtxos = await wallet.getUtxos();

  const myUTxOs = meshUtxos.map(toPlutsUtxo);

  if (myUTxOs.length === 0) {
    throw new Error("have you requested founds from the faucet?");
  }

  const utxo = myUTxOs.find((u) => u.resolved.value.lovelaces > 15_000_000);

  if (utxo === undefined) {
    throw new Error("not enough ada");
  }

  const policyIdStr = scriptTestnetAddr.paymentCreds.hash.toString();

  const nftName = "DCL CARDANO NFT";

  const m = {
    [policyIdStr]: {
      [nftName]: {
        name: nftName,
        description: "This is an NFT from DeepchainLabs",
        image:
          "https://deepchainlabs.com/_next/image?url=/images/DCL_logo_header.png&w=640&q=75",
        id: "2",
      },
    },
  };
  const metadata = new TxMetadata({
    ["721"]: jsonToMetadata(m),
  });
  const unsignedTx = txBuilder.buildSync({
    inputs: [{ utxo }],
    changeAddress: recipient,
    collaterals: [utxo],
    collateralReturn: {
      address: utxo.resolved.address,
      value: Value.sub(utxo.resolved.value, Value.lovelaces(5_000_000)),
    },
    mints: [
      {
        value: Value.singleAsset(
          scriptTestnetAddr.paymentCreds.hash,
          Buffer.from(nftName),
          1,
        ),
        script: {
          inline: script,
          policyId: scriptTestnetAddr.paymentCreds.hash,
          redeemer: recipient.toData(),
        },
      },
    ],
    metadata: metadata, // If I omit this, minting works perfectly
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
  const txHash = await mintNft(wallet, BLOCKFROST_API_KEY);
  console.log("txHash", txHash);
};

main().catch(console.error);
