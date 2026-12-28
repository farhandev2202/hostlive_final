import { fail, ok, requireAdmin } from '@/lib/http';
import { readXlsxUpload } from '@/lib/upload';
import { previewImport } from '@/modules/imports/import-service';

export async function POST(req: Request) {
  try {
    await requireAdmin();
    const { buffer, filename, studioId } = await readXlsxUpload(req);
    return ok(await previewImport(buffer, filename, studioId, Date.now()));
  } catch (err) {
    return fail(err);
  }
}
