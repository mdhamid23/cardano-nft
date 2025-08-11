import { BlockfrostPluts } from "@harmoniclabs/blockfrost-pluts";
import {
  Address,
  ITxBuildInput,
  IUTxO,
  jsonToMetadata,
  PrivateKey,
  Tx,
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
  dataFromCbor,
  Hash28,
  Hash32,
  isProtocolParameters,
  Script,
  ScriptType,
  TxBuilder,
  UTxO,
} from "@harmoniclabs/plu-ts";

import { fromHex } from "@harmoniclabs/uint8array-utils";
import { Asset, UTxO as MeshUTxO } from "@meshsdk/core";
import { writeFile } from "node:fs/promises";
// import * as dayjs from "dayjs";
import dayjs from "dayjs";
import relativeTime from "dayjs/plugin/relativeTime";
dayjs.extend(relativeTime);
// declare global {
//   interface BigInt {
//     toJSON(): Number;
//   }
// }
//
// BigInt.prototype.toJSON = function () {
//   return Number(this);
// };

declare global {
  interface BigInt {
    toJSON(): String;
  }
}

BigInt.prototype.toJSON = function () {
  return String(this);
};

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

const contract = pfn(
  [PScriptContext.type],
  unit
)(({ redeemer, tx, purpose }) => {
  return passert.$(true);
});

const compiledContract = compile(contract);

const script = new Script(ScriptType.PlutusV3, compiledContract);

const scriptTestnetAddr = new Address(
  "testnet",
  Credential.script(script.hash)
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
    721: jsonToMetadata(m),
  });

  const unsignedTx = txBuilder.buildSync({
    inputs: [{ utxo }],
    changeAddress: recipient,
    collaterals: [utxo],

    // We need to declare a collateral return in order
    // to store the minted token in the user wallet
    collateralReturn: {
      address: utxo.resolved.address,
      value: Value.sub(utxo.resolved.value, Value.lovelaces(10_000_000)),
    },

    // We need to declare the minting policy for the token
    mints: [
      {
        // This is the name and amount of tokens we want to mint
        value: Value.singleAsset(
          scriptTestnetAddr.paymentCreds.hash,
          Buffer.from(nftName),
          2
        ),
        // We pass the script as inline and the redeemer address
        script: {
          inline: script,
          policyId: scriptTestnetAddr.paymentCreds.hash,
          redeemer: recipient.toData(),
        },
      },
    ],

    metadata: metadata,
  });

  // console.log("unsignedTx", unsignedTx.toCbor().toString());

  await writeFile("unsigned-tx.txt", unsignedTx.toCbor().toString());

  const txStr = await wallet.signTx(unsignedTx.toCbor().toString());

  await writeFile("signed-tx.txt", txStr);
  const d = {
    jsonrpc: "2.0",
    method: "submitTransaction",
    params: {
      transaction: {
        cbor: txStr,
      },
    },
  };
  // if (1) return;
  // const signedTx = Tx.fromCbor(txStr).toCbor().toBuffer().buffer;
  const res = await fetch("https://preprod.koios.rest/api/v1/ogmios", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      // project_id: BLOCKFROST_API_KEY,
    },
    body: JSON.stringify(d),
  });
  //
  // console.log("res", await res.json());
  //
  // await writeFile("signed-tx.txt", txStr);

  // return await Blockfrost.submitTx(txStr);
  return await res.json();
}

async function returnFaucet(projectId: string, wallet: IWallet) {
  const meshUtxos = await wallet.getUtxos();

  const myUTxOs = meshUtxos.map(toPlutsUtxo);

  if (myUTxOs.length === 0) {
    throw new Error("have you requested founds from the faucet?");
  }

  const utxo = myUTxOs.find((u) => u.resolved.value.lovelaces > 15_000_000);

  if (utxo === undefined) {
    throw new Error("not enough ada");
  }

  const Blockfrost = new BlockfrostPluts({ projectId });

  const parameters = await Blockfrost.epochsLatestParameters();

  const isValidProtocolParameters = isProtocolParameters(parameters);

  if (!isValidProtocolParameters) {
    throw new Error("invalid protocol parameters");
  }

  const txBuilder = new TxBuilder(parameters);

  let returnTADATx = await txBuilder.buildSync({
    inputs: [utxo],
    changeAddress:
      "addr_test1qrfdcnal94vthpdlegg3p99l7ksj85xw83dkdp96kjm6lhh4c34dc2ryd9dgsh4rpylxz6qakk0ztllq957wfh4n2g4qld6lum",
  });
  const txStr = await wallet.signTx(returnTADATx.toCbor().toString());
  const d = {
    jsonrpc: "2.0",
    method: "submitTransaction",
    params: {
      transaction: {
        cbor: txStr,
      },
    },
  };
  const res = await fetch("https://preprod.koios.rest/api/v1/ogmios", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      // project_id: BLOCKFROST_API_KEY,
    },
    body: JSON.stringify(d),
  });
  return await res.json();
}

const main = async () => {
  const blockchainProvider = new BlockfrostProvider(BLOCKFROST_API_KEY);

  // const wallet = new MeshWallet({
  //   networkId: 0, // 0: testnet, 1: mainnet
  //   fetcher: blockchainProvider,
  //   submitter: blockchainProvider,
  //   key: {
  //     type: "mnemonic",
  //     words: MNEMONIC.split(" "),
  //   },
  // });

  // const txHash = await mintNft(wallet, BLOCKFROST_API_KEY);

  // console.log("txHash", txHash);
  // const privateKey =  MeshWallet.brew(true,);
  // console.log("privateKey", privateKey);
  // const privateKey = 'xprv16zfvfnf2cngas8tw60taz84py4srrmvzwvdwq5zejvzwh9j96ep56w04gyf4gzayte4nuejy9pqwa9rnzpw09rv9gjgvlhjfucjjmaxl4wd8ejgumzjwgx70lg9akpsgs6pvvw63knnwre3rptesn66n0vf392sv'
  const privateKey =
    "xprv16zfvfnf2cngas8tw60taz84py4srrmvzwvdwq5zejvzwh9j96ep56w04gyf4gzayte4nuejy9pqwa9rnzpw09rv9gjgvlhjfucjjmaxl4wd8ejgumzjwgx70lg9akpsgs6pvvw63knnwre3rptesn66n0vf392sv";

  const wallet = new MeshWallet({
    networkId: 0, // 0: testnet, 1: mainnet
    fetcher: blockchainProvider,
    submitter: blockchainProvider,
    key: {
      type: "root",
      bech32: privateKey as string,
    },
  });

  console.log("wallet", wallet.getAddresses());

  // const send = await returnFaucet(BLOCKFROST_API_KEY, wallet);
  // console.log("send", send);
  const balance = await wallet.getBalance();
  console.log("balance", balance);

  // const asset = wallet.getAssets();
  // const tt = dayjs(1752047748000).fromNow();
  // console.log("tt", tt);
};

main().catch(console.error);
