import { badRequest } from '@/lib/db';

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
export const MAX_AVATAR_BYTES = 2 * 1024 * 1024;
// Multipart boundaries and small form fields sit around the file; the file itself is checked at 5 MB below.
const MAX_BODY_BYTES = MAX_UPLOAD_BYTES + 512 * 1024;
const MAX_AVATAR_BODY_BYTES = MAX_AVATAR_BYTES + 64 * 1024;

export async function readStreamWithLimit(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
  tooLargeMessage = 'Ukuran file melebihi 5 MB.',
): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw badRequest('FILE_TOO_LARGE', tooLargeMessage);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export async function readPhotoUpload(req: Request): Promise<{ bytes: Buffer; mime: string }> {
  let raw: Uint8Array;
  try {
    if (!req.body) throw badRequest('INVALID_PHOTO', 'Unggahan harus berupa multipart/form-data dengan file foto.');
    raw = await readStreamWithLimit(req.body, MAX_AVATAR_BODY_BYTES, 'Ukuran foto melebihi 2 MB.');
  } catch (err) {
    if (err instanceof Error && 'code' in err) throw err;
    throw badRequest('INVALID_PHOTO', 'Unggahan harus berupa multipart/form-data dengan file foto.');
  }
  let form: FormData;
  try {
    const rebuilt = new Request(req.url, {
      method: 'PUT',
      headers: { 'content-type': req.headers.get('content-type') ?? '' },
      body: raw.buffer as ArrayBuffer,
    });
    form = await rebuilt.formData();
  } catch {
    throw badRequest('INVALID_PHOTO', 'Unggahan harus berupa multipart/form-data dengan file foto.');
  }
  const file = form.get('photo');
  if (!(file instanceof File) || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > MAX_AVATAR_BYTES || file.size === 0) {
    throw badRequest('INVALID_PHOTO', 'Gunakan foto JPG, PNG, atau WebP maksimal 2 MB.');
  }
  const bytes = Buffer.from(await file.arrayBuffer());
  const valid = file.type === 'image/jpeg'
    ? bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))
    : file.type === 'image/png'
      ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      : bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
  if (!valid) throw badRequest('INVALID_PHOTO', 'Isi file foto tidak valid.');
  return { bytes, mime: file.type };
}

export async function readXlsxUpload(req: Request): Promise<{ buffer: Buffer; filename: string; studioId: string | null; approveVerified: boolean }> {
  let bytes: Uint8Array;
  try {
    if (!req.body) throw badRequest('INVALID_UPLOAD', 'Unggahan harus berupa multipart/form-data dengan file .xlsx.');
    bytes = await readStreamWithLimit(req.body, MAX_BODY_BYTES);
  } catch (err) {
    if (err instanceof Error && 'code' in err) throw err;
    throw badRequest('INVALID_UPLOAD', 'Unggahan harus berupa multipart/form-data dengan file .xlsx.');
  }
  let form: FormData;
  try {
    const rebuilt = new Request(req.url, {
      method: 'POST',
      headers: { 'content-type': req.headers.get('content-type') ?? '' },
      body: bytes.buffer as ArrayBuffer,
    });
    form = await rebuilt.formData();
  } catch {
    throw badRequest('INVALID_UPLOAD', 'Unggahan harus berupa multipart/form-data dengan file .xlsx.');
  }
  const file = form.get('file');
  if (!file || typeof file === 'string') throw badRequest('FILE_REQUIRED', 'Pilih file Excel terlebih dahulu.');
  if (file.size > MAX_UPLOAD_BYTES) throw badRequest('FILE_TOO_LARGE', 'Ukuran file melebihi 5 MB.');
  const filename = (file.name || 'upload.xlsx').slice(0, 255);
  const studioIdRaw = form.get('studioId');
  const studioId = typeof studioIdRaw === 'string' && studioIdRaw.trim() ? studioIdRaw.trim() : null;
  const approveRaw = form.get('approveVerified');
  const approveVerified = approveRaw === 'true' || approveRaw === '1' || approveRaw === 'on';
  const buffer = Buffer.from(await file.arrayBuffer());
  if (buffer.length > MAX_UPLOAD_BYTES) throw badRequest('FILE_TOO_LARGE', 'Ukuran file melebihi 5 MB.');
  return { buffer, filename, studioId, approveVerified };
}
