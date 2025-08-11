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
import { Asset, UTxO as MeshUTxO } from '@meshsdk/core';
import { send } from "process";

const BLOCKFROST_API_KEY = "preprod1HoQffOJRmGBGpHJhKPgi2bNMMoR24CC";


function toPlutsValue(units: Asset[]): Value {
  return units
    .map(({ unit, quantity }): Value => {
      if (unit.length === 0 || unit === 'lovelace') {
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
          ? new Script('PlutusScriptV2', fromHex(u.output.scriptRef))
          : undefined,
    },
  });
}

// ────────────────────────────────────────────────────────────────────────────
// MAIN FUNCTION
// ────────────────────────────────────────────────────────────────────────────

function estimateMinAdaWithToken(pp: any, numAssets: number): bigint {
  const minUTxOValue = BigInt(pp.minUTxOValue ?? "1000000"); // fallback
  const adaPerWord = BigInt(pp.coinsPerUtxoWord ?? "34482"); // fallback if missing

  // Formula: minAda = utxoEntrySize * coinsPerUTxOWord
  // Rough estimate: each asset takes ~12 words, base size is ~27 words
  const estimatedWords = 27 + (numAssets * 12);
  return BigInt(estimatedWords) * adaPerWord > minUTxOValue
    ? BigInt(estimatedWords) * adaPerWord
    : minUTxOValue;
}


export async function transferPlatformToken2(
  wallet        : IWallet,
  senderAddr    : string,      // bech32 base
  recipientAddr : string,      // bech32 base
  policyId      : string,      // 56-hex
  tokenName     : string,      // ASCII
  qty           : bigint,      // raw units
) {
  /* derive full unit string */
  const tokenHex  = Buffer.from(tokenName, "utf8").toString("hex");
  const unit      = policyId + tokenHex;

  /* fetch protocol params */
  const params = await new BlockfrostPluts({ projectId: BLOCKFROST_API_KEY })
                        .epochsLatestParameters();
  if (!params) throw new Error("no protocol params");

  /* mesh UTxOs */
  const mesh = await wallet.getUtxos();

  /* ── collect ALL token UTxOs ── */
  let remaining = qty;
  const tokenUtxos: MeshUTxO[] = [];
  for (const u of mesh) {
    const entry = u.output.amount.find(a => a.unit === unit);
    if (!entry) continue;
    tokenUtxos.push(u);
    remaining -= BigInt(entry.quantity);
    if (remaining <= 0n) break;
  }
  if (remaining > 0n) throw new Error("not enough token balance");

  /* ── pick one big ADA UTxO (≥ 20 ADA) ── */
  const adaUtxo = mesh.find(u =>
    !tokenUtxos.includes(u) &&
    BigInt(u.output.amount.find(a => a.unit === "lovelace")?.quantity ?? "0") >= 20_000_000n);
  if (!adaUtxo) throw new Error("need an ADA-only UTxO ≥ 20 ADA");

  /* convert inputs */
  const inputsPlu = [...tokenUtxos, adaUtxo].map(toPlutsUtxo);

  /* output value (token + 2 ADA) */
  const tokenVal  = Value.singleAsset(new Hash28(policyId),
                      Buffer.from(tokenName, "utf8"), qty);
  const outputs   = [{
    address: Address.fromString(recipientAddr),
    value  : Value.add(Value.lovelaces(15_000_000n), tokenVal),
  }];

  /* ─── STEP A: draft build (auto fee) ─── */
  const builder = new TxBuilder(params);
  const draft   = await builder.buildSync({
    inputs : inputsPlu.map(u => ({ utxo: u })),
    changeAddress: Address.fromString(senderAddr),
    outputs,
  });
  console.log("draft tx", draft.toCbor().toString());
  /* tx size (bytes) = hexLen/2 */
  const txSize   = BigInt(draft.toCbor()?.toString().length / 2);

  /* calculate min fee from protocol constants */
  // const minFee   =
  //   BigInt(pp.minFeeA) * txSize + BigInt(params.minFeeB);

  // /* add safety buffer +0.5 ADA */
  // const manualFee = minFee + 500_000n;



  /* build tx with +0.5 ADA fee buffer */
  const unsigned = await new TxBuilder(params).build({
    inputs: inputsPlu.map(u => ({ utxo: u })),
    collaterals:inputsPlu.map(u => ( u )),
    changeAddress      : Address.fromString(senderAddr),
    outputs,
    change: {
    address: Address.fromString(senderAddr),
  },
  });
  console.log("unsigned tx", unsigned.toCbor().toString());
  /* sign & submit */
  const signed = await wallet.signTx(unsigned.toCbor().toString());

  const rsp = await fetch("https://preprod.koios.rest/api/v1/ogmios", {
    method : "POST",
    headers: { "Content-Type": "application/json" },
    body   : JSON.stringify({
      jsonrpc: "2.0",
      method : "submitTransaction",
      params : { transaction: { cbor: signed } }
    })
  }).then(r => r.json());

  if (rsp.error) throw new Error(`node rejected tx: ${rsp.error.message}`);
  return { txhash: rsp.result.transaction.id };
}

const main = async () => {
  const blockchainProvider = new BlockfrostProvider(BLOCKFROST_API_KEY);
   const privateKey = 'xprv17z8p0na6uss3l2guls6eg9y54purtjgqjyyl06ckqez27sf7yfvfpxsy5z3043nghk0ke735eev3r4hvv3k3relxsgsrg8kq7pgc858q7al3vcdhkjzqkfa3jkj9g9vh53s4krzzg7dctyeemvpmc8wuk5w7ddyj'
    
  const wallet = new MeshWallet({
    networkId: 0, // 0: testnet, 1: mainnet
    fetcher: blockchainProvider,
    submitter: blockchainProvider,
    key: {
     type:'root',
     bech32:privateKey as string
    },
  });
  const balance = await wallet.getBalance();
  console.log("balance", balance);
  const tokenName = "XYZ";
  await transferPlatformToken2(wallet,"addr_test1qqt3mu32vl7fkuxezfx4u8gcs6frhdlx36xzrawnktmwn4t2xnjwagshpjtt0wrfdrr2nha8t25rl2rtez633tdpvjesx3fe4y","addr_test1qqz9nngrv9zzuvfaqyza9r444ktduvljp3y3wf80r9fylctd0ltxtx8e2lu76u4sk5mpc4xv4myknwqtgwqnjqhl9nssudhfza","d18b0b8c52f49ed7ed2c00eb770469d3ec7a3cafdaad2ec7ac31a048", tokenName, 10000n )
};

main().catch(console.error);
