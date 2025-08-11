import { BlockfrostPluts } from "@harmoniclabs/blockfrost-pluts";
import {
  Address,
  isProtocolParameters,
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

const MIN_TOKEN_OUTPUT_ADA = 1_500_000n; // adjust as needed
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

export async function burnFungibleTokens({
  wallet,
  projectId,
  assetUnit,
  burnAmount,
  platformUtxoAdaRequirement = 10_000_000n,
}: {
  wallet: MeshWallet;
  projectId: string;
  assetUnit: string; // full asset unit, e.g., policyId + hex token name
  burnAmount: bigint;
  platformUtxoAdaRequirement?: bigint;
}) {
  /* ──────────────────────────────────────────────────────────
     0. Parse policy from assetUnit
  ────────────────────────────────────────────────────────── */
  const policyId = assetUnit.slice(0, 56);
  const tokenHex = assetUnit.slice(56);

  const always = pfn([PScriptContext.type], unit)((_) => passert.$(true));
  const policy = new Script(ScriptType.PlutusV3, compile(always));

  const scriptAddr = new Address("testnet", Credential.script(policy.hash));
  const policyIdHash = scriptAddr.paymentCreds.hash;

  const tokenNameBuffer = fromHex(tokenHex);

  /* ──────────────────────────────────────────────────────────
     1. Pick UTxOs containing the token and sufficient ADA
  ────────────────────────────────────────────────────────── */
  const utxos = await wallet.getUtxos();

  const tokenUtxo = utxos.find((u) =>
    u.output.amount.some(
      (a) => a.unit === assetUnit && BigInt(a.quantity) >= burnAmount
    )
  );
  if (!tokenUtxo)
    throw new Error("Token UTxO with sufficient amount not found");

  const adaUtxo = utxos.find(
    (u) =>
      BigInt(
        u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0"
      ) >= platformUtxoAdaRequirement
  );
  if (!adaUtxo) throw new Error("Wallet lacks enough ADA for transaction");

  const collatUtxo = utxos.find(
    (u) =>
      u !== adaUtxo &&
      u.output.amount.length === 1 &&
      u.output.amount[0].unit === "lovelace"
  );
  if (!collatUtxo) throw new Error("Need a pure-ADA collateral UTxO");

  /* ──────────────────────────────────────────────────────────
     2. Prepare burn action (negative mint)
  ────────────────────────────────────────────────────────── */
  const burnAction = {
    value: Value.singleAsset(policyIdHash, tokenNameBuffer, -burnAmount),
    script: {
      inline: policy,
      policyId: policyIdHash,
      redeemer: Address.fromString(await wallet.getChangeAddress()).toData(),
    },
  };

  /* ──────────────────────────────────────────────────────────
     3. Build Transaction
  ────────────────────────────────────────────────────────── */
  const bfParams = await new BlockfrostPluts({
    projectId,
  }).epochsLatestParameters();
  if (!isProtocolParameters(bfParams))
    throw new Error("Invalid protocol parameters");

  const txb = new TxBuilder(bfParams);
  const changeAddr = Address.fromString(await wallet.getChangeAddress());

  const unsigned = txb.buildSync({
    inputs: [{ utxo: toPlutsUtxo(tokenUtxo) }, { utxo: toPlutsUtxo(adaUtxo) }],
    collaterals: [toPlutsUtxo(collatUtxo)],
    changeAddress: changeAddr,
    outputs: [
      {
        address: changeAddr,
        value: Value.lovelaces(MIN_TOKEN_OUTPUT_ADA),
      },
    ],
    mints: [burnAction],
    metadata: new TxMetadata({}),
  });

  /* ──────────────────────────────────────────────────────────
     4. Sign and Submit
  ────────────────────────────────────────────────────────── */
  const cbor = unsigned.toCbor().toString();
  const signed = await wallet.signTx(cbor, true);
  const txHash = await wallet.submitTx(signed);

  return { txHash, burned: assetUnit, amount: burnAmount.toString() };
}

const main = async () => {
  const blockchainProvider = new BlockfrostProvider(BLOCKFROST_API_KEY);
  const privateKey =
    "xprv1wzwkwpt962vr5pqpn4xt3a2mlahchynztp7ckg0xrdkv4kg5qdtrtrlas4820psvxdpskdrsld9dekzsv2ju4lejwr9xjsuncasyy9m77k0dxc52aalrrj55rwwhq92kjws34za2ajm42k9qwqfzz6093g65s47x";
  const assetUnit =
    "d18b0b8c52f49ed7ed2c00eb770469d3ec7a3cafdaad2ec7ac31a048504c54";
  const wallet = new MeshWallet({
    networkId: 0, // 0: testnet, 1: mainnet
    fetcher: blockchainProvider,
    submitter: blockchainProvider,
    key: {
      type: "root",
      bech32: privateKey as string,
    },
  });
  console.log("wallet address:", await wallet.getChangeAddress());
  console.log("wallet balance:", await wallet.getBalance());
  const tx = await burnFungibleTokens({
    wallet,
    projectId: BLOCKFROST_API_KEY,
    assetUnit,
    burnAmount: 1000n,
  });
  console.log("Burn transaction:", tx);
};

main().catch(console.error);
