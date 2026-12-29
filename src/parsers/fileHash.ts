import { sha256Bytes } from '../core/sha256';

/**
 * Tính SHA-256 hex (64 ký tự thường) từ ArrayBuffer hoặc Uint8Array.
 */
export async function computeArrayBufferHash(
  input: ArrayBuffer | Uint8Array
): Promise<string> {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  return sha256Bytes(bytes);
}

/**
 * Tính SHA-256 hex của file gốc (File / Blob) để phát hiện tải nhầm file trùng.
 */
export async function computeFileHash(file: Blob): Promise<string> {
  const buffer = await file.arrayBuffer();
  return computeArrayBufferHash(buffer);
}
