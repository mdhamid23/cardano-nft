import axios from 'axios';
import FormData from 'form-data';
import { createWriteStream, createReadStream, unlinkSync, writeFileSync } from 'fs';
import * as path from 'path';
import { v4 as uuidv4 } from 'uuid';

const settings={
  blockchain: {
    ipfsBlockfrostProjectId: 'ipfshoYpu224AHzMQDjnzGkmDyEMveBWmvF4', // Replace with your actual Project ID
    networkId: 0, // 0 for testnet, 1 for mainnet
  },
}


export async function uploadToIPFS(fileUrl: string) {
  try {
    const tempFileName = `temp_${uuidv4()}.png`; // Generate a temp filename
    const tempFilePath = path.resolve(`/tmp/${tempFileName}`); // Use /tmp for Lambda

    // Step 1: Download the file from MinIO
    const response = await axios({
      url: fileUrl,
      method: 'GET',
      responseType: 'stream',
    });

    const writer = createWriteStream(tempFilePath);
    response.data.pipe(writer);

    await new Promise((resolve, reject) => {
      writer.on('finish', () => resolve(undefined));
      writer.on('error', reject);
    });

    console.log(`File downloaded: ${tempFilePath}`);

    // Step 2: Upload to IPFS (Use createReadStream)
    const formData = new FormData();
    formData.append('file', createReadStream(tempFilePath)); // ✅ Use createReadStream

    const ipfsResponse = await axios.post('https://ipfs.blockfrost.io/api/v0/ipfs/add', formData, {
      headers: {
        ...formData.getHeaders(),
        project_id: settings.blockchain.ipfsBlockfrostProjectId, // Replace with actual Project ID
      },
    });

    console.log('IPFS Response:', ipfsResponse.data);

    // Step 3: Delete the temp file after upload
    unlinkSync(tempFilePath);
    console.log(`Temp file deleted: ${tempFilePath}`);

    return ipfsResponse.data;
  } catch (error: any) {
    console.error('Error uploading file:', error?.response ? error.response.data : error.message);
    return null;
  }
}

export async function pinToIpfs(ipfsHash: string) {
  try {
    const response = await axios.post(
      `https://ipfs.blockfrost.io/api/v0/ipfs/pin/add/${ipfsHash}`,
      {},
      {
        headers: {
          project_id: settings.blockchain.ipfsBlockfrostProjectId, // Replace with actual Project ID
        },
      },
    );

    console.log('IPFS Pin Response:', response.data);
    return response.data;
  } catch (error: any) {
    console.error('Error pinning file:', error?.response ? error.response.data : error.message);
    return null;
  }
}

export async function saveTempJson(formattedOffsetDetails: any, ipfsHashs?: string[]) {
  try {
    const tempFilePath = path.resolve(`/tmp/formatted_data.json`); // AWS Lambda allows writing only to `/tmp/`
    const jsonData = {
      jobDetails:formattedOffsetDetails,
      // media:ipfsHashs,
    };

    // Write to a JSON file
    writeFileSync(tempFilePath, JSON.stringify(jsonData, null, 2));

    console.log(`✅ JSON file created at: ${tempFilePath}`);
    return tempFilePath; // Return path for reference
  } catch (error) {
    console.error('❌ Error saving JSON file:', error);
  }
}

export async function uploadLocalFileToIPFS(filePath: any) {
  try {
    const formData = new FormData();
    formData.append('file', createReadStream(filePath));

    const response = await axios.post('https://ipfs.blockfrost.io/api/v0/ipfs/add', formData, {
      headers: {
        ...formData.getHeaders(),
        project_id: settings.blockchain.ipfsBlockfrostProjectId, // Replace with actual Project ID
      },
    });

    console.log('IPFS Response:', response.data);
    return response.data;
  } catch (error: any) {
    console.error('Error uploading file:', error?.response ? error.response.data : error.message);
  }
}

export async function uploadBufferToIPFS(fileBuffer: Buffer, filename: string) {
  try {
    if (!fileBuffer || !filename) {
      throw new Error('Invalid file buffer or filename provided');
    }

    const formData = new FormData();
    formData.append('file', fileBuffer, { filename });

    const response = await axios.post('https://ipfs.blockfrost.io/api/v0/ipfs/add', formData, {
      headers: {
        ...formData.getHeaders(),
        project_id: settings.blockchain.ipfsBlockfrostProjectId, // Replace with your actual Project ID
      },
    });

    console.log('✅ IPFS Response:', response.data);
    return response.data;
  } catch (error: any) {
    console.error(
      '❌ Error uploading Buffer to IPFS:',
      error?.response ? error.response.data : error.message,
    );
    throw error;
  }
}
