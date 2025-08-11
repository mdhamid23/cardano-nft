import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

const settings = {
  s3: {
    nftsBucketName: 'carbonstream-development-nfts-storage', // Replace with your actual S3 bucket name
  },
}

export class S3ClientWrapper {
  private static instance: S3Client;

  private constructor() {} // Prevent instantiation

  static getInstance(): S3Client {
    if (!S3ClientWrapper.instance) {
      S3ClientWrapper.instance = new S3Client({
        forcePathStyle: true, // Required for MinIO compatibility
      });
    }
    return S3ClientWrapper.instance;
  }

  static async uploadFile(path: string, file: Buffer, mimeType: string) {
    const client = S3ClientWrapper.getInstance();
    const command = new PutObjectCommand({
      Bucket: settings.s3.nftsBucketName,
      Key: path,
      Body: file,
      ContentType: mimeType,
    });
    return client.send(command);
  }

  static async getFileUrl(path: string, expiresInSeconds = 300): Promise<string> {
    const client = S3ClientWrapper.getInstance();
    const command = new GetObjectCommand({
      Bucket: settings.s3.nftsBucketName,
      Key: path,
    });
    return getSignedUrl(client, command, { expiresIn: expiresInSeconds });
  }

  static async deleteFile(path: string) {
    const client = S3ClientWrapper.getInstance();
    const command = new DeleteObjectCommand({
      Bucket: settings.s3.nftsBucketName,
      Key: path,
    });
    return client.send(command);
  }
}
