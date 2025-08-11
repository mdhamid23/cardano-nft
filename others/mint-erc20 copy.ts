import {
    BlockfrostProvider,
    IWallet,
    MeshWallet,
    Transaction,
  } from "@meshsdk/core";
  import { Asset, UTxO as MeshUTxO } from "@meshsdk/core";
  import {
    Address,
    jsonToMetadata,
    TxBuilder,
    TxMetadata,
    Value,
    Credential,
    PScriptContext,
    pfn,
    passert,
    compile,
    Script,
    ScriptType,
    UTxO,
    Hash28,
    Hash32,
    dataFromCbor,
    unit,
  } from "@harmoniclabs/plu-ts";
  import { fromHex } from "@harmoniclabs/uint8array-utils";
  import { BlockfrostPluts } from "@harmoniclabs/blockfrost-pluts";
  import { writeFile } from "fs/promises";
  

declare global {
    interface BigInt {
      toJSON(): String;
    }
  }
  
  BigInt.prototype.toJSON = function () {
    return String(this);
  };
  
  const MNEMONIC =
    "weird tissue tobacco danger term found crash sing crystal album will detail alarm knee bubble name orphan word myth manual excess enact wish survey";
  const BLOCKFROST_API_KEY = "preprod1HoQffOJRmGBGpHJhKPgi2bNMMoR24CC";

  // 🛠️ Converts Mesh SDK Asset[] to Plu-ts Value
  function toPlutsValue(units: Asset[]): Value {
    return units
      .map(({ unit, quantity }): Value => {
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
  
  // 🛠️ Converts Mesh UTxO to Plu-ts UTxO
  function toPlutsUtxo(u: MeshUTxO): UTxO {
    return new UTxO({
      utxoRef: {
        id: u.input.txHash,
        index: u.input.outputIndex,
      },
      resolved: {
        address: Address.fromString(u.output.address),
        value: toPlutsValue(u.output.amount),
        datum:
          u.output.plutusData !== undefined
            ? dataFromCbor(u.output.plutusData)
            : u.output.dataHash !== undefined
              ? new Hash32(u.output.dataHash)
              : undefined,
        refScript:
          u.output.scriptRef !== undefined
            ? new Script("PlutusScriptV2", fromHex(u.output.scriptRef))
            : undefined,
      },
    });
  }
  
  // 🛠️ Define Plutus V3 contract for minting
const contract = pfn(
  [PScriptContext.type],
  unit,
)(({ redeemer, tx, purpose }) => {
  return passert.$(true);
});
  const compiledContract = compile(contract);
  
  // 🛠️ Create Plutus V3 Script
  const script = new Script(ScriptType.PlutusV3, compiledContract);
  const scriptTestnetAddr = new Address(
    "testnet",
    Credential.script(script.hash)
  );
  
  // 🌟 Main Function to Mint ERC-20-like Token
  export async function mintERC20(wallet: IWallet, projectId: string) {
    const recipient = Address.fromString(await wallet.getChangeAddress());
    const Blockfrost = new BlockfrostPluts({ projectId });
  
    // 🔍 Fetch Protocol Parameters
    const parameters = await Blockfrost.epochsLatestParameters();
    if (!parameters) throw new Error("Invalid protocol parameters");
    const txBuilder = new TxBuilder(parameters);
  
    // 🔍 Fetch UTxOs
    const meshUtxos = await wallet.getUtxos();
    const myUTxOs = meshUtxos.map(toPlutsUtxo);
    if (myUTxOs.length === 0) throw new Error("No UTxOs available");
  
    // 🛠️ Find a UTxO with enough ADA
    const utxo = myUTxOs.find((u) => u.resolved.value.lovelaces > 15_000_000);
    if (!utxo) throw new Error("Not enough ADA for minting");
  
    // 🏦 Token Details
    const tokenName = "MyToken"; // Token Name
    const tokenSupply = 1300000n; // Mint 1,000,000 tokens
    const policyIdStr = scriptTestnetAddr.paymentCreds.hash.toString();
  
    // 🏷️ Metadata (CIP-20)
    const metadata = new TxMetadata({
      20: jsonToMetadata({
        [policyIdStr]: {
          [tokenName]: {
            name: tokenName,
            decimals: 6, // ERC-20 tokens often use 6 decimals
            description: "My ERC-20-like Token on Cardano",
            symbol: "MYT",
          },
        },
      }),
    });
  
    // 🔄 Build Transaction
    const unsignedTx = txBuilder.buildSync({
      inputs: [{ utxo }],
      changeAddress: recipient,
      collaterals: [utxo],
  
      collateralReturn: {
        address: utxo.resolved.address,
        value: Value.sub(utxo.resolved.value, Value.lovelaces(10_000_000)),
      },
  
      mints: [
        {
          value: Value.singleAsset(
            scriptTestnetAddr.paymentCreds.hash,
            Buffer.from(tokenName),
            tokenSupply
          ),
          script: {
            inline: script,
            policyId: scriptTestnetAddr.paymentCreds.hash,
            redeemer: recipient.toData(),
          },
        },
      ],
  
      metadata: metadata,
    });
  
    // 📝 Save unsigned TX
    await writeFile("unsigned-tx.txt", unsignedTx.toCbor().toString());
  
    // 🔏 Sign TX
    const txStr = await wallet.signTx(unsignedTx.toCbor().toString());
    await writeFile("signed-tx.txt", txStr);
  
    // 🚀 Submit TX to Blockchain
    const res = await fetch("https://preprod.koios.rest/api/v1/ogmios", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        method: "submitTransaction",
        params: { transaction: { cbor: txStr } },
      }),
    });
  
    return await res.json();
  }

  export async function getMyNativeTokens(wallet: IWallet) {
    const utxos = await wallet.getUtxos();
    
    // Extract all assets except ADA (Lovelace)
    const nativeTokens: Record<string, bigint> = {};
  
    for (const utxo of utxos) {
      for (const asset of utxo.output.amount) {
        if (asset.unit !== "lovelace") {
          nativeTokens[asset.unit] =
            (nativeTokens[asset.unit] || 0n) + BigInt(asset.quantity);
        }
      }
    }
  
    return nativeTokens;
  }
  function decodeTokenNames(tokens: Record<string, bigint>) {
    const decodedTokens: Record<string, { policyId: string; balance: bigint }> = {};
  
    for (const tokenHex in tokens) {
      const balance = tokens[tokenHex];
  
      // Extract policy ID and asset name (policy ID is always first 56 characters)
      const policyId = tokenHex.slice(0, 56);
      const assetNameHex = tokenHex.slice(56); // Remaining characters
  
      // Convert hex-encoded asset name to string
      let assetName: string;
      try {
        assetName = Buffer.from(assetNameHex, "hex").toString("utf-8");
      } catch (error) {
        assetName = `Unknown (Hex: ${assetNameHex})`; // Handle decoding errors
      }
  
      // Store decoded result
      decodedTokens[assetName] = { policyId, balance };
    }
  
    return decodedTokens;
  }
  
  export async function sendNativeToken(
    wallet: IWallet,
    recipientAddress: string,
    tokenUnit: string,
    amount: bigint
  ) {
    const blockchainProvider = new BlockfrostProvider(BLOCKFROST_API_KEY);
    const senderAddress = await wallet.getChangeAddress();
  
    // Fetch UTxOs
    const utxos = await wallet.getUtxos();
    if (utxos.length === 0) throw new Error("No UTxOs available in wallet.");
  
    // Find UTxOs that contain the token
    let totalTokenAmount = 0n;
    utxos.filter((utxo) => {
      for (const asset of utxo.output.amount) {
        if (asset.unit === tokenUnit) {
          totalTokenAmount += BigInt(asset.quantity);
          return true;
        }
      }
      return false;
    });
  
    if (totalTokenAmount < amount) {
      throw new Error("Not enough token balance to send.");
    }
  
    // Construct transaction
    const tx = new Transaction({ initiator: wallet });
  
    // Send the token to the recipient
    tx.sendAssets(recipientAddress, [{ unit: tokenUnit, quantity: amount.toString() }]); // Convert bigint to string
  
    // **No need for setChange()** → Mesh SDK will return change automatically
  
    // Build and sign transaction
    const unsignedTx = await tx.build();
    const signedTx = await wallet.signTx(unsignedTx);
  
    // Submit the transaction
    return await wallet.submitTx(signedTx);
  }

  function getTokenSymbolForMaterial(materialType: string): string {
    const MATERIAL_TO_TOKEN: Record<string, string> = {
      'Electricity': 'ETK',
      'Plastic Waste': 'PLT',
      'Cardboard': 'CBT',
      'Organic Waste': 'ORT',
      'Construction Waste': 'CWT',
      'Glass': 'GLT',
    };
    return MATERIAL_TO_TOKEN[materialType] || 'UNK';
  }
  
  function prepareMintableTokensFromActivities(
    activitySummary: { material_type: string; co2e: number }[],
    decimals: number = 6
  ) {
    return activitySummary.map((activity) => {
      const co2eTonnes = activity.co2e / 1000;
      const mintAmount = BigInt(Math.round(co2eTonnes * 10 ** decimals));
      return {
        materialType: activity.material_type,
        tokenSymbol: getTokenSymbolForMaterial(activity.material_type),
        co2eTonnes,
        mintAmount,
      };
    });
  }
  
  //v1 working...
  export async function mintFungibleTokensPerMaterial(
    wallet: IWallet,
    projectId: string,
    activitySummary: { material_type: string; co2e: number }[],
    decimals: number = 6
  ) {
    const recipient = Address.fromString(await wallet.getChangeAddress());
    const Blockfrost = new BlockfrostPluts({ projectId });
  
    // 🔍 Fetch Protocol Parameters
    const parameters = await Blockfrost.epochsLatestParameters();
    if (!parameters) throw new Error("Invalid protocol parameters");
    const txBuilder = new TxBuilder(parameters);
  
    // 🔍 Fetch UTxOs
    const meshUtxos = await wallet.getUtxos();
    const myUTxOs = meshUtxos.map(toPlutsUtxo);
    if (myUTxOs.length === 0) throw new Error("No UTxOs available");
  
    // 🛠️ Find a UTxO with enough ADA
    const utxo = myUTxOs.find((u) => u.resolved.value.lovelaces > 15_000_000n);
    if (!utxo) throw new Error("Not enough ADA for minting");
  
    // 🏦 Minting policy (simple open Plutus V3 policy)
    const contract = pfn([PScriptContext.type], unit)(({ redeemer, tx, purpose }) => {
      return passert.$(true);
    });
    const compiledContract = compile(contract);
    const script = new Script(ScriptType.PlutusV3, compiledContract);
    const scriptAddr = new Address("testnet", Credential.script(script.hash));
  
    const policyIdStr = scriptAddr.paymentCreds.hash.toString();
  
    // 🛠️ Prepare tokens and metadata per material
    const mintable = prepareMintableTokensFromActivities(activitySummary, decimals);
  
    const metadataContent: Record<string, any> = {
      [policyIdStr]: {},
    };
  
    const mints = mintable.map((item) => {
      metadataContent[policyIdStr][item.tokenSymbol] = {
        name: item.tokenSymbol,
        decimals,
        description: `${item.tokenSymbol} Token for ${item.materialType}`,
        symbol: item.tokenSymbol,
      };
  
      return {
        value: Value.singleAsset(scriptAddr.paymentCreds.hash, Buffer.from(item.tokenSymbol), item.mintAmount),
        script: {
          inline: script,
          policyId: scriptAddr.paymentCreds.hash,
          redeemer: recipient.toData(),
        },
      };
    });
  
    // 🛠️ Build TX (same pattern as your mintERC20, using same UTxO and adding collateralReturn)
    const unsignedTx = txBuilder.buildSync({
      inputs: [{ utxo }],
      changeAddress: recipient,
      collaterals: [utxo],
      collateralReturn: {
        address: utxo.resolved.address,
        value: Value.sub(utxo.resolved.value, Value.lovelaces(10_000_000)),
      },
      mints,
      metadata: new TxMetadata({
        20: jsonToMetadata(metadataContent),
      }),
    });
  
    // 🔏 Sign TX
    const txStr = await wallet.signTx(unsignedTx.toCbor().toString());
  
    // 🚀 Submit TX to Koios (as JSON-RPC)
    const res = await fetch("https://preprod.koios.rest/api/v1/ogmios", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        method: "submitTransaction",
        params: { transaction: { cbor: txStr } },
      }),
    });
  
    return await res.json();
  }

  //v2 testing
  export async function mintFungibleTokensPerMaterial2(
    orgWallet: IWallet,
    projectId: string,
    activitySummary: { material_type: string; co2e: number }[],
    orgAddr: string,
    customerAddr: string,
    decimals: number = 6
  ) {
    const Blockfrost = new BlockfrostPluts({ projectId });
    const parameters = await Blockfrost.epochsLatestParameters();
    if (!parameters) throw new Error("Invalid protocol parameters");
    const txBuilder = new TxBuilder(parameters);
  
    // Org wallet pays fees (funding the TX)
    const meshUtxos = await orgWallet.getUtxos();
    const orgUTxOs = meshUtxos.map(toPlutsUtxo);
    if (orgUTxOs.length === 0) throw new Error("No UTxOs in org wallet.");
    const utxo = orgUTxOs.find((u) => u.resolved.value.lovelaces > 15_000_000n);
    if (!utxo) throw new Error("Not enough ADA in org wallet for minting.");
  
    // Minting policy (open Plutus V3 policy)
    const contract = pfn([PScriptContext.type], unit)(({ redeemer, tx, purpose }) => {
      return passert.$(true);
    });
    const compiledContract = compile(contract);
    const script = new Script(ScriptType.PlutusV3, compiledContract);
    const scriptAddr = new Address("testnet", Credential.script(script.hash));
    const policyIdStr = scriptAddr.paymentCreds.hash.toString();
  
    const mintable = prepareMintableTokensFromActivities(activitySummary, decimals);
  
    const metadataContent: Record<string, any> = {
      [policyIdStr]: {},
    };
  
    const mints = mintable.map((item) => {
      metadataContent[policyIdStr][item.tokenSymbol] = {
        name: item.tokenSymbol,
        decimals,
        description: `${item.tokenSymbol} Token for ${item.materialType}`,
        symbol: item.tokenSymbol,
      };
  
      return {
        value: Value.singleAsset(scriptAddr.paymentCreds.hash, Buffer.from(item.tokenSymbol), item.mintAmount),
        script: {
          inline: script,
          policyId: scriptAddr.paymentCreds.hash,
          redeemer: Address.fromString(orgAddr).toData(),
        },
      };
    });
  
    // ➡️ Output will go to customerAddr (customer owns the tokens)
    const outputs = mintable.map((item) => ({
      address: Address.fromString(customerAddr),
      value: Value.add(
        Value.lovelaces(2_000_000n), // Minimum ADA
        Value.singleAsset(scriptAddr.paymentCreds.hash, Buffer.from(item.tokenSymbol), item.mintAmount)
      ),
    }));
  
    // Build TX
    const unsignedTx = txBuilder.buildSync({
      inputs: [{ utxo }],
      changeAddress: Address.fromString(orgAddr),
      collaterals: [utxo],
      collateralReturn: {
        address: Address.fromString(orgAddr),
        value: Value.sub(utxo.resolved.value, Value.lovelaces(10_000_000n)),
      },
      outputs,
      mints,
      metadata: new TxMetadata({
        20: jsonToMetadata(metadataContent),
      }),
    });
  
    // 🔏 Sign TX with org wallet (since it pays fees)
    const txStr = await orgWallet.signTx(unsignedTx.toCbor().toString());
  
    // 🚀 Submit TX to Koios (Ogmios)
    const res = await fetch("https://preprod.koios.rest/api/v1/ogmios", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        method: "submitTransaction",
        params: { transaction: { cbor: txStr } },
      }),
    });
  
    const response = await res.json();
  
    if (response?.error) {
      throw new Error(`Minting failed: ${response.error.message}`);
    }
  
    return { txhash: response.result };
  }
  
  
const activity_summary = [
  {
    material_type: "Electricity",
    activity_value: 5010,
    activity_unit: "kWh",
    co2e: 15.03,
  },
  {
    material_type: "Plastic Waste",
    activity_value: 5863,
    activity_unit: "cad",
    co2e: 2687,
  },
];



  const main = async () => {
    const blockchainProvider = new BlockfrostProvider(BLOCKFROST_API_KEY);
  
    const wallet = new MeshWallet({
      networkId: 0, // 0: testnet, 1: mainnet
      fetcher: blockchainProvider,
      submitter: blockchainProvider,
      key: {
        type: "mnemonic",
        words: MNEMONIC.split(" "),
      },
    });
  
    // const txHash = await mintERC20(wallet, BLOCKFROST_API_KEY);
  
    // console.log("txHash", txHash);
    // const tokens = await getMyNativeTokens(wallet);
    // const decodedTokens = decodeTokenNames(tokens);
    // console.log('My Native Tokens:', decodedTokens);
    const hash  = await sendNativeToken(wallet,'addr_test1qqz9nngrv9zzuvfaqyza9r444ktduvljp3y3wf80r9fylctd0ltxtx8e2lu76u4sk5mpc4xv4myknwqtgwqnjqhl9nssudhfza','d18b0b8c52f49ed7ed2c00eb770469d3ec7a3cafdaad2ec7ac31a0484d79546f6b656e',8n)
    console.log('txhash-',hash);
    // const result = await mintFungibleTokensPerMaterial(wallet, BLOCKFROST_API_KEY, activity_summary);
    // console.log("Mint TX Hash:", result);

    // const result = await mintFungibleTokensPerMaterial2(wallet, BLOCKFROST_API_KEY, activity_summary,"addr_test1qqsyxlrepmxgmk6a5mjnj5nj2ek2khgwpd2fc96enlj5g6ycnf36e208cpjf42gpqgkyjkjfn0ezp7v3yst5cgqhjumq692uet","addr_test1qrfdcnal94vthpdlegg3p99l7ksj85xw83dkdp96kjm6lhh4c34dc2ryd9dgsh4rpylxz6qakk0ztllq957wfh4n2g4qld6lum");
    // console.log("Mint TX Hash:", result);
  };
  
  main().catch(console.error);