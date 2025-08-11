import {
  IWallet,
  Transaction,
  BlockfrostProvider,
  MeshWallet,
  Data,
} from "@meshsdk/core";

const BLOCKFROST_API_KEY = "preprod1HoQffOJRmGBGpHJhKPgi2bNMMoR24CC";
const SWAP_SCRIPT_ADDRESS =
  "addr_test1wra403zyv7gea6jd3fendgxeutgwatfqhfkkr5t5ztq0yegdpglr8";

export async function addLiquidity(
  wallet: IWallet,
  tokenUnit: string,
  amount: bigint
): Promise<string> {
  const blockchainProvider = new BlockfrostProvider(BLOCKFROST_API_KEY);

  const utxos = await wallet.getUtxos();
  if (utxos.length === 0) throw new Error("No UTxOs in wallet");

  // ✅ Check available token balance
  let available = 0n;
  for (const utxo of utxos) {
    for (const asset of utxo.output.amount) {
      if (asset.unit === tokenUnit) {
        available += BigInt(asset.quantity);
      }
    }
  }

  if (available < amount) {
    throw new Error("Not enough token balance to add liquidity.");
  }

  // Get one of the wallet's addresses to derive the public key hash for the datum
  const usedAddresses = await wallet.getUsedAddresses();
  const pkh = usedAddresses[0]; // Using the first used address as an example for the datum

  // Define the datum. The structure depends on your smart contract's logic.
  // For this example, we'll use a simple datum: the public key hash of the provider.
  const liquidityProviderDatum: Data = pkh;

  const tx = new Transaction({
    initiator: wallet,
  });

  // CORRECTED: Use `sendAssets` and provide the datum within the recipient object.
  // This single call sends both the token and the ADA (lovelace) along with the datum.
  tx.sendAssets(
    {
      address: SWAP_SCRIPT_ADDRESS,
      datum: {
        value: liquidityProviderDatum,
        inline: true, // Use an inline datum
      },
    },
    [
      {
        unit: "lovelace",
        quantity: "2000000", // 2 ADA
      },
      {
        unit: tokenUnit,
        quantity: amount.toString(),
      },
    ]
  );

  // Build, sign, submit
  const unsignedTx = await tx.build();
  const signedTx = await wallet.signTx(unsignedTx);
  const txHash = await wallet.submitTx(signedTx);

  console.log("Liquidity added with txHash:", txHash);
  return txHash;
}

const main = async () => {
  const blockchainProvider = new BlockfrostProvider(BLOCKFROST_API_KEY);
  const privateKey =
    "xprv1wzwkwpt962vr5pqpn4xt3a2mlahchynztp7ckg0xrdkv4kg5qdtrtrlas4820psvxdpskdrsld9dekzsv2ju4lejwr9xjsuncasyy9m77k0dxc52aalrrj55rwwhq92kjws34za2ajm42k9qwqfzz6093g65s47x";

  const wallet = new MeshWallet({
    networkId: 0, // 0: testnet, 1: mainnet
    fetcher: blockchainProvider,
    submitter: blockchainProvider,
    key: {
      type: "root",
      bech32: privateKey as string,
    },
  });
  const address = await wallet.getChangeAddress();
  console.log("Wallet address:", address);
  console.log(" wallet balance...", await wallet.getBalance());
  const txhash = await addLiquidity(
    wallet,
    "d18b0b8c52f49ed7ed2c00eb770469d3ec7a3cafdaad2ec7ac31a048504c54",
    10000n
  );
  console.log("Transaction Hash:", txhash);
};

main().catch(console.error);
