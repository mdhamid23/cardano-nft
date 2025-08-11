import { BlockfrostProvider, MeshWallet, IWallet } from "@meshsdk/core";
import {
  Address,
  Value,
  Hash28,
  TxBuilder,
  UTxO,
} from "@harmoniclabs/plu-ts";
import { fromHex } from "@harmoniclabs/uint8array-utils";
import { BlockfrostPluts } from "@harmoniclabs/blockfrost-pluts";

const BLOCKFROST_API_KEY = "preprod1HoQffOJRmGBGpHJhKPgi2bNMMoR24CC";
const PRIVATE_KEY = "xprv17z8p0na6uss3l2guls6eg9y54purtjgqjyyl06ckqez27sf7yfvfpxsy5z3043nghk0ke735eev3r4hvv3k3relxsgsrg8kq7pgc858q7al3vcdhkjzqkfa3jkj9g9vh53s4krzzg7dctyeemvpmc8wuk5w7ddyj";

// Addresses
const SENDER_ADDR = "addr_test1qqt3mu32vl7fkuxezfx4u8gcs6frhdlx36xzrawnktmwn4t2xnjwagshpjtt0wrfdrr2nha8t25rl2rtez633tdpvjesx3fe4y";
const RECIPIENT_ADDR = "addr_test1qqz9nngrv9zzuvfaqyza9r444ktduvljp3y3wf80r9fylctd0ltxtx8e2lu76u4sk5mpc4xv4myknwqtgwqnjqhl9nssudhfza";

// Token info
const POLICY_ID = new Hash28("d18b0b8c52f49ed7ed2c00eb770469d3ec7a3cafdaad2ec7ac31a048");
const TOKEN_NAME = "XYZ";
const SEND_AMOUNT = 1000n;

async function getMinimumRequiredFee(unsignedCborHex: string): Promise<bigint> {
  const response = await fetch("https://cardano-preprod.blockfrost.io/api/v0/txs/evaluate ", {
    method: "POST",
    headers: {
      project_id: BLOCKFROST_API_KEY,
      "Content-Type": "application/cbor"
    },
    body: Buffer.from(unsignedCborHex, "hex")
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Failed to evaluate tx for fee: ${errText}`);
  }

  const result = await response.json();
  const feeText = result[0]?.result?.mem;
  if (!feeText) {
    throw new Error("Could not extract fee from evaluation");
  }

  return BigInt(feeText);
}

async function main() {
  console.log("🚀 Starting test token transfer...");

  const provider = new BlockfrostProvider(BLOCKFROST_API_KEY);
  const wallet = new MeshWallet({
    networkId: 0,
    fetcher: provider,
    submitter: provider,
    key: {
      type: "root",
      bech32: PRIVATE_KEY,
    },
  });

  // Get UTxOs
  const utxos = await wallet.getUtxos();
  console.log(`📦 Found ${utxos.length} UTxOs`);

  const assetUnit = POLICY_ID.toString() + Buffer.from(TOKEN_NAME).toString("hex");

  // Hardcoded UTxO containing the token
  const tokenUtxo = utxos.find(u => {
    return u.output.amount.some(a => a.unit === assetUnit);
  });

  if (!tokenUtxo) throw new Error("No token UTxO found");

  // Select ADA UTxOs (excluding token UTxO)
  const adaUtxos = utxos
    .filter(u => u !== tokenUtxo && BigInt(u.output.amount[0].quantity) > 2_000_000n)
    .slice(0, 5);

  if (adaUtxos.length < 1) throw new Error("Need at least one ADA UTxO");

  // Convert to plu-ts UTxOs
  const plutsTokenUtxo = toPlutsUtxo(tokenUtxo);
  const plutsAdaUtxos = adaUtxos.map(toPlutsUtxo);

  // Build transaction
  const bf = new BlockfrostPluts({ projectId: BLOCKFROST_API_KEY });
  const params = await bf.epochsLatestParameters();
  if (!params) throw new Error("Failed to get protocol parameters");

  const builder = new TxBuilder(params);

  const tokenValue = Value.singleAsset(POLICY_ID, Buffer.from(TOKEN_NAME, "utf8"), SEND_AMOUNT);
  const recipientAddr = Address.fromString(RECIPIENT_ADDR);

  const output = {
    address: recipientAddr,
    value: Value.add(Value.lovelaces(2_500_000n), tokenValue),
  };

  const inputs = [{ utxo: plutsTokenUtxo }, ...plutsAdaUtxos.map(utxo => ({ utxo }))];

  const unsigned = await builder.build({
    inputs,
    outputs: [output],
    changeAddress: Address.fromString(SENDER_ADDR),
  });

  // 🔍 Ask Blockfrost what the minimum required fee is
  const unsignedCborHex = unsigned.toCbor().toString();
  const minFee = await getMinimumRequiredFee(unsignedCborHex);
  console.log("💰 Minimum required fee:", minFee.toString());

  // Rebuild with correct fee
  let attempt = 0;
let tx;
let success = false;

while (!success && attempt < 5) {
  try {
    tx = await builder.build({
      inputs,
      outputs: [output],
      changeAddress: Address.fromString(SENDER_ADDR),
    });

    console.log(`🔢 Attempt ${attempt + 1}: Calculated fee:`, tx.body().fee.toString());
    success = true;
  } catch (e) {
    // Increase ADA sent to recipient slightly
    const extraAda = Value.lovelaces(BigInt(500_000 * (attempt + 1)));
    output.value = Value.add(extraAda, tokenValue);
    console.log(`🔁 Rebuilding tx with more ADA in output (attempt ${++attempt})`);
  }
}

if (!tx) throw new Error("Failed to build transaction after multiple attempts");
}

function toPlutsUtxo(u: any): UTxO {
  return new UTxO({
    utxoRef: {
      id: u.input.txHash,
      index: u.input.outputIndex,
    },
    resolved: {
      address: Address.fromString(u.output.address),
      value: toPlutsValue(u.output.amount),
      datum: undefined,
      refScript: undefined,
    },
  });
}

function toPlutsValue(units: any[]): Value {
  return units
    .map(({ unit, quantity }): Value => {
      if (unit === 'lovelace') {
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

main().catch(console.error);