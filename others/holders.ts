import { BlockfrostProvider, MeshWallet } from "@meshsdk/core";

interface TokenHolder {
  address  : string;
  quantity : string;   // raw on-chain amount (no decimals removed)
  percent  : number;   // share of total supply, e.g. 12.34
}
const BF_BASE = "https://cardano-preprod.blockfrost.io/api/v0";
const BF_HEADERS = {
  project_id: "preprod1HoQffOJRmGBGpHJhKPgi2bNMMoR24CC"
};

export async function getTokenHolders(
  assetId : string,
  page    = 1,
  count   = 100
): Promise<TokenHolder[]> {

  /* ── 1. total supply (needed for %) ─────────────────────────────── */
  const assetRes = await fetch(`${BF_BASE}/assets/${assetId}`, { headers: BF_HEADERS });
  if (!assetRes.ok) throw new Error(`Failed to fetch asset details (${assetRes.status})`);
  const assetJson = await assetRes.json();
  const totalSupply = BigInt(assetJson.quantity);            // on-chain total

  /* ── 2. full holders list (Blockfrost already sorts desc) ───────── */
  const holdersRes = await fetch(
    `${BF_BASE}/assets/${assetId}/addresses?page=1&count=100`,  // 10k = BF max
    { headers: BF_HEADERS }
  );
  if (!holdersRes.ok) throw new Error(`Failed to fetch token holders (${holdersRes.status})`);

  const all = (await holdersRes.json() as any[]).map(h => ({
    address  : h.address as string,
    quantity : BigInt(h.quantity)
  }));

  /* ── 3. slice the requested page & add percentage ───────────────── */
  const offset = (page - 1) * count;
  return all
    .slice(offset, offset + count)
    .map(h => ({
      address : h.address,
      quantity: h.quantity.toString(),
      percent : Number((h.quantity * 10_000n) / totalSupply) / 100      // two dp
    }));
}

  function getAssetUnit(policyId: string, assetName: string): string {
  const assetNameHex = Buffer.from(assetName, 'utf8').toString('hex');
  return policyId + assetNameHex;
}
const main = async () => {
  const blockchainProvider = new BlockfrostProvider("preprod1HoQffOJRmGBGpHJhKPgi2bNMMoR24CC"); // Replace with your actual Blockfrost API key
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
 const count = 10;
  const activities = await getTokenHolders(assetUnit, page,count);
    console.log("Asset Activities:", activities);
  console.log(999994956 > 1000000000);
};

main().catch(console.error);
