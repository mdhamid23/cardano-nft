import { BlockfrostPluts } from '@harmoniclabs/blockfrost-pluts';
import {
  Address,
  data,
  jsonToMetadata,
  pBool,
  pdelay,
  perror,
  pIntToData,
  plet,
  pmatch,
  PMaybe,
  pStr,
  ptraceIfFalse,
  punsafeConvertType,
  TxMetadata,
  Value,
} from '@harmoniclabs/plu-ts';
import { BlockfrostProvider, IWallet, MeshWallet } from '@meshsdk/core';

import {
  compile,
  Credential,
  dataFromCbor,
  Hash28,
  Hash32,
  isProtocolParameters,
  passert,
  pfn,
  PScriptContext,
  Script,
  ScriptType,
  TxBuilder,
  unit,
  UTxO,
  pstruct,
  int,
} from '@harmoniclabs/plu-ts';
import { fromHex } from '@harmoniclabs/uint8array-utils';
import { Asset, UTxO as MeshUTxO } from '@meshsdk/core';
// import { MinioClient } from './minio';
import { S3ClientWrapper } from './s3Client';
import {
  pinToIpfs,
  uploadToIPFS,
  saveTempJson,
  uploadLocalFileToIPFS,
  uploadBufferToIPFS,
} from './ipfs';


const settings = {
  blockchain: {
    blockfrostApiKey: "preprod1HoQffOJRmGBGpHJhKPgi2bNMMoR24CC", // Replace with your actual Blockfrost API key
    networkId: 0, // 0 for testnet, 1 for mainnet
  },
};

const CheckSummyDatum = pstruct({
  CheckSummyDatum: {
    deadline: int,
  },
});



function toPlutsValue(units: Asset[]): Value {
  return units
    .map(({ unit, quantity }): Value => {
      if (unit.length === 0 || unit === 'lovelace') {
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
          ? new Script('PlutusScriptV2', fromHex(u.output.scriptRef))
          : undefined,
    },
  });
}


export async function mintNft(
  orgWallet: IWallet,
  projectId: string,
  name: string,
  offsetDetails: any,
  orgAddr: string,
  customerAddr: string,
  org_id: string,
) {
  try {
    if (!orgAddr || !customerAddr) {
      // throw new customError.BadRequestError('Wallet addresses not initialized properly');
      console.log('Wallet addresses not initialized properly');
      return
    }
    
    const Blockfrost = new BlockfrostPluts({ projectId });
    const parameters = await Blockfrost.epochsLatestParameters();

    if (!isProtocolParameters(parameters)) {
      // throw new customError.BadRequestError('Invalid protocol parameters');
      console.log('Invalid protocol parameters');
      return;
    }

    const txBuilder = new TxBuilder(parameters);
    const meshUtxos = await orgWallet.getUtxos();
    const orgUTxOs = meshUtxos.map(toPlutsUtxo);

    // if (orgUTxOs.length === 0) {
    //   throw new customError.NotFoundError(
    //     'No UTXOs found in org wallet. Fund it with ADA first.',
    //   );
    // }
      const networkId = settings.blockchain.networkId as 0 | 1;
      if (orgUTxOs.length === 0) {
      const networkName = networkId === 0 ? 'Testnet' : 'Mainnet';
      throw new Error(`No ADA found in the organization wallet. Please fund the wallet with test ADA on ${networkName} to proceed with minting.`);
      }




if (Array.isArray(offsetDetails?.steps)) {
  for (const step of offsetDetails.steps) {
    const originalFiles = Array.isArray(step.files) ? step.files : [];
    const uploadedFiles: string[] = [];

    for (const file of originalFiles) {
      try {
        const fileUrl = await S3ClientWrapper.getFileUrl(file);
        const res = await uploadToIPFS(fileUrl);

        if (res?.ipfs_hash) {
          const pinned = await pinToIpfs(res.ipfs_hash);
          const ipfsUrl = `https://ipfs.blockfrost.dev/ipfs/${pinned.ipfs_hash}`;
          uploadedFiles.push(ipfsUrl);
          // ipfsHashes.push(ipfsUrl);
        }
      } catch (error) {
        console.error(`Error uploading step file "${file}" to IPFS:`, error);
      }
    }

    // Replace step.files with uploaded IPFS URLs
    step.files = uploadedFiles;
    delete step.signedFiles;
  }
}

    const formattedOffsetDetails = await formatDataForIpfs(offsetDetails, org_id,customerAddr);
    const tempFilePath = await saveTempJson(formattedOffsetDetails);
    const uploadRes = await uploadLocalFileToIPFS(tempFilePath);
    const finalHash = await pinToIpfs(uploadRes.ipfs_hash);
    const jsonHash = `https://ipfs.blockfrost.dev/ipfs/${finalHash.ipfs_hash}`;

    // Step 2: Prepare metadata
    // const utxo = orgUTxOs.find(u => u.resolved.value.lovelaces > 15_000_000);
    // if (!utxo) {
    //   throw new customError.BadRequestError('Not enough ADA in org wallet for fees.');
    // }

      const utxo = orgUTxOs.find((u) => u.resolved.value.lovelaces > 15_000_000n);
      if (!utxo) {
        const networkName = networkId === 0 ? 'Testnet' : 'Mainnet';
        throw new Error(`Insufficient ADA in the organization wallet to cover minting fees. Please ensure the wallet has at least 15 ADA on ${networkName}.`);
      }
  const policy = pfn([PScriptContext.type], unit)((_ctx) => passert.$(true));
  const compiled      = compile(policy);
  const script        = new Script(ScriptType.PlutusV3, compiled);
  const scriptAddr    = new Address('testnet', Credential.script(script.hash));
  const policyId      = scriptAddr.paymentCreds.hash;      // 28-byte policy ID
  const policyIdStr   = policyId.toString();

    const timestamp = Date.now();
    const uniqueName = sanitizeNftName(`${timestamp}-${name}`);

    const metadata = new TxMetadata({
      ['721']: jsonToMetadata({
        [policyIdStr]: {
          [uniqueName]: {
            name: name,
            description: offsetDetails?.job_details,
            json_metadata: jsonHash,
          },
        },
      }),
    });

    // Step 3: Build Transaction
    const unsignedTx = txBuilder.buildSync({
      inputs: [{ utxo }],
      changeAddress: Address.fromString(orgAddr),
      collaterals: [utxo],
      collateralReturn: {
        address: Address.fromString(orgAddr),
        value: Value.sub(utxo.resolved.value, Value.lovelaces(5_000_000)),
      },
      outputs: [
        {
          address: Address.fromString(customerAddr),
          value: Value.add(
            Value.lovelaces(2_000_000),
            Value.singleAsset(
              scriptAddr.paymentCreds.hash,
              Buffer.from(uniqueName),
              1
            )
          )          
        },
        {
          address: scriptAddr,
          value: Value.lovelaces(2_000_000),
          datum: CheckSummyDatum.CheckSummyDatum({
            deadline: pIntToData.$(Date.now() + 10000),
          }),
        },
      ],
      mints: [
        {
          value: Value.singleAsset(
            scriptAddr.paymentCreds.hash,
            Buffer.from(uniqueName),
            1,
          ),
          script: {
            inline: script,
            policyId: scriptAddr.paymentCreds.hash,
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
    return { txhash: response.result.transaction.id, ipfsHash: finalHash.ipfs_hash };
  } catch (error: any) {
    console.error('❌ NFT minting failed:', error);
    throw error;
  }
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

function sanitizeNftName(name: string): string {
  const encoder = new TextEncoder();
  let encoded = encoder.encode(name);

  if (encoded.length > 32) {
    encoded = encoded.slice(0, 32); // Ensure it's at most 32 bytes
  }

  return new TextDecoder().decode(encoded);
}

const main = async () => {
  const blockchainProvider = new BlockfrostProvider(settings.blockchain.blockfrostApiKey);
  //  const privateKey = 'xprv17z8p0na6uss3l2guls6eg9y54purtjgqjyyl06ckqez27sf7yfvfpxsy5z3043nghk0ke735eev3r4hvv3k3relxsgsrg8kq7pgc858q7al3vcdhkjzqkfa3jkj9g9vh53s4krzzg7dctyeemvpmc8wuk5w7ddyj'
    
  // const platformWallet = new MeshWallet({
  //   networkId: 0, // 0: testnet, 1: mainnet
  //   fetcher: blockchainProvider,
  //   submitter: blockchainProvider,
  //   key: {
  //    type:'root',
  //    bech32:privateKey as string
  //   },
  // });
  // const platformWalletAddress = platformWallet.getChangeAddress();
  // const balance = await platformWallet.getBalance();
  // console.log("balance", balance);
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
 const tx = await mintNft(orgWallet,settings.blockchain.blockfrostApiKey, 'Test NFT',jobDetails,orgWalletAddress, customerWalletAddress, 'org_2w8RVyhw2PITP8WHtsub84eZN1p');
 console.log("Transaction details:", tx);
};

main().catch(console.error);
