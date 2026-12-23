import crypto from "node:crypto";
import path from "node:path";

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
let lastTime = 0;
let lastRand: Uint8Array = new Uint8Array(10);

export function createUlid(nowMs = Date.now()): string {
  const timeChars = new Array<string>(10);
  let t = nowMs;
  for (let i = 9; i >= 0; i--) {
    timeChars[i] = CROCKFORD[t % 32];
    t = Math.floor(t / 32);
  }

  let rand: Uint8Array;
  if (nowMs === lastTime) {
    rand = new Uint8Array(lastRand);
    for (let i = 9; i >= 0; i--) {
      if (rand[i] < 255) {
        rand[i] += 1;
        break;
      }
      rand[i] = 0;
    }
  } else {
    lastTime = nowMs;
    rand = crypto.randomBytes(10);
  }
  lastRand = rand;

  let bits = 0n;
  for (const byte of rand) {
    bits = (bits << 8n) | BigInt(byte);
  }
  const randChars = new Array<string>(16);
  for (let i = 15; i >= 0; i--) {
    randChars[i] = CROCKFORD[Number(bits & 31n)];
    bits >>= 5n;
  }

  return timeChars.join("") + randChars.join("");
}

export function sha256Buffer(data: Buffer | Uint8Array | string): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

export function slugifyId(input: string, fallbackPrefix = "item"): string {
  const cleaned = input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  if (cleaned) return cleaned;
  return `${fallbackPrefix}-${createUlid().slice(-8).toLowerCase()}`;
}

export function monthKey(isoOrDate: string | Date = new Date()): string {
  const d = typeof isoOrDate === "string" ? new Date(isoOrDate) : isoOrDate;
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  return `${yyyy}-${mm}`;
}

const MIME_MAP: Record<string, string> = {
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".yaml": "application/yaml; charset=utf-8",
  ".yml": "application/yaml; charset=utf-8",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".mp4": "video/mp4",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".zip": "application/zip"
};

export function guessMimeType(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  return MIME_MAP[ext] ?? "application/octet-stream";
}
