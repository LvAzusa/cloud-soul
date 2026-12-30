import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client
} from "@aws-sdk/client-s3";
import type { S3Config } from "../types.js";

export interface RemoteObjectSummary {
  key: string; // Relative to prefix
  etag: string;
  size: number;
  lastModified?: string;
}

export interface RemoteObjectData {
  body: Buffer;
  etag: string;
  contentType?: string;
}

export interface ObjectWriteConditions {
  ifMatch?: string;
  ifNoneMatch?: string;
}

export class ObjectStoragePreconditionError extends Error {
  constructor(readonly key: string) {
    super("Object changed during write: " + key);
    this.name = "ObjectStoragePreconditionError";
  }
}

export interface ObjectStorageAdapter {
  testConnection(): Promise<{ ok: boolean; latencyMs: number; message: string }>;
  listObjects(subPrefix: string): Promise<RemoteObjectSummary[]>;
  headObject(relKey: string): Promise<{ exists: boolean; etag?: string; size?: number }>;
  getObject(relKey: string): Promise<RemoteObjectData | null>;
  putObject(relKey: string, body: Buffer | string, contentType?: string, conditions?: ObjectWriteConditions): Promise<{ etag: string }>;
  deleteObject(relKey: string): Promise<void>;
}

function normalizeRelKey(relKey: string): string {
  return relKey.replace(/^\/+/, "");
}

function stripQuotes(etag?: string): string {
  return (etag || "").replace(/^"+|"+$/g, "");
}

export class S3ObjectStorage implements ObjectStorageAdapter {
  private readonly client: S3Client;
  private readonly bucket: string;
  private readonly prefix: string;

  constructor(config: S3Config) {
    this.bucket = config.bucket;
    this.prefix = config.prefix.replace(/^\/+|\/+$/g, "");
    this.client = new S3Client({
      endpoint: config.endpoint,
      region: config.region || "auto",
      forcePathStyle: config.forcePathStyle,
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey
      },
      // Avoid incompatible checksum headers on R2/OSS/COS/MinIO
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED"
    });
  }

  private fullKey(relKey: string): string {
    const clean = normalizeRelKey(relKey);
    return this.prefix ? `${this.prefix}/${clean}` : clean;
  }

  private toRelKey(fullKey: string): string {
    if (!this.prefix) return fullKey;
    const expected = `${this.prefix}/`;
    return fullKey.startsWith(expected) ? fullKey.slice(expected.length) : fullKey;
  }

  async testConnection(): Promise<{ ok: boolean; latencyMs: number; message: string }> {
    const start = Date.now();
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
      return {
        ok: true,
        latencyMs: Date.now() - start,
        message: `Connected to bucket "${this.bucket}"`
      };
    } catch (err) {
      // Some scoped tokens disallow HeadBucket but allow ListObjectsV2 on prefix
      try {
        await this.client.send(
          new ListObjectsV2Command({
            Bucket: this.bucket,
            Prefix: this.prefix ? `${this.prefix}/` : undefined,
            MaxKeys: 1
          })
        );
        return {
          ok: true,
          latencyMs: Date.now() - start,
          message: `Connected to bucket "${this.bucket}" (prefix scoped)`
        };
      } catch (listErr) {
        const msg = listErr instanceof Error ? listErr.message : String(err);
        return {
          ok: false,
          latencyMs: Date.now() - start,
          message: msg
        };
      }
    }
  }

  async listObjects(subPrefix: string): Promise<RemoteObjectSummary[]> {
    const prefix = this.fullKey(subPrefix);
    const items: RemoteObjectSummary[] = [];
    let continuationToken: string | undefined;

    do {
      const resp = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.bucket,
          Prefix: prefix,
          ContinuationToken: continuationToken
        })
      );
      for (const obj of resp.Contents ?? []) {
        if (!obj.Key) continue;
        items.push({
          key: this.toRelKey(obj.Key),
          etag: stripQuotes(obj.ETag),
          size: obj.Size ?? 0,
          lastModified: obj.LastModified?.toISOString()
        });
      }
      continuationToken = resp.IsTruncated ? resp.NextContinuationToken : undefined;
    } while (continuationToken);

    return items;
  }

  async headObject(relKey: string): Promise<{ exists: boolean; etag?: string; size?: number }> {
    try {
      const resp = await this.client.send(
        new HeadObjectCommand({
          Bucket: this.bucket,
          Key: this.fullKey(relKey)
        })
      );
      return {
        exists: true,
        etag: stripQuotes(resp.ETag),
        size: resp.ContentLength
      };
    } catch (err) {
      if (isNotFoundError(err)) {
        return { exists: false };
      }
      throw err;
    }
  }

  async getObject(relKey: string): Promise<RemoteObjectData | null> {
    try {
      const resp = await this.client.send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: this.fullKey(relKey)
        })
      );
      if (!resp.Body) return null;
      const bytes = await resp.Body.transformToByteArray();
      return {
        body: Buffer.from(bytes),
        etag: stripQuotes(resp.ETag),
        contentType: resp.ContentType
      };
    } catch (err) {
      if (isNotFoundError(err)) {
        return null;
      }
      throw err;
    }
  }

  async putObject(relKey: string, body: Buffer | string, contentType?: string, conditions?: ObjectWriteConditions): Promise<{ etag: string }> {
    const buffer = typeof body === "string" ? Buffer.from(body, "utf8") : body;
    const resp = await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: this.fullKey(relKey),
        Body: buffer,
        ContentType: contentType,
        IfMatch: conditions?.ifMatch ? '"' + stripQuotes(conditions.ifMatch) + '"' : undefined,
        IfNoneMatch: conditions?.ifNoneMatch
      })
    ).catch((error) => {
      if ([409, 412].includes(error?.$metadata?.httpStatusCode) ||
          ["PreconditionFailed", "ConditionalRequestConflict"].includes(error?.name)) {
        throw new ObjectStoragePreconditionError(relKey);
      }
      throw error;
    });
    return { etag: stripQuotes(resp.ETag) };
  }

  async deleteObject(relKey: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({
        Bucket: this.bucket,
        Key: this.fullKey(relKey)
      })
    );
  }
}

function isNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
  return (
    e.name === "NotFound" ||
    e.name === "NoSuchKey" ||
    e.$metadata?.httpStatusCode === 404
  );
}
