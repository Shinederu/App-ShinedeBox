const prefix = "shinedebox:resume:v1:";
const lifetime = 7 * 24 * 60 * 60 * 1000;
export const chunkSize = 1048576;
export type Transfer = {
  file: File;
  owner: number;
  id: string;
  offset: number;
  checked?: number;
  key?: string;
  digests?: Uint8Array;
};

export function hex(data: Uint8Array) {
  return Array.from(data, n => n.toString(16).padStart(2, "0")).join("");
}

function read(key: string): string | undefined {
  const entry = localStorage.getItem(key);
  if (!entry) return;
  const match = /^([a-f0-9]{32}):(\d{13})$/.exec(entry);
  const age = match ? Date.now() - Number(match[2]) : Infinity;
  if (match && age >= 0 && age < lifetime) return match[1];
  localStorage.removeItem(key);
}

export function forget(job: Transfer) {
  try {
    if (job.key && read(job.key) === job.id) localStorage.removeItem(job.key);
  } catch { /* Storage may be disabled or revoked while the page is open. */ }
}

// Store only an opaque, account-specific key and the random upload identifier.
// Re-read the first block via the API to get its authoritative offset after a reload.
export async function prepare(job: Transfer, signal: AbortSignal) {
  if (job.digests || job.file.size <= chunkSize || !Number.isSafeInteger(job.owner) || job.owner <= 0) return;
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key?.startsWith(prefix)) read(key);
    }
  } catch { return; }

  // A name, size, timestamp or first block alone could all match a different file.
  // Keep only 32 bytes per block in memory and reuse them during the upload.
  const file = job.file;
  const header = new TextEncoder().encode(JSON.stringify([job.owner, file.name, file.size]));
  const bytes = new Uint8Array(header.length + 32 * Math.ceil(file.size / chunkSize));
  bytes.set(header);
  const digests = bytes.subarray(header.length);
  job.checked = 0;
  try {
    for (let offset = 0; offset < file.size; offset += chunkSize) {
      signal.throwIfAborted();
      const block = await file.slice(offset, offset + chunkSize).arrayBuffer();
      const digest = await crypto.subtle.digest("SHA-256", block);
      digests.set(new Uint8Array(digest), 32 * (offset / chunkSize));
      job.checked = offset + block.byteLength;
    }
    const key = prefix + hex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
    signal.throwIfAborted();
    job.digests = digests;
    try {
      job.id = read(key) ?? job.id;
      localStorage.setItem(key, job.id + ":" + Date.now());
      job.key = key;
    } catch { /* Continue in this tab if the browser refuses persistent storage. */ }
  } finally {
    job.checked = undefined;
  }
}
