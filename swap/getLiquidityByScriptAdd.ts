import { BlockfrostProvider } from "@meshsdk/core";

const BLOCKFROST_API_KEY = "preprod1HoQffOJRmGBGpHJhKPgi2bNMMoR24CC";
import { scriptAddress } from "./swap-contract";
const paymentCredHash = scriptAddress.paymentCreds.hash;
console.log("Payment Credential Hash:", paymentCredHash.toString());
// const scriptAddress = "addr_test1w..."; // your swap script address

async function getLiquidityAtScriptAddress() {
  const provider = new BlockfrostProvider(BLOCKFROST_API_KEY);

  const utxos = await provider.fetchAddressUTxOs(scriptAddress.toString());
  if (utxos.length === 0) {
    console.log("No UTxOs found at the script address.");
    return;
  }
  for (const utxo of utxos) {
    console.log("UTxO:");
    console.log("Tx Hash:", utxo.input.txHash);
    console.log("Output Index:", utxo.input.outputIndex);
    console.log("Amount:", utxo.output.amount);

    if (utxo.output.plutusData) {
      console.log("Datum (PlutusData):", utxo.output.plutusData);
    } else if (utxo.output.dataHash) {
      console.log("Datum Hash:", utxo.output.dataHash);
    }

    console.log("---------------");
  }
}

const main = async () => {
  await getLiquidityAtScriptAddress();
};

main().catch(console.error);
