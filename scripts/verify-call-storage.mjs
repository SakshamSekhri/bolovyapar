import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { randomUUID } from 'node:crypto';

const bucket = process.env.CALL_RECORDING_S3_BUCKET;
if (!bucket) throw new Error('Recording storage is not configured');
const client = new S3Client({ endpoint: process.env.CALL_RECORDING_S3_ENDPOINT,
  region: process.env.CALL_RECORDING_S3_REGION, forcePathStyle: true,
  credentials: { accessKeyId: process.env.CALL_RECORDING_S3_ACCESS_KEY,
    secretAccessKey: process.env.CALL_RECORDING_S3_SECRET_KEY } });
const key = `calls/setup-check-${randomUUID()}.txt`;
try {
  await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: 'BoloVyapar setup check', ContentType: 'text/plain' }));
  const result = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  if (await result.Body?.transformToString() !== 'BoloVyapar setup check')
    throw new Error('Recording storage returned incorrect content');
  console.log('Private recording storage read/write passed');
} finally {
  await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
}
