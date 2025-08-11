import { BlockfrostProvider, MeshWallet } from "@meshsdk/core";

export interface UnitTotals {
  unit     : string;   // "lovelace" or policyId+assetNameHex
  sent     : bigint;   // total quantity the address spent in this tx
  received : bigint;   // total quantity the address received
  net      : bigint;   // received – sent (pos = in, neg = out)
}

export interface AddressActivity {
  tx_hash       : string;
  block_time    : number;
  direction     : "in" | "out" | "self";
  totals        : UnitTotals[];
  explorer      : string;
  formatted_time: string;
}

/* UI-ready */
export interface FeedItem {
  tx_hash : string;
  when    : string;                 // "16:02:33" or "04 Jul 2025"
  label   : "Sent" | "Received" | "Self";
  ada     : number;                 // ± ADA (2 dp)
  usd     : number;                 // ± USD (2 dp)
  explorer: string;                 // CardanoScan link
}

/**********************************************************************
 *  Constants
 *********************************************************************/

const BF_BASE    = "https://cardano-preprod.blockfrost.io/api/v0";
const BF_HEADERS = { project_id: "preprod1HoQffOJRmGBGpHJhKPgi2bNMMoR24CC" };

/**********************************************************************
 *  Helpers
 *********************************************************************/

const convertLovelaceToAda = (lovelace: bigint) =>
  Number(lovelace) / 1_000_000;

async function getAdaPriceUsd(): Promise<number> {
  try {
    const res  = await fetch(
      "https://api.coingecko.com/api/v3/simple/price?ids=cardano&vs_currencies=usd"
    );
    const data = await res.json();
    return data.cardano.usd as number;
  } catch {
    return 0;                      // fallback if Coingecko fails
  }
}

/**********************************************************************
 *  1. Raw address activity  (paged)
 *********************************************************************/

export async function getAddressActivitiesPage(
  address: string,
  page    = 1,
  count   = 10
): Promise<AddressActivity[]> {

  const pageURL =
    `${BF_BASE}/addresses/${address}/transactions?page=${page}&count=${count}&order=desc`;

  const pageRes = await fetch(pageURL, { headers: BF_HEADERS });
  if (!pageRes.ok) throw new Error(`Address tx page failed (${pageRes.status})`);

  const hashes: { tx_hash: string; block_time: number }[] = await pageRes.json();
  const rows: AddressActivity[] = [];

  for (const { tx_hash, block_time } of hashes) {

    const utxoRes = await fetch(`${BF_BASE}/txs/${tx_hash}/utxos`, { headers: BF_HEADERS });
    if (!utxoRes.ok) continue;              // skip if Blockfrost glitch

    const utx: { inputs: any[]; outputs: any[] } = await utxoRes.json();

    /* ── aggregate sent / received by unit ────────────────────────── */
    const sentMap     = new Map<string,bigint>();
    const receivedMap = new Map<string,bigint>();

    for (const i of utx.inputs) {
      if (i.address !== address) continue;
      for (const a of i.amount) {
        const prev = sentMap.get(a.unit) ?? 0n;
        sentMap.set(a.unit, prev + BigInt(a.quantity));
      }
    }
    for (const o of utx.outputs) {
      if (o.address !== address) continue;
      for (const a of o.amount) {
        const prev = receivedMap.get(a.unit) ?? 0n;
        receivedMap.set(a.unit, prev + BigInt(a.quantity));
      }
    }

    /* ── build totals array ───────────────────────────────────────── */
    const units = new Set([...sentMap.keys(), ...receivedMap.keys()]);
    const totals: UnitTotals[] = [...units].map(u => ({
      unit : u,
      sent : sentMap.get(u)     ?? 0n,
      received: receivedMap.get(u) ?? 0n,
      net  : (receivedMap.get(u) ?? 0n) - (sentMap.get(u) ?? 0n)
    }));

    /* ── classify direction ───────────────────────────────────────── */
    let direction: "in" | "out" | "self";
    if (sentMap.size && receivedMap.size) direction = "self";
    else if (sentMap.size)                direction = "out";
    else                                  direction = "in";

    rows.push({
      tx_hash,
      block_time,
      direction,
      totals,
      explorer : `https://preprod.cardanoscan.io/transaction/${tx_hash}`,
      formatted_time: new Date(block_time * 1000).toLocaleString()
    });
  }

  return rows;
}

/**********************************************************************
 *  2. Formatter for UI
 *********************************************************************/

export async function formatFeed(
  rows          : AddressActivity[],
  adaUsdPrice?  : number               // allow caller to pass cached quote
): Promise<FeedItem[]> {

  const price = adaUsdPrice ?? await getAdaPriceUsd();

  return rows.map(r => {
    const lovelaceNet = r.totals.find(t => t.unit === "lovelace")?.net ?? 0n;
    const ada = +convertLovelaceToAda(lovelaceNet).toFixed(2);
    const usd = +( (ada * price).toFixed(2) );

    /* timestamp: show time if today, else short date */
    const d     = new Date(r.block_time * 1000);
    const today = new Date(); today.setHours(0,0,0,0);
    const when  = d < today
      ? d.toLocaleDateString(undefined, { day:"2-digit", month:"short", year:"numeric" })
      : d.toLocaleTimeString(undefined, { hour:"2-digit", minute:"2-digit", second:"2-digit" });

    let label: "Sent" | "Received" | "Self";
    if (ada > 0)      label = "Received";
    else if (ada < 0) label = "Sent";
    else              label = "Self";

    return { tx_hash: r.tx_hash, when, label, ada, usd, explorer: r.explorer };
  });
}

const main = async () => {
  const blockchainProvider = new BlockfrostProvider("preprod1HoQffOJRmGBGpHJhKPgi2bNMMoR24CC");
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
  const address = wallet.getChangeAddress();
  const balance = await wallet.getBalance();
  console.log("balance", balance);
 const policyId = 'd18b0b8c52f49ed7ed2c00eb770469d3ec7a3cafdaad2ec7ac31a048';
  const page = 1;
 const count = 50;
  const rawRows = await getAddressActivitiesPage(address, page, count);
  const feed    = await formatFeed(rawRows);

  console.log(feed);
};

main().catch(console.error);
