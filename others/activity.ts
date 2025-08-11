import { BlockfrostProvider, MeshWallet } from "@meshsdk/core";

interface AssetActivity {
  tx_hash: string;
  block_time: number;
  type: "mint" | "burn" | "transfer";
  quantity: bigint;
  senders: string[];
  receivers: string[];
  explorer: string; // URL to the transaction on CardanoScan
  formatted_time: string; // Human-readable date
}

const settings = {
  blockchain: {
    blockfrostApiKey: "preprod1HoQffOJRmGBGpHJhKPgi2bNMMoR24CC", // Replace with your actual Blockfrost API key
  },
};

export async function getAssetActivitiesPage(
  assetId: string,
  page: number = 1,
  count: number = 10
): Promise<AssetActivity[]> {
    const BF_BASE = "https://cardano-preprod.blockfrost.io/api/v0";
const BF_HEADERS = {
  project_id: "preprod1HoQffOJRmGBGpHJhKPgi2bNMMoR24CC"
};

  const url = `${BF_BASE}/assets/${assetId}/transactions?page=${page}&count=${count}&order=desc`;
  const res = await fetch(url, { headers: BF_HEADERS });
  if (!res.ok) throw new Error(`Failed to fetch tx page (${res.status})`);

  const txList: { tx_hash: string; block_time: number }[] = await res.json();

  const activities: AssetActivity[] = [];

  for (const { tx_hash, block_time } of txList) {
    const utxoRes = await fetch(`${BF_BASE}/txs/${tx_hash}/utxos`, {
      headers: BF_HEADERS
    });
    if (!utxoRes.ok) continue;

    const utxo = await utxoRes.json();
    const inputQty = sumAssetQty(utxo.inputs, assetId);
    const outputQty = sumAssetQty(utxo.outputs, assetId);

    let type: AssetActivity["type"];
    let qty: bigint;

    if (inputQty === 0n && outputQty > 0n) {
      type = "mint";
      qty = outputQty;
    } else if (inputQty > 0n && outputQty === 0n) {
      type = "burn";
      qty = inputQty;
    } else {
      type = "transfer";
      qty = outputQty;
    }

const senderSet = new Set(utxo.inputs.map((i: any) => i.address));

const receivers = Array.from(new Set(
  utxo.outputs
    .filter((o: any) =>
      o.amount?.some((a: any) => a.unit === assetId) &&
      !senderSet.has(o.address) // exclude change address
    )
    .map((o: any) => o.address)
));


activities.push({
  tx_hash,
  block_time,
  type,
  quantity: qty,
  senders: Array.from(senderSet) as string[],
  receivers: receivers as string[],
  explorer:`https://preprod.cardanoscan.io/transaction/${tx_hash}`,
  formatted_time: new Date(block_time * 1000).toLocaleString()

});

  }

  return activities;
}

function sumAssetQty(entries: any[], unit: string): bigint {
  let total = 0n;
  for (const e of entries) {
    const match = e.amount?.find((a: any) => a.unit === unit);
    if (match) total += BigInt(match.quantity);
  }
  return total;
}

  function getAssetUnit(policyId: string, assetName: string): string {
  const assetNameHex = Buffer.from(assetName, 'utf8').toString('hex');
  return policyId + assetNameHex;
}
const main = async () => {
  const blockchainProvider = new BlockfrostProvider(settings.blockchain.blockfrostApiKey);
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
 const policyId = 'd18b0b8c52f49ed7ed2c00eb770469d3ec7a3cafdaad2ec7ac31a048';
    const assetName = 'XYZ'
    const assetUnit = getAssetUnit(policyId,assetName)
  console.log('assetUnit:', assetUnit); 
  const page = 1;
 const count = 5;
  const activities = await getAssetActivitiesPage(assetUnit, page,count);
    console.log("Asset Activities:", activities);
};

main().catch(console.error);
