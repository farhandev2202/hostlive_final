import { badRequest } from '@/lib/db';
import { fail, ok, requireAdmin } from '@/lib/http';
import { readPhotoUpload } from '@/lib/upload';
import { getWithdrawalProof, saveWithdrawalProof } from '@/modules/finance/finance-service';

function parseId(value: string) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw badRequest('INVALID_ID', 'ID pencairan tidak valid.');
  return id;
}

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await requireAdmin();
    const { id } = await ctx.params;
    const proof = await getWithdrawalProof(parseId(id));
    return new Response(new Uint8Array(proof.data), {
      headers: {
        'Content-Type': proof.mime,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (err) {
    return fail(err);
  }
}

export async function PUT(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const admin = await requireAdmin();
    const { id } = await ctx.params;
    const { bytes, mime } = await readPhotoUpload(req);
    return ok(await saveWithdrawalProof(admin, parseId(id), bytes, mime, Date.now()));
  } catch (err) {
    return fail(err);
  }
}
