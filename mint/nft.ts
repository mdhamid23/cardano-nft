import { BlockfrostPluts } from '@harmoniclabs/blockfrost-pluts';
import {
  Address,
  Hash28,
  Hash32,
  jsonToMetadata,
  TxMetadata,
  Value,
} from '@harmoniclabs/plu-ts';
import {
  BlockfrostProvider,
  IWallet,
  MeshWallet,
} from '@meshsdk/core';
import {
  compile,
  Credential,
  isProtocolParameters,
  passert,
  pfn,
  PScriptContext,
  Script,
  ScriptType,
  TxBuilder,
  unit,
  UTxO,
  dataFromCbor,
  int,
  pIntToData,
  pstruct,
} from '@harmoniclabs/plu-ts';
import { fromHex } from '@harmoniclabs/uint8array-utils';
import {   pinToIpfs,
  uploadToIPFS,
  saveTempJson,
  uploadLocalFileToIPFS,} from './ipfs';
import { S3ClientWrapper } from './s3Client';


const settings = {
  blockchain: {
    blockfrostApiKey: "preprod1HoQffOJRmGBGpHJhKPgi2bNMMoR24CC", // Replace with your actual Blockfrost API key
    networkId: 0, // 0 for testnet, 1 for mainnet
  },
};

const PLATFORM_TOKEN_UNIT = 'd18b0b8c52f49ed7ed2c00eb770469d3ec7a3cafdaad2ec7ac31a04858595a';
const REQUIRED_TOKEN_AMOUNT = 100n;
const REQUIRED_ADA = 15_000_000n;


function getAssetAmountFromBalance(balance: { unit: string; quantity: string }[], unit: string): bigint {
  const asset = balance.find((a) => a.unit === unit);
  return asset ? BigInt(asset.quantity) : 0n;
}

function sanitizeNftName(name: string): string {
  const encoder = new TextEncoder();
  let encoded = encoder.encode(name);
  if (encoded.length > 32) {
    encoded = encoded.slice(0, 32);
  }
  return new TextDecoder().decode(encoded);
}


const MIN_ADA_FOR_FEES      = 15_000_000n;        // 15 ADA
/* ------------------------------------------------------------------ */

export async function mintNft(
  platformWallet : IWallet,           // pays fee
  orgWallet      : IWallet,           // pays XYZ
  blockfrostKey  : string,            // projectId
  name           : string,
  offsetDetails  : any,
  orgAddr        : string,            // bech32
  customerAddr   : string,            // bech32
  org_id         : string
) {
  /* ────── 1. balance checks ──────────────────────────────────────── */
  const orgBalance      = await orgWallet.getBalance();
  const platformBalance = await platformWallet.getBalance();

  const orgXYZ = orgBalance.find(a => a.unit === PLATFORM_TOKEN_UNIT);
  if (!orgXYZ || BigInt(orgXYZ.quantity) < REQUIRED_TOKEN_AMOUNT)
    throw new Error("Org wallet has insufficient XYZ tokens");

  const platformAda = platformBalance.find(a => a.unit === "lovelace");
  if (!platformAda || BigInt(platformAda.quantity) < MIN_ADA_FOR_FEES)
    throw new Error("Platform wallet has insufficient ADA for fees");

  /* ────── 2. pick UTxOs ──────────────────────────────────────────── */
  const meshOrgUtxos      = await orgWallet.getUtxos();        // MeshUTxO[]
  const meshPlatformUtxos = await platformWallet.getUtxos();

  const tokenUtxo = meshOrgUtxos.find(u =>
    u.output.amount.some(
      a => a.unit === PLATFORM_TOKEN_UNIT &&
           BigInt(a.quantity) >= REQUIRED_TOKEN_AMOUNT
    )
  );
  if (!tokenUtxo) throw new Error("No single org UTxO holds enough XYZ");
  meshPlatformUtxos.map(u => {
  console.log(' mesh utxo...', u.output.amount)
  })
const adaUtxo = meshPlatformUtxos.find(u =>
  u.output.amount.some(a => a.unit === "lovelace" &&
                            BigInt(a.quantity) >= MIN_ADA_FOR_FEES)
);
if (!adaUtxo) throw new Error("Platform wallet lacks an ADA UTxO ≥ fee");


  /* convert to Plu-ts UTxO objects */
  const orgPluUtxo      = toPlutsUtxo(tokenUtxo);
  const platformPluUtxo = toPlutsUtxo(adaUtxo);

  /* ────── 3. IPFS upload of step files ───────────────────────────── */
  if (Array.isArray(offsetDetails?.steps)) {
    for (const step of offsetDetails.steps) {
      const files = Array.isArray(step.files) ? step.files : [];
      const up: string[] = [];
      for (const f of files) {
        try {
          const url = await S3ClientWrapper.getFileUrl(f);
          const upRes  = await uploadToIPFS(url);
          const pinRes = await pinToIpfs(upRes.ipfs_hash);
          up.push(`https://ipfs.blockfrost.dev/ipfs/${pinRes.ipfs_hash}`);
        } catch (err) {
          console.error(`IPFS upload failed for ${f}`, err);
        }
      }
      step.files = up;
      delete step.signedFiles;
    }
  }

  /* upload job JSON */
  const tmp      = await saveTempJson(await formatDataForIpfs(offsetDetails, org_id, customerAddr));
  const ipfsFile = await uploadLocalFileToIPFS(tmp);
  const pinned   = await pinToIpfs(ipfsFile.ipfs_hash);
  const jsonHash = `https://ipfs.blockfrost.dev/ipfs/${pinned.ipfs_hash}`;

  /* ────── 4. build minting transaction ───────────────────────────── */
  const Pluts = new BlockfrostPluts({ projectId: blockfrostKey });
  const params = await Pluts.epochsLatestParameters();
  if (!isProtocolParameters(params)) throw new Error("Bad protocol params");

  const txb = new TxBuilder(params);

  /* simple always-true policy */
  const policyScript = new Script(
    ScriptType.PlutusV3,
    compile(pfn([PScriptContext.type], unit)((_ctx) => passert.$(true)))
  );
  const policyId = policyScript.hash;

  const uniqueName = sanitizeNftName(`${Date.now()}-${name}`);

  const metadata = new TxMetadata({
    ["721"]: jsonToMetadata({
      [policyId.toString()]: {
        [uniqueName]: {
          name,
          description: offsetDetails?.job_details,
          json_metadata: jsonHash,
        },
      },
    }),
  });

  /* calculate leftover token change */
  const tokenQtyInUtxo = BigInt(
    tokenUtxo.output.amount.find(a => a.unit === PLATFORM_TOKEN_UNIT)!.quantity
  );
  const tokenChange = tokenQtyInUtxo - REQUIRED_TOKEN_AMOUNT;

  const unsignedTx = txb.buildSync({
    inputs:        [platformPluUtxo, orgPluUtxo],
    changeAddress: Address.fromString(await platformWallet.getChangeAddress()),
    collaterals:   [platformPluUtxo],
    outputs: [
      /* NFT to customer */
      {
        address: Address.fromString(customerAddr),
        value: Value.add(
          Value.lovelaces(2_000_000n),
          Value.singleAsset(policyId, Buffer.from(uniqueName), 1n)
        ),
      },
      /* platform-token fee to platform wallet */
      {
        address: Address.fromString(await platformWallet.getChangeAddress()),
        value: Value.singleAsset(
          new Hash28(PLATFORM_TOKEN_UNIT.slice(0, 56)),
          fromHex(PLATFORM_TOKEN_UNIT.slice(56)),
          REQUIRED_TOKEN_AMOUNT
        ),
      },
      /* return excess XYZ, if any, to org wallet */
      ...(tokenChange > 0n
        ? [
            {
              address: Address.fromString(orgAddr),
              value: Value.singleAsset(
                new Hash28(PLATFORM_TOKEN_UNIT.slice(0, 56)),
                fromHex(PLATFORM_TOKEN_UNIT.slice(56)),
                tokenChange
              ),
            },
          ]
        : []),
    ],
    mints: [
      {
        value: Value.singleAsset(policyId, Buffer.from(uniqueName), 1n),
        script: {
          inline: policyScript,
          policyId,
          redeemer: Address.fromString(orgAddr).toData(),
        },
      },
    ],
    metadata,
  });

 // Step 4: Sign & Submit (Org wallet pays)
    const txStr = await orgWallet.signTx(unsignedTx.toCbor().toString());
    const response = await fetch(`https://preprod.koios.rest/api/v1/ogmios`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        method: 'submitTransaction',
        params: { transaction: { cbor: txStr } },
      }),
    }).then(res => res.json());

    if (!response?.result?.transaction?.id) {
      // throw new customError.HttpError('Failed to mint NFT. No transaction ID returned.');
     console.log('Failed to mint NFT. No transaction ID returned.');
     return;

    }
    console.log(`✅ NFT Minted with TX Hash: ${response.result.transaction.id}`);
    return { txhash: response.result.transaction.id, };
}

function toPlutsUtxo(u: any): UTxO {
  return new UTxO({
    utxoRef: { id: u.input.txHash, index: u.input.outputIndex },
    resolved: {
      address: Address.fromString(u.output.address),
      value: toPlutsValue(u.output.amount),
      datum: u.output.plutusData
        ? dataFromCbor(u.output.plutusData)
        : u.output.dataHash
        ? new Hash32(u.output.dataHash)
        : undefined,
      refScript: u.output.scriptRef
        ? new Script('PlutusScriptV2', fromHex(u.output.scriptRef))
        : undefined,
    },
  });
}

function toPlutsValue(units: any[]): Value {
  return units
    .map(({ unit, quantity }) => {
      if (unit === 'lovelace') return Value.lovelaces(BigInt(quantity));
      const policy = new Hash28(unit.slice(0, 56));
      const assetName = fromHex(unit.slice(56));
      return new Value([
        {
          policy,
          assets: [{ name: assetName, quantity: BigInt(quantity) }],
        },
      ]);
    })
    .reduce((a, b) => Value.add(a, b));
}

async function formatDataForIpfs(job: any, org_id: string,customerWalletAddr:string) {
  try {
    const payload = {
      job_id: job.id,
      customerWalletAddr:customerWalletAddr,
      job_info: {
        job_title: job?.job_title || 'Unknown',
        job_details: job?.job_details || 'Unknown',
        program_title: job?.program_title || 'Unknown',
        program_id: job?.program_id || 'Unknown',
        customer_id: job?.customer_id || 'Unknown',
        latitude: job?.latitude || 'N/A',
        longitude: job?.longitude || 'N/A',
        job_start_date: job?.job_start_date || 'N/A',
        job_end_date: job?.job_end_date || 'N/A',
      },
      total_co2e_emission: job?.total_co2e_emission || 0,
      activity_summary: job?.activity_summary || [],
      climatiq_response: (job?.climatic_response || []).map((resp: any) => ({
        co2e: resp?.co2e || 0,
        co2e_unit: resp?.co2e_unit || 'kg',
        constituent_gases: {
          co2: resp?.constituent_gases?.co2 || 0,
          co2e_other: resp?.constituent_gases?.co2e_other || 0,
          co2e_total: resp?.constituent_gases?.co2e_total || 0,
          n2o: resp?.constituent_gases?.n2o || 0,
          ch4: resp?.constituent_gases?.ch4 || 0,
        },
        activity_data: {
          activity_value: resp?.activity_data?.activity_value || 0,
          activity_unit: resp?.activity_data?.activity_unit || 'N/A',
        },
        emission_factor: {
          name: resp?.emission_factor?.name || 'Unknown',
          activity_id: resp?.emission_factor?.activity_id || 'Unknown',
          region: resp?.emission_factor?.region || 'Unknown',
          source: resp?.emission_factor?.source || 'Unknown',
          year: resp?.emission_factor?.year || 'Unknown',
          source_dataset: resp?.emission_factor?.source_dataset || 'Unknown',
          category: resp?.emission_factor?.category || 'Unknown',
          source_lca_activity: resp?.emission_factor?.source_lca_activity || 'Unknown',
        },
        co2e_calculation_method: resp?.co2e_calculation_method || 'Unknown',
        co2e_calculation_origin: resp?.co2e_calculation_origin || 'Unknown',
      })),
      lifecycle_status: "minted",
      audit_trail: {
        created: {
          created_at: job?.created_at || 'N/A',
          created_by: job?.org_id || 'N/A',
        },
        processing:{
          ...job?.steps || {},
        },
        validated: {
          validated_at: job?.validated_at || 'N/A',
          validated_by: job?.validated_by || 'N/A',
        },
        minted: {
          minted_at: new Date().toISOString(),
          minted_by: org_id,
        }
      }
    };

    return payload;
  } catch (error) {
    console.error('Error formatting data for IPFS:', error);
    throw error;
  }
}


const main = async () => {
  console.log(481801311 > 15_000_000);
  const blockchainProvider = new BlockfrostProvider(settings.blockchain.blockfrostApiKey);
   const privateKey = 'xprv17z8p0na6uss3l2guls6eg9y54purtjgqjyyl06ckqez27sf7yfvfpxsy5z3043nghk0ke735eev3r4hvv3k3relxsgsrg8kq7pgc858q7al3vcdhkjzqkfa3jkj9g9vh53s4krzzg7dctyeemvpmc8wuk5w7ddyj'
    
  const platformWallet = new MeshWallet({
    networkId: 0, // 0: testnet, 1: mainnet
    fetcher: blockchainProvider,
    submitter: blockchainProvider,
    key: {
     type:'root',
     bech32:privateKey as string
    },
  });
  const platformWalletAddress = platformWallet.getChangeAddress();
  const balance = await platformWallet.getBalance();
  console.log("balance", balance);
 const policyId = 'd18b0b8c52f49ed7ed2c00eb770469d3ec7a3cafdaad2ec7ac31a048';
 const jobDetails = {
            "service_type_id": "4e45dfcb-a655-40c4-8e3c-bfede25d4908",
            "latitude": "gsdfg",
            "program_id": "c95aa195-330b-4725-982f-b1e2bdc74e97",
            "created_at": "2025-07-02T09:37:23.598Z",
            "total_co2e_emission": 1964,
            "validated_by": null,
            "climatic_response": [
                {
                    "co2e_calculation_origin": "source",
                    "emission_factor": {
                        "source_dataset": "OpenIO v2.9",
                        "access_type": "public",
                        "year": 2018,
                        "data_quality_flags": [],
                        "name": "Admissions to live performing arts performances",
                        "activity_id": "consumer_goods-type_admissions_to_live_performing_arts_performances",
                        "id": "780e7682-1dba-4cc7-96aa-8ce61f34c889",
                        "source": "OpenIO-Canada",
                        "region": "CA-AB",
                        "category": "Recreation and Culture",
                        "source_lca_activity": "cradle_to_gate"
                    },
                    "notices": [],
                    "co2e": 1964,
                    "audit_trail": "selector",
                    "co2e_calculation_method": "ar6",
                    "constituent_gases": {
                        "co2e_other": 22.96,
                        "co2e_total": 1964,
                        "n2o": 0.1312,
                        "ch4": 4.581,
                        "co2": 1768
                    },
                    "activity_data": {
                        "activity_value": 7369,
                        "activity_unit": "cad"
                    },
                    "unit_type": "money",
                    "category": "Recreation and Culture",
                    "co2e_unit": "kg",
                    "given_activity_value": 5656
                }
            ],
            "id": "ddf7d281-41bc-44d1-a291-ae44b2e0b184",
            "job_title": "afdgdfsg",
            "longitude": "sdfg",
            "wallet_address": "addr1qx5ktc879c56yk48ny8kuxqhu0zre92k7xa2ylsawa92mwzan5jduxejw7saq6vzerzvlz4utpf6ay80ggkdatptjw4q0h8y36",
            "job_details": "sdfgsdfgsdfg",
            "provide_steps_during_job_creation": false,
            "steps": [
                {
                    "signedFiles": [],
                    "note": "Schedule a crew and truck for junk pickup.",
                    "title": "Schedule Pickup up",
                    "endDate": "2025-07-01T18:00:00.000Z",
                    "startDate": "2025-06-30T18:00:00.000Z",
                    "status": "completed"
                },
                {
                    "signedFiles": [],
                    "note": "Crew collects and loads junk from location.",
                    "title": "Onsite Removal",
                    "startDate": "2025-07-02T18:00:00.000Z",
                    "status": "in_progress"
                },
                {
                    "signedFiles": [],
                    "note": "Sort items for recycling, donation, or disposal.",
                    "title": "Sort & Process",
                    "status": "not_started"
                },
                {
                    "signedFiles": [],
                    "note": "Send confirmation and disposal summary to customer.",
                    "title": "Confirm Completion",
                    "status": "not_started"
                }
            ],
            "is_validate": false,
            "user_id": "user_2tIClWBY9PUfGps7hL1WkN2fogW",
            "org_id": "org_2w8RVyhw2PITP8WHtsub84eZN1p",
            "activity_summary": [
                {
                    "material_type": "Recreation and Culture",
                    "activity_value": 7369,
                    "co2e": 1964,
                    "activity_unit": "cad",
                    "given_activity_value": 5656
                }
            ],
            "files": [],
            "program_title": "test 2",
            "step": "CREATED",
            "customer_id": "CUS-1101-2025",
            "is_from_dashboard": true,
            "validated_at": null,
            "status": "CREATED"
        };
    // check sammy
    const orgPrivateKey = 'xprv1wzwkwpt962vr5pqpn4xt3a2mlahchynztp7ckg0xrdkv4kg5qdtrtrlas4820psvxdpskdrsld9dekzsv2ju4lejwr9xjsuncasyy9m77k0dxc52aalrrj55rwwhq92kjws34za2ajm42k9qwqfzz6093g65s47x';
    const orgWallet= new MeshWallet({
    networkId: 0, // 0: testnet, 1: mainnet
    fetcher: blockchainProvider,
    submitter: blockchainProvider,
    key: {
     type:'root',
     bech32:orgPrivateKey as string
    },
  });
  const orgBalance = await orgWallet.getBalance();
  console.log("orgWallet balance", orgBalance);
  const orgWalletAddress = orgWallet.getChangeAddress();
  const customerWalletAddress = 'addr_test1qrpqs9g8nhtmvyjan26ydsftsf5gehln3wxjtrz3hxtah5xltdqeujp8j00ndrsgrlmwvmlhh6qas26uhujm4z9w25sqt2c4uq';
  const PLATFORM_FEE = 5_000n; // 5 000 XYZ  (adapt to your model)
const PLATFORM_TOKEN_ID =
  "d18b0b8c52f49ed7ed2c00eb770469d3ec7a3cafdaad2ec7ac31a04858595a";


 const tx = await mintNft(platformWallet,orgWallet,settings.blockchain.blockfrostApiKey, 'Test NFT',jobDetails,orgWalletAddress, customerWalletAddress, 'org_2w8RVyhw2PITP8WHtsub84eZN1p');
 console.log("Transaction details:", tx);
};

main().catch(console.error);
