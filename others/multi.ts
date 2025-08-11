import { BlockfrostPluts } from "@harmoniclabs/blockfrost-pluts";
import {
  Address,
  jsonToMetadata,
  TxMetadata,
  Value,
} from "@harmoniclabs/plu-ts";
import { BlockfrostProvider, IWallet, MeshTxBuilder, MeshWallet, Transaction } from "@meshsdk/core";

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

/**
 * Charge the user `tokenQty` of `tokenUnit` and let the admin wallet pay fees.
 */
 const BLOCKFROST_API_KEY = "preprod1HoQffOJRmGBGpHJhKPgi2bNMMoR24CC";

 async function oneUtxoWithToken(
  wallet: MeshWallet,
  unit: string
): Promise<MeshUTxO> {
  const utxo = (await wallet.getUtxos())
    .find((u) => u.output.amount.some((a) => a.unit === unit));
  if (!utxo) throw new Error("required UTxO not found");
  return utxo;
}



export async function chargePlatformToken(
  user: MeshWallet,
  admin: MeshWallet,
  tokenUnit: string,
  tokenQty: bigint
) {
  const provider = new BlockfrostProvider(BLOCKFROST_API_KEY);
  console.log('executing chargePlatformToken...');
  console.log('tokenUnit:', tokenUnit);
  console.log('tokenQty:', tokenQty);

  // Step 1: Get user token UTxO
  const userUtxo = await oneUtxoWithToken(user, tokenUnit);
  const userTokenAmount = userUtxo.output.amount.find(a => a.unit === tokenUnit)?.quantity ?? "0";
  const tokenLeft = BigInt(userTokenAmount) - tokenQty;

  if (tokenLeft < 0n) {
    throw new Error(`User does not have enough ${tokenUnit} tokens`);
  }

  // Step 2: Find admin UTxO with ≥10 ADA
  const adminUtxo = (await admin.getUtxos()).find(u => {
    const ada = u.output.amount.find(a => a.unit === "lovelace")?.quantity ?? "0";
    return BigInt(ada) >= 10_000_000n;
  });

  if (!adminUtxo) {
    throw new Error("Admin wallet lacks a UTxO with ≥10 ADA");
  }

  // Step 3: Build transaction
  const txBuilder = new MeshTxBuilder({
    fetcher: provider,
    submitter: provider,
    params: await provider.fetchProtocolParameters(),
  });

  // Add inputs
  txBuilder.txIn(
    userUtxo.input.txHash,
    userUtxo.input.outputIndex,
    userUtxo.output.amount,
    userUtxo.output.address
  );
  txBuilder.txIn(
    adminUtxo.input.txHash,
    adminUtxo.input.outputIndex,
    adminUtxo.output.amount,
    adminUtxo.output.address
  );

  // Output to platform wallet: token + min ADA
  txBuilder.txOut(
    await admin.getChangeAddress(),
    [
      { unit: tokenUnit, quantity: tokenQty.toString() },
      { unit: "lovelace", quantity: "3000000" } // 3 ADA
    ]
  );

  // Output to user: return leftover tokens + min ADA (if any left)
  if (tokenLeft > 0n) {
    txBuilder.txOut(
      await user.getChangeAddress(),
      [
        { unit: tokenUnit, quantity: tokenLeft.toString() },
        { unit: "lovelace", quantity: "3000000" } // 3 ADA
      ]
    );
  }

  // Set change address for ADA leftover (admin pays fee)
  txBuilder.changeAddress(await admin.getChangeAddress());

  // Step 4: Sign and submit
  const unsigned = await txBuilder.complete();
  const partial = await user.signTx(unsigned, true);
  const complete = await admin.signTx(partial, true);
  const txHash = await admin.submitTx(complete);

  return txHash;
}



const main = async () => {
  const blockchainProvider = new BlockfrostProvider(BLOCKFROST_API_KEY);
   const platformPrivateKey = 'xprv17z8p0na6uss3l2guls6eg9y54purtjgqjyyl06ckqez27sf7yfvfpxsy5z3043nghk0ke735eev3r4hvv3k3relxsgsrg8kq7pgc858q7al3vcdhkjzqkfa3jkj9g9vh53s4krzzg7dctyeemvpmc8wuk5w7ddyj'
    const orgPrivateKey = "xprv1wzwkwpt962vr5pqpn4xt3a2mlahchynztp7ckg0xrdkv4kg5qdtrtrlas4820psvxdpskdrsld9dekzsv2ju4lejwr9xjsuncasyy9m77k0dxc52aalrrj55rwwhq92kjws34za2ajm42k9qwqfzz6093g65s47x";
  const platfprmWallet = new MeshWallet({
    networkId: 0, // 0: testnet, 1: mainnet
    fetcher: blockchainProvider,
    submitter: blockchainProvider,
    key: {
     type:'root',
     bech32:platformPrivateKey as string
    },
  });
    const orgWallet = new MeshWallet({
        networkId: 0, // 0: testnet, 1: mainnet
        fetcher: blockchainProvider,
        submitter: blockchainProvider,
        key: {
         type:'root',
         bech32:orgPrivateKey as string
        },
    });
  const balance = await platfprmWallet.getBalance();
  console.log("platfprmWallet balance", balance);
const orgBalance = await orgWallet.getBalance();
console.log("orgWallet balance", orgBalance);
 const policyId = 'd18b0b8c52f49ed7ed2c00eb770469d3ec7a3cafdaad2ec7ac31a048';
    const assetName = 'XYZ'
    const assetUnit = getAssetUnit(policyId,assetName)
    console.log('platform wallet address:', await platfprmWallet.getChangeAddress());
    console.log('asset unit...', assetUnit)
const tx = await chargePlatformToken(
    orgWallet,platfprmWallet,assetUnit,2n);
    console.log("Transaction Hash:", tx);
};


  function getAssetUnit(policyId: string, assetName: string): string {
  const assetNameHex = Buffer.from(assetName, 'utf8').toString('hex');
  return policyId + assetNameHex;
}

// main().catch(console.error);
