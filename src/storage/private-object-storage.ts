import { createHash, createHmac } from "node:crypto";

export interface PrivateObjectStorageConfig {
  readonly endpoint: string;
  readonly bucket: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  readonly region: string;
}

export interface SignedObjectUrl {
  readonly url: string;
  readonly expiresAt: string;
}

const AMZ_ALGORITHM = "AWS4-HMAC-SHA256";
const MAX_PRESIGN_SECONDS = 900;

function hmac(key: Buffer | string, value: string): Buffer {
  return createHmac("sha256", key).update(value, "utf8").digest();
}

function encodePathSegment(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/gu, character =>
    `%${character.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

function canonicalPath(path: string): string {
  return path.split("/").map(encodePathSegment).join("/");
}

function signingKey(secret: string, date: string, region: string): Buffer {
  const dateKey = hmac(`AWS4${secret}`, date);
  const regionKey = hmac(dateKey, region);
  const serviceKey = hmac(regionKey, "s3");
  return hmac(serviceKey, "aws4_request");
}

function timestamp(now: Date): { readonly amzDate: string; readonly shortDate: string } {
  const iso = now.toISOString().replace(/[:-]|\.\d{3}/gu, "");
  return { amzDate: iso, shortDate: iso.slice(0, 8) };
}

function canonicalQuery(params: URLSearchParams): string {
  return [...params.entries()]
    .sort(([leftKey, leftValue], [rightKey, rightValue]) => {
      const left = `${leftKey}=${leftValue}`;
      const right = `${rightKey}=${rightValue}`;
      return left < right ? -1 : left > right ? 1 : 0;
    })
    .map(([key, value]) => `${encodePathSegment(key)}=${encodePathSegment(value)}`)
    .join("&");
}

/**
 * Creates short-lived, object-specific S3 Signature V4 URLs. The bucket must
 * be configured as private at the provider; this signer never changes ACLs.
 * Callers must generate opaque, server-owned object keys.
 */
export function createPrivateObjectStorage(config: PrivateObjectStorageConfig) {
  const endpoint = new URL(config.endpoint);
  if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password ||
      endpoint.search || endpoint.hash || (endpoint.pathname !== "/" && endpoint.pathname !== "") ||
      !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/u.test(config.bucket) ||
      !/^[A-Za-z0-9+=,.@_-]{1,128}$/u.test(config.accessKeyId) || !config.secretAccessKey || !/^[a-z0-9-]{1,64}$/u.test(config.region)) {
    throw new TypeError("Private object storage configuration is invalid.");
  }

  const rootPath = endpoint.pathname.replace(/\/$/u, "");
  const host = endpoint.host;

  const presign = (
    method: "PUT" | "GET" | "HEAD" | "DELETE",
    objectKey: string,
    expiresInSeconds: number,
    now = new Date()
  ): SignedObjectUrl => {
    if (!objectKey || Buffer.byteLength(objectKey, "utf8") > 512 || objectKey.startsWith("/") ||
        objectKey.split("/").some(part => !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u.test(part)) ||
        !Number.isInteger(expiresInSeconds) || expiresInSeconds < 1 ||
        expiresInSeconds > MAX_PRESIGN_SECONDS) {
      throw new TypeError("Private object URL request is invalid.");
    }

    const { amzDate, shortDate } = timestamp(now);
    const scope = `${shortDate}/${config.region}/s3/aws4_request`;
    const path = canonicalPath(`${rootPath}/${config.bucket}/${objectKey}`);
    const params = new URLSearchParams({
      "X-Amz-Algorithm": AMZ_ALGORITHM,
      "X-Amz-Credential": `${config.accessKeyId}/${scope}`,
      "X-Amz-Date": amzDate,
      "X-Amz-Expires": String(expiresInSeconds),
      "X-Amz-SignedHeaders": "host"
    });
    const query = canonicalQuery(params);
    const canonicalRequest = [
      method,
      path,
      query,
      `host:${host}\n`,
      "host",
      "UNSIGNED-PAYLOAD"
    ].join("\n");
    const stringToSign = [
      AMZ_ALGORITHM,
      amzDate,
      scope,
      createHash("sha256").update(canonicalRequest, "utf8").digest("hex")
    ].join("\n");
    const signature = createHmac("sha256", signingKey(config.secretAccessKey, shortDate, config.region))
      .update(stringToSign, "utf8").digest("hex");
    const url = new URL(endpoint.origin);
    url.pathname = path;
    url.search = `${query}&X-Amz-Signature=${signature}`;
    return {
      url: url.toString(),
      expiresAt: new Date(now.getTime() + expiresInSeconds * 1000).toISOString()
    };
  };

  return {
    createUploadUrl(objectKey: string, expiresInSeconds = 300, now?: Date) {
      return presign("PUT", objectKey, expiresInSeconds, now);
    },
    createDownloadUrl(objectKey: string, expiresInSeconds = 120, now?: Date) {
      return presign("GET", objectKey, expiresInSeconds, now);
    },
    createHeadUrl(objectKey: string, expiresInSeconds = 60, now?: Date) {
      return presign("HEAD", objectKey, expiresInSeconds, now);
    },
    createDeleteUrl(objectKey: string, expiresInSeconds = 60, now?: Date) {
      return presign("DELETE", objectKey, expiresInSeconds, now);
    }
  };
}

export function readPrivateObjectStorageConfig(
  environment: NodeJS.ProcessEnv = process.env
): PrivateObjectStorageConfig | null {
  const endpoint = environment.RINOVYX_OBJECT_STORAGE_ENDPOINT;
  const bucket = environment.RINOVYX_OBJECT_STORAGE_BUCKET;
  const accessKeyId = environment.RINOVYX_OBJECT_STORAGE_ACCESS_KEY_ID;
  const secretAccessKey = environment.RINOVYX_OBJECT_STORAGE_SECRET_ACCESS_KEY;
  const region = environment.RINOVYX_OBJECT_STORAGE_REGION;
  const privateBucketConfirmed = environment.RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED;
  if (privateBucketConfirmed !== "true" ||
      ![endpoint, bucket, accessKeyId, secretAccessKey, region].every(value =>
        typeof value === "string" && value.length > 0
      )) return null;
  return { endpoint: endpoint!, bucket: bucket!, accessKeyId: accessKeyId!, secretAccessKey: secretAccessKey!, region: region! };
}
