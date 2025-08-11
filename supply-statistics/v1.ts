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
  compile,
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

function sumAssetQty(entries: any[], unit: string): bigint {
  let total = 0n;
  for (const e of entries) {
    const match = e.amount?.find((a: any) => a.unit === unit);
    if (match) total += BigInt(match.quantity);
  }
  return total;
}

export async function getTokenSupplyOverLast7Days(
  tokenSymbol: string,
  policyId: string,
  days = 7
): Promise<Array<{ date: string; supply: bigint }>> {
  const BASE = "https://cardano-preprod.blockfrost.io/api/v0";
  const HEADERS = { project_id: BLOCKFROST_API_KEY };
  const assetNameHex = Buffer.from(tokenSymbol).toString("hex");
  const assetId = `${policyId}${assetNameHex}`;

  let page = 1;
  let history: {
    tx_hash: string;
    amount: string;
    action: "minted" | "burned";
    block_time: number;
  }[] = [];

  while (true) {
    const res = await fetch(
      `${BASE}/assets/${assetId}/history?page=${page}&count=100&order=asc`,
      { headers: HEADERS }
    );
    if (!res.ok) break;

    const data = await res.json();
    if (data.length === 0) break;

    history = history.concat(data);
    if (data.length < 100) break;
    page++;
  }

  // Accumulate supply per date
  const dateMap = new Map<string, bigint>();
  let runningTotal = 0n;

  for (const h of history) {
    const txRes = await fetch(`${BASE}/txs/${h.tx_hash}`, { headers: HEADERS });
    if (!txRes.ok) {
      console.warn(`Failed to fetch block_time for tx: ${h.tx_hash}`);
      continue;
    }

    const txData = await txRes.json();
    const blockTime = txData.block_time;
    if (!blockTime || isNaN(blockTime)) {
      console.warn(`Invalid block_time for tx: ${h.tx_hash}`, txData);
      continue;
    }

    const delta = h.action === "minted" ? BigInt(h.amount) : -BigInt(h.amount);
    runningTotal += delta;

    const dateStr = new Date(blockTime * 1000).toISOString().split("T")[0];
    dateMap.set(dateStr, runningTotal);
  }

  // Fill in last N days
  const today = new Date();
  const results: Array<{ date: string; supply: bigint }> = [];

  for (let i = days - 1; i >= 0; i--) {
    const date = new Date(today);
    date.setDate(today.getDate() - i);
    const dateStr = date.toISOString().split("T")[0];

    // Find most recent supply before or on this date
    let latestSupply: bigint = 0n;
    for (const [d, val] of dateMap.entries()) {
      if (d <= dateStr) {
        if (!latestSupply || d > dateStr) latestSupply = val;
        latestSupply = val;
      }
    }

    results.push({ date: dateStr, supply: latestSupply });
  }

  return results;
}

const main = async () => {
  const res = await getTokenSupplyOverLast7Days(
    "PLT",
    "d18b0b8c52f49ed7ed2c00eb770469d3ec7a3cafdaad2ec7ac31a048",
    7
  );
  console.log("Token supply over last 7 days:", res);
};

main().catch(console.error);
