import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

/** Private files. Nothing here is public: the API checks access, then passes the bytes on itself. */
export interface FileStore {
  put(key: string, body: Buffer, mime: string): Promise<void>;
  get(key: string): Promise<Buffer>;
}

const s3Store = (bucket: string): FileStore => {
  const s3 = new S3Client({});
  return {
    async put(Key, Body, ContentType) { await s3.send(new PutObjectCommand({ Bucket: bucket, Key, Body, ContentType })); },
    async get(Key) {
      const { Body } = await s3.send(new GetObjectCommand({ Bucket: bucket, Key }));
      return Buffer.from(await Body!.transformToByteArray());
    },
  };
};

/** A folder on this computer, for local work and tests. */
export const folderStore = (folder: string): FileStore => {
  const root = resolve(folder);
  const pathOf = (key: string) => {
    const path = resolve(root, key);
    if (!path.startsWith(root + sep)) throw new Error("A file key must stay inside the folder");
    return path;
  };
  return {
    async put(key, body) {
      await mkdir(dirname(pathOf(key)), { recursive: true });
      await writeFile(pathOf(key), body);
    },
    get: (key) => readFile(pathOf(key)),
  };
};

export function filesFromEnv(): FileStore {
  const bucket = process.env.MEDIA_BUCKET;
  if (bucket) return s3Store(bucket);
  if (process.env.NODE_ENV === "production") throw new Error("MEDIA_BUCKET is required in production");
  return folderStore(process.env.MEDIA_FOLDER ?? ".data/media");
}

/** The type a file really is, from its first bytes, or null when it is not one we accept. */
export function sniff(b: Buffer): string | null {
  if (b.subarray(0, 5).toString("latin1") === "%PDF-") return "application/pdf";
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return "image/jpeg";
  if (b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  return null;
}
