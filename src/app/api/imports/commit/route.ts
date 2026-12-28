import { fail, ok, requireAdmin } from '@/lib/http';
import { readXlsxUpload } from '@/lib/upload';
import { commitImport } from '@/modules/imports/import-service';

export async function POST(req: Request) {
  try {
    const admin = await requireAdmin();
    const { buffer, filename, studioId, approveVerified } = await readXlsxUpload(req);
    const data = await commitImport(admin, buffer, filename, studioId, approveVerified, Date.now());
    return ok(data, data.noop ? 200 : 201);
  } catch (err) {
    return fail(err);
  }
}
