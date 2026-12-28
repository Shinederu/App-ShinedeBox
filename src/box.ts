import { chunkSize, prepare, forget, hex, type Transfer } from "./resume";
import { createAuthClient, createMemoryStorage } from "@shinederu/auth-core";

export const auth = createAuthClient({
  baseUrl: import.meta.env.VITE_AUTH_API_URL || "https://api.shinederu.ch/auth/",
  storage: createMemoryStorage(),
});
const base = (import.meta.env.VITE_BOX_API_URL || "https://api.shinederu.ch/box").replace(/\/+$/, "");

export type Item = {
  id: number;
  name: string;
  size: number;
  created_at: string;
  deleted_at: string | null;
  active_share_count: number;
  download_count: number;
  download_url: string;
  owner_username: string | null;
};
export type Share = {
  token: string;
  is_usable: boolean;
  is_active: boolean;
  share_url: string;
  download_url: string;
  expires_at: string | null;
  max_downloads: number | null;
  download_count: number;
  file?: Item;
};
export type Session = { authenticated: boolean; is_admin: boolean; user?: {username: string; id: number} };
export type Stats = {file_count: number; total_size: number; active_share_count: number; total_downloads: number};
export class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export async function request<T>(path: string, data?: object, signal?: AbortSignal): Promise<T> {
  const multipart = data instanceof FormData;
  const response = await fetch(base + "/" + path, {
    method: data ? "POST" : "GET",
    credentials: "include",
    cache: "no-store",
    signal,
    body: multipart ? data : data ? JSON.stringify(data) : undefined,
    headers: data && !multipart ? { "Content-Type": "application/json" } : undefined,
  });
  const envelope = await response.json().catch(() => null);
  if (!response.ok || envelope?.success !== true) {
    throw new ApiError(envelope?.error || "La requête a échoué.", response.status);
  }
  return envelope.data as T;
}

type Ack = {offset: number; file?: Item};

export const maxFileSizeGo = 100;
export function exceedsFileLimit(file: File) {
  return file.size > maxFileSizeGo * 1024 ** 3;
}

export async function transfer(job: Transfer, signal: AbortSignal) {
  if (!job.file.size) throw Error("Ce fichier est vide.");
  if (exceedsFileLimit(job.file)) throw Error(`Ce fichier dépasse la limite de ${maxFileSizeGo} Go.`);
  await prepare(job, signal);
  while (job.offset < job.file.size) {
    signal.throwIfAborted();
    const chunk = job.file.slice(job.offset, job.offset + chunkSize);
    const start = (job.offset / chunkSize) * 32;
    const sha = hex(job.digests?.subarray(start, start + 32)
      ?? new Uint8Array(await crypto.subtle.digest("SHA-256", await chunk.arrayBuffer())));
    const form = new FormData();
    form.set("upload", job.id);
    form.set("name", job.file.name);
    form.set("total", String(job.file.size));
    form.set("offset", String(job.offset));
    form.set("sha256", sha);
    form.set("chunk", chunk, "piece");
    for (let attempt = 0; ; attempt++) {
      try {
        const timeout = AbortSignal.timeout(job.offset + chunk.size === job.file.size ? 900000 : 90000);
        const ack = await request<Ack>("upload.php", form, AbortSignal.any([signal, timeout]));
        if (!Number.isSafeInteger(ack.offset) || ack.offset < 0 || ack.offset === job.offset ||
            ack.offset > job.file.size || (ack.offset === job.file.size ? !ack.file : !!(ack.offset % chunkSize))) {
          throw new ApiError("Impossible de vérifier la progression de l’envoi.", 400);
        }
        job.offset = ack.offset;
        if (ack.file) forget(job);
        break;
      } catch (error) {
        if (signal.aborted || attempt >= 2 || (error instanceof ApiError && error.status < 500)) throw error;
        await new Promise(resolve => setTimeout(resolve, 750 * 2 ** attempt));
      }
    }
  }
}
