import {
  BlockfrostProvider,
  MeshWallet,
  Asset,
  Protocol,
  MeshTxBuilder,
} from "@meshsdk/core";

import {
  Address,
  Value,
  TxBuilder,
  jsonToMetadata,
  TxMetadata,
  ScriptType,
  Script,
  PScriptContext,
  passert,
  pfn,
  unit,
  Credential,
  Hash28,
  dataFromCbor,
  Hash32,
  UTxO,
  isProtocolParameters,
} from "@harmoniclabs/plu-ts";
import { fromHex } from "@harmoniclabs/uint8array-utils";
import { BlockfrostPluts } from "@harmoniclabs/blockfrost-pluts";
import { UTxO as MeshUTxO } from "@meshsdk/core";

const PLATFORM_TOKEN_UNIT =
  "d18b0b8c52f49ed7ed2c00eb770469d3ec7a3cafdaad2ec7ac31a04858595a"; // update with your actual
const TOKEN_TO_PURCHASE =
  "d18b0b8c52f49ed7ed2c00eb770469d3ec7a3cafdaad2ec7ac31a048554e4b";
const PLATFORM_TOKEN_AMOUNT = 30n; // 50 XYZ (assuming 6 decimals)
const ABC_TOKEN_AMOUNT = 2000n;

const BLOCKFROST_API_KEY = "preprod1HoQffOJRmGBGpHJhKPgi2bNMMoR24CC";

function findTokenUtxo(utxos: any[], unit: string, qty: bigint) {
  return utxos.find((u) =>
    u.output.amount.some(
      (a: Asset) => a.unit === unit && BigInt(a.quantity) >= qty
    )
  );
}

function findLovelaceUtxo(utxos: any[], minAda: bigint) {
  return utxos.find((u) =>
    u.output.amount.some(
      (a: Asset) => a.unit === "lovelace" && BigInt(a.quantity) >= minAda
    )
  );
}

export async function performMarketplacePurchase(
  buyerOrgWallet: MeshWallet,
  buyerCustomerWallet: MeshWallet,
  sellerOrgWallet: MeshWallet,
  sellerCustomerWallet: MeshWallet,
  platformWallet: MeshWallet
) {
  const provider = new BlockfrostProvider(BLOCKFROST_API_KEY);
  const params = await provider.fetchProtocolParameters();

  // Get UTxOs
  const buyerOrgUtxos = await buyerOrgWallet.getUtxos();
  const sellerCustUtxos = await sellerCustomerWallet.getUtxos();
  const platformUtxos = await platformWallet.getUtxos();

  const buyerTokenUtxo = findTokenUtxo(
    buyerOrgUtxos,
    PLATFORM_TOKEN_UNIT,
    PLATFORM_TOKEN_AMOUNT
  );
  if (!buyerTokenUtxo)
    throw new Error("Buyer org lacks sufficient platform tokens");

  const sellerTokenUtxo = findTokenUtxo(
    sellerCustUtxos,
    TOKEN_TO_PURCHASE,
    ABC_TOKEN_AMOUNT
  );
  if (!sellerTokenUtxo)
    throw new Error("Seller customer lacks sufficient ABC tokens");

  const platformAdaUtxo = findLovelaceUtxo(platformUtxos, 5_000_000n);
  if (!platformAdaUtxo) throw new Error("Platform wallet lacks sufficient ADA");

  const [buyerCustAddr, sellerOrgAddr, platformAddr] = await Promise.all([
    buyerCustomerWallet.getChangeAddress(),
    sellerOrgWallet.getChangeAddress(),
    platformWallet.getChangeAddress(),
  ]);

  // Step 1: Build Tx
  const txBuilder = new MeshTxBuilder({
    fetcher: provider,
    submitter: provider,
    params,
  });

  // Inputs
  txBuilder.txIn(
    buyerTokenUtxo.input.txHash,
    buyerTokenUtxo.input.outputIndex,
    buyerTokenUtxo.output.amount,
    buyerTokenUtxo.output.address
  );
  txBuilder.txIn(
    sellerTokenUtxo.input.txHash,
    sellerTokenUtxo.input.outputIndex,
    sellerTokenUtxo.output.amount,
    sellerTokenUtxo.output.address
  );
  txBuilder.txIn(
    platformAdaUtxo.input.txHash,
    platformAdaUtxo.input.outputIndex,
    platformAdaUtxo.output.amount,
    platformAdaUtxo.output.address
  );

  // Outputs
  txBuilder.txOut(buyerCustAddr, [
    { unit: TOKEN_TO_PURCHASE, quantity: ABC_TOKEN_AMOUNT.toString() },
    { unit: "lovelace", quantity: "1600000" }, // min ADA
  ]);

  txBuilder.txOut(sellerOrgAddr, [
    { unit: PLATFORM_TOKEN_UNIT, quantity: PLATFORM_TOKEN_AMOUNT.toString() },
    { unit: "lovelace", quantity: "3000000" }, // min ADA
  ]);
  const buyerTokenQty = BigInt(
    buyerTokenUtxo.output.amount.find((a) => a.unit === PLATFORM_TOKEN_UNIT)
      ?.quantity ?? "0"
  );
  const buyerTokenLeft = buyerTokenQty - PLATFORM_TOKEN_AMOUNT;

  // Return leftover tokens to buyer org if needed
  if (buyerTokenLeft > 0n) {
    txBuilder.txOut(await buyerOrgWallet.getChangeAddress(), [
      { unit: PLATFORM_TOKEN_UNIT, quantity: buyerTokenLeft.toString() },
      { unit: "lovelace", quantity: "3000000" },
    ]);
  }

  // Set change to platform wallet (pays fee)
  txBuilder.changeAddress(platformAddr);

  // Step 2: Sign
  const unsigned = await txBuilder.complete();
  const partial = await buyerOrgWallet.signTx(unsigned, true);
  const sellerPartial = await sellerCustomerWallet.signTx(partial, true);
  const fullySigned = await platformWallet.signTx(sellerPartial, true);

  // Step 3: Submit
  const txHash = await platformWallet.submitTx(fullySigned);
  console.log("✅ Transaction submitted:", txHash);
  return txHash;
}

const main = async () => {
  const blockchainProvider = new BlockfrostProvider(
    "preprod1HoQffOJRmGBGpHJhKPgi2bNMMoR24CC"
  );
  // BUYER ABCD
  const buyerOrgPrivateKey =
    "xprv1kruke34tx2hv2acacajhtcsn274sdt5jkunj3m7qhkr3xev3gpt2vkjvtwp7sgrysl7xjgzzy486j2xsfhezgpum5qppsjug9m0p9hn675f2m39zdflhflnjkhvu4k7v7vvf3d8ps4dfuslwvhe6zzc7jqtm79wd";
  const buyerCustomerPrivateKey =
    "xprv1qqls0n4yck6n0n7pat4238lmuvx9rly3hehxg7y9xph6raku83ws04l6v7daxyq9dlycpr0dxwnpx9lfqfrnahtwwvh7z706z7jy5yjy0ahmxz4jj207es9z7xxslatezlydf79682d797e888hz66f2c5zs4uaz";

  // SELLER Check Sammy
  const sellerOrgPrivateKey =
    "xprv1wzwkwpt962vr5pqpn4xt3a2mlahchynztp7ckg0xrdkv4kg5qdtrtrlas4820psvxdpskdrsld9dekzsv2ju4lejwr9xjsuncasyy9m77k0dxc52aalrrj55rwwhq92kjws34za2ajm42k9qwqfzz6093g65s47x";
  const sellerCustomerPrivateKey =
    "xprv1pzry7x5krvyuhcvqsa8u5p4zd4cxrwuemkur6y8zldx6cpx4weyuwk30e0kmax4r9a05k225fzm3agzc984dktm2nwp04yg2jx6lkhzchgu0jxyysldg00249p03yxdd4dhqd0vv9weruanw6jk76w5awvrnjl2u";

  //platform private key
  const platformWalletPrivateKey =
    "xprv17z8p0na6uss3l2guls6eg9y54purtjgqjyyl06ckqez27sf7yfvfpxsy5z3043nghk0ke735eev3r4hvv3k3relxsgsrg8kq7pgc858q7al3vcdhkjzqkfa3jkj9g9vh53s4krzzg7dctyeemvpmc8wuk5w7ddyj";
  const buyerOrgWallet: MeshWallet = new MeshWallet({
    networkId: 0, // 0: testnet, 1: mainnet
    fetcher: blockchainProvider,
    submitter: blockchainProvider,
    key: {
      type: "root",
      bech32: buyerOrgPrivateKey as string,
    },
  });
  const buyerCustomerWalletAddr: MeshWallet = new MeshWallet({
    networkId: 0, // 0: testnet, 1: mainnet
    fetcher: blockchainProvider,
    submitter: blockchainProvider,
    key: {
      type: "root",
      bech32: buyerCustomerPrivateKey as string,
    },
  });
  const sellerOrgWalletAddr: MeshWallet = new MeshWallet({
    networkId: 0, // 0: testnet, 1: mainnet
    fetcher: blockchainProvider,
    submitter: blockchainProvider,
    key: {
      type: "root",
      bech32: sellerOrgPrivateKey as string,
    },
  });
  const sellerCustomerWallet: MeshWallet = new MeshWallet({
    networkId: 0, // 0: testnet, 1: mainnet
    fetcher: blockchainProvider,
    submitter: blockchainProvider,
    key: {
      type: "root",
      bech32: sellerCustomerPrivateKey as string,
    },
  });

  const platformWallet: MeshWallet = new MeshWallet({
    networkId: 0, // 0: testnet, 1: mainnet
    fetcher: blockchainProvider,
    submitter: blockchainProvider,
    key: {
      type: "root",
      bech32: platformWalletPrivateKey as string,
    },
  });

  console.log("Buyer Org Address:", await buyerOrgWallet.getChangeAddress());
  console.log(
    "Buyer Customer Address:",
    await buyerCustomerWalletAddr.getChangeAddress()
  );
  console.log(
    "Seller Org Address:",
    await sellerOrgWalletAddr.getChangeAddress()
  );
  console.log(
    "Seller Customer Address:",
    await sellerCustomerWallet.getChangeAddress()
  );
  console.log("Platform Address:", await platformWallet.getChangeAddress());

  console.log("\nPerforming marketplace purchase...\n");
  const txHash = await performMarketplacePurchase(
    buyerOrgWallet,
    buyerCustomerWalletAddr,
    sellerOrgWalletAddr,
    sellerCustomerWallet,
    platformWallet
  );

  console.log("Transaction Hash:", txHash);
};

main().catch(console.error);
