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
import { BlockfrostProvider, IWallet, MeshTxBuilder, MeshWallet } from '@meshsdk/core';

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
import { chargePlatformToken } from '../multi';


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
const PLATFORM_TOKEN_UNIT = 'd18b0b8c52f49ed7ed2c00eb770469d3ec7a3cafdaad2ec7ac31a04858595a';

const PLATFORM_FEE_TOKENS   = 2n;             // XYZ to charge
const MIN_TOKEN_OUTPUT_ADA  = 3_000_000n;     // 3 ADA per multi-asset output
const MIN_PLATFORM_INPUT_ADA=10_000_000n;     // use ≥10 ADA as fee input

export async function mintNft(
  platformWallet : MeshWallet,
  orgWallet      : MeshWallet,
  projectId      : string,
  name           : string,
  jobDetails     : any,
  orgAddr        : string,
  customerAddr   : string,
  org_id         : string
){
  /* ───── 1. gather UTxOs ─────────────────────────────────────────── */
    const policy = pfn([PScriptContext.type], unit)((_ctx) => passert.$(true));
  const compiled      = compile(policy);
  const script        = new Script(ScriptType.PlutusV3, compiled);
  const scriptAddr    = new Address('testnet', Credential.script(script.hash));
  const policyId      = scriptAddr.paymentCreds.hash;      // 28-byte policy ID
  const policyIdStr   = policyId.toString();

  const orgTokenUtxo = (await orgWallet.getUtxos()).find(u =>
    u.output.amount.some(a =>
      a.unit === PLATFORM_TOKEN_UNIT &&
      BigInt(a.quantity) >= PLATFORM_FEE_TOKENS
    )
  );
  if (!orgTokenUtxo) throw new Error("Org wallet lacks a UTxO with enough XYZ");

  // platform supplies ADA for fees (≥10 ADA, ADA-only preferred but not required)
  const platformFeeUtxo = (await platformWallet.getUtxos()).find(u => {
    const ada = u.output.amount.find(a => a.unit === "lovelace")?.quantity ?? "0";
    return BigInt(ada) >= MIN_PLATFORM_INPUT_ADA;
  });
  if (!platformFeeUtxo) throw new Error("Platform wallet lacks a ≥10 ADA UTxO");

  // a small ADA-only UTxO for collateral
  const platformCollat = (await platformWallet.getUtxos()).find(u =>
    u.output.amount.length === 1 &&                 // pure ADA
    BigInt(u.output.amount[0].quantity) >= 5_000_000n &&
    u !== platformFeeUtxo
  );
  if (!platformCollat) throw new Error("Need a pure-ADA collateral UTxO");

  /* compute leftover XYZ for the org */
  const orgTokenIn   = BigInt(
    orgTokenUtxo.output.amount.find(a => a.unit === PLATFORM_TOKEN_UNIT)!.quantity
  );
  const orgTokenLeft = orgTokenIn - PLATFORM_FEE_TOKENS;

  /* ───── 2. build transaction with Plu-ts TxBuilder ─────────────── */
  const bf      = new BlockfrostPluts({ projectId });
  const params  = await bf.epochsLatestParameters();
  if (!isProtocolParameters(params)) throw new Error("Bad network params");
  const txb = new TxBuilder(params);
const timestamp = Date.now();
    const uniqueName = sanitizeNftName(`${timestamp}-${name}`);
    const shortNftName = sanitizeNftName(uniqueName);
 const metadata = new TxMetadata({
      ['721']: jsonToMetadata({
        [policyIdStr]: {
          [shortNftName]: {
            name: name,
            description: 'This is a small description...',
            image: 'https://cardano.org/favicon-32x32.png',
            json_metadata: 'jsonHash',
          },
        },
      }),
    });
  const unsignedTx = txb.buildSync({
    inputs: [
      { utxo: toPlutsUtxo(orgTokenUtxo) },
      { utxo: toPlutsUtxo(platformFeeUtxo) }
    ],
    collaterals: [ toPlutsUtxo(platformCollat) ],
    changeAddress: Address.fromString(await platformWallet.getChangeAddress()),

    outputs: [
      /* NFT → customer */
      {
        address: Address.fromString(customerAddr),
        value: Value.add(
          Value.lovelaces(2_000_000n),
          Value.singleAsset(
            scriptAddr.paymentCreds.hash,
            Buffer.from(uniqueName),
            1n
          )
        )
      },
      /* fee: 2 XYZ + 3 ADA → platform */
      {
        address: Address.fromString(await platformWallet.getChangeAddress()),
        value: Value.add(
          Value.lovelaces(MIN_TOKEN_OUTPUT_ADA),
          Value.singleAsset(
            new Hash28(PLATFORM_TOKEN_UNIT.slice(0,56)),
            fromHex(PLATFORM_TOKEN_UNIT.slice(56)),
            PLATFORM_FEE_TOKENS
          )
        )
      },
      /* left-over XYZ + 3 ADA → org */
      ...(orgTokenLeft > 0n ? [{
        address: Address.fromString(orgAddr),
        value: Value.add(
          Value.lovelaces(MIN_TOKEN_OUTPUT_ADA),
          Value.singleAsset(
            new Hash28(PLATFORM_TOKEN_UNIT.slice(0,56)),
            fromHex(PLATFORM_TOKEN_UNIT.slice(56)),
            orgTokenLeft
          )
        )
      }] : [])
    ],

    mints: [{
      value: Value.singleAsset(
        scriptAddr.paymentCreds.hash,
        Buffer.from(uniqueName),
        1n
      ),
      script: {
        inline: script,
        policyId: scriptAddr.paymentCreds.hash,
        redeemer: Address.fromString(orgAddr).toData()
      }
    }],
    metadata
  });

  /* 3. sign & submit ---------------------------------------------- */
  const cborHex      = unsignedTx.toCbor().toString();
  const orgSigned    = await orgWallet.signTx(cborHex, /*partial*/true);
  const fullySigned  = await platformWallet.signTx(orgSigned, true);   // closes
  const txHash       = await platformWallet.submitTx(fullySigned);

  return { txHash, ipfsHash: '' };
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
  // console.log("platform wallet address:", platformWalletAddress);
  const balance = await platformWallet.getBalance();
  console.log("platform balance", balance);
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
    // any
    const orgPrivateKey = 'xprv1jpvhtmlaw8pu6qlq4e05zp0594d9l7c6l7fzwzzh7m8qd9lwsp0stc75eerurp2lrz4s5j5t7kmm70pc5ky2chxq43ppywzaagfgkqgrxjfzffw2m0z4z2dxargqahn5eje38yv5re3772uhevq85lnmpsnm47gl';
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
//  const tx = await mintNft(platformWallet,orgWallet,settings.blockchain.blockfrostApiKey, 'Test NFT',jobDetails,orgWalletAddress, customerWalletAddress, 'org_2w8RVyhw2PITP8WHtsub84eZN1p');
//  console.log("Transaction details:", tx);
// console.log(' asset unit...', PLATFORM_TOKEN_UNIT);
// console.log(' required token amount...', 2n);
// const deductTx = await chargePlatformToken(orgWallet,platformWallet, PLATFORM_TOKEN_UNIT, 2n);
//   console.log("Deduct Transaction details:", deductTx);


};

main().catch(console.error);
