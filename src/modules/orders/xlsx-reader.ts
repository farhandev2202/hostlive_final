import yauzl from 'yauzl';

export const XLSX_MAX_BYTES = 5 * 1024 * 1024;
export const XLSX_MAX_UNCOMPRESSED_BYTES = 64 * 1024 * 1024;
export const XLSX_MAX_ENTRIES = 512;

export class XlsxReadError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'XlsxReadError';
    this.code = code;
  }
}

export type SheetRow = { rowNumber: number; cells: string[] };

function decodeNumeric(codePoint: number): string {
  if (!Number.isInteger(codePoint) || codePoint < 0 || codePoint > 0x10ffff || (codePoint >= 0xd800 && codePoint <= 0xdfff)) return '\uFFFD';
  return String.fromCodePoint(codePoint);
}

export function decodeXml(text: string): string {
  return text
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => decodeNumeric(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => decodeNumeric(Number(dec)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function attr(attrs: string, name: string): string | undefined {
  const re = new RegExp(`(?:^|\\s)${name}="([^"]*)"`);
  return attrs.match(re)?.[1];
}

function colToIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function parseSharedStrings(xml: string): string[] {
  const out: string[] = [];
  const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  let m: RegExpExecArray | null;
  while ((m = siRe.exec(xml))) {
    let text = '';
    const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
    let t: RegExpExecArray | null;
    while ((t = tRe.exec(m[1]))) text += decodeXml(t[1]);
    out.push(text);
  }
  return out;
}

function parseSheetXml(xml: string, shared: string[]): SheetRow[] {
  const rows: SheetRow[] = [];
  const dataMatch = xml.match(/<sheetData\b[^>]*>([\s\S]*?)<\/sheetData>/);
  if (!dataMatch) return rows;
  const rowRe = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g;
  let rm: RegExpExecArray | null;
  let autoRow = 0;
  while ((rm = rowRe.exec(dataMatch[1]))) {
    autoRow += 1;
    const rowNum = Number(attr(rm[1], 'r') ?? autoRow) || autoRow;
    const inner = rm[2] ?? '';
    const cells: string[] = [];
    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cm: RegExpExecArray | null;
    let autoCol = -1;
    while ((cm = cellRe.exec(inner))) {
      const ref = attr(cm[1], 'r');
      const colLetters = ref?.match(/^[A-Za-z]+/)?.[0];
      const col = colLetters ? colToIndex(colLetters) : autoCol + 1;
      autoCol = col;
      const type = attr(cm[1], 't') ?? 'n';
      const body = cm[2] ?? '';
      let value = '';
      if (type === 'inlineStr') {
        const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
        let t: RegExpExecArray | null;
        while ((t = tRe.exec(body))) value += decodeXml(t[1]);
      } else {
        const v = body.match(/<v\b[^>]*>([\s\S]*?)<\/v>/);
        const raw = v ? decodeXml(v[1]) : '';
        if (type === 's') value = shared[Number(raw)] ?? '';
        else if (type === 'b') value = raw === '1' ? 'TRUE' : 'FALSE';
        else value = raw;
      }
      while (cells.length < col) cells.push('');
      cells[col] = value;
    }
    while (cells.length && cells[cells.length - 1] === '') cells.pop();
    rows.push({ rowNumber: rowNum, cells });
  }
  return rows;
}

/**
 * Minimal XLSX reader on top of yauzl. Reads inline/shared strings and cached values from the first sheet,
 * ignores the worksheet <dimension> metadata (some exports report A1 only).
 */
export async function readXlsxRows(buffer: Buffer): Promise<{ rows: SheetRow[]; sheetName: string }> {
  if (buffer.length > XLSX_MAX_BYTES) throw new XlsxReadError('FILE_TOO_LARGE', 'Ukuran file melebihi 5 MB.');
  if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
    throw new XlsxReadError('NOT_XLSX', 'File bukan arsip .xlsx yang valid.');
  }

  const entries = new Map<string, Buffer>();
  let totalBytes = 0;
  let entryCount = 0;
  let sheetFallback: string | null = null;

  await new Promise<void>((resolve, reject) => {
    yauzl.fromBuffer(buffer, { lazyEntries: true }, (err, zipfile) => {
      if (err || !zipfile) {
        reject(new XlsxReadError('NOT_XLSX', 'File bukan arsip .xlsx yang valid.'));
        return;
      }
      let settled = false;
      const stop = (e?: Error) => {
        if (settled) return;
        settled = true;
        try {
          zipfile.close();
        } catch {
          /* already closed */
        }
        if (e) reject(e);
        else resolve();
      };
      zipfile.on('error', () => stop(new XlsxReadError('NOT_XLSX', 'Arsip .xlsx rusak atau tidak dapat dibaca.')));
      zipfile.on('end', () => stop());
      zipfile.on('entry', (entry: yauzl.Entry) => {
        entryCount += 1;
        if (entryCount > XLSX_MAX_ENTRIES) {
          stop(new XlsxReadError('ZIP_TOO_MANY_ENTRIES', `Arsip memiliki lebih dari ${XLSX_MAX_ENTRIES} entri.`));
          return;
        }
        if (entry.uncompressedSize > XLSX_MAX_UNCOMPRESSED_BYTES || totalBytes + entry.uncompressedSize > XLSX_MAX_UNCOMPRESSED_BYTES) {
          stop(new XlsxReadError('ZIP_TOO_LARGE', 'Ukuran hasil ekstraksi melebihi 64 MB.'));
          return;
        }
        const name = entry.fileName;
        const wanted =
          name === 'xl/workbook.xml' ||
          name === 'xl/_rels/workbook.xml.rels' ||
          name === 'xl/sharedStrings.xml' ||
          /^xl\/worksheets\/.*\.xml$/i.test(name);
        const isWorksheet = /^xl\/worksheets\/[^/]+\.xml$/i.test(name);
        if (isWorksheet && !sheetFallback) sheetFallback = name;

        zipfile.openReadStream(entry, (streamErr, stream) => {
          if (streamErr || !stream) {
            stop(new XlsxReadError('NOT_XLSX', 'Arsip .xlsx rusak atau tidak dapat dibaca.'));
            return;
          }
          const chunks: Buffer[] = [];
          let entryBytes = 0;
          stream.on('data', (chunk: Buffer) => {
            entryBytes += chunk.length;
            totalBytes += chunk.length;
            if (entryBytes > XLSX_MAX_UNCOMPRESSED_BYTES || totalBytes > XLSX_MAX_UNCOMPRESSED_BYTES) {
              stream.destroy();
              stop(new XlsxReadError('ZIP_TOO_LARGE', 'Ukuran hasil ekstraksi melebihi 64 MB.'));
              return;
            }
            if (wanted) chunks.push(chunk);
          });
          stream.on('error', () => stop(new XlsxReadError('NOT_XLSX', 'Arsip .xlsx rusak atau tidak dapat dibaca.')));
          stream.on('end', () => {
            if (settled) return;
            if (wanted) entries.set(name, Buffer.concat(chunks));
            zipfile.readEntry();
          });
        });
      });
      zipfile.readEntry();
    });
  });

  const workbookXml = entries.get('xl/workbook.xml')?.toString('utf8');
  if (!workbookXml) throw new XlsxReadError('NOT_XLSX', 'Workbook tidak ditemukan di dalam file.');
  const sheetTag = workbookXml.match(/<sheet\b[^>]*>/)?.[0] ?? '';
  const sheetName = sheetTag ? decodeXml(attr(sheetTag, 'name') ?? 'Sheet1') : 'Sheet1';
  const relationMatch = sheetTag.match(/(?:^|\s)(?:r|relationships):id="([^"]+)"/) ?? sheetTag.match(/(?:^|\s)id="([^"]+)"/);
  const relId = relationMatch?.[1];

  let sheetPath: string | null = null;
  const relsXml = entries.get('xl/_rels/workbook.xml.rels')?.toString('utf8');
  if (relId && relsXml) {
    const relRe = /<Relationship\b[^>]*>/g;
    let m: RegExpExecArray | null;
    while ((m = relRe.exec(relsXml))) {
      const tag = m[0];
      if (attr(tag, 'Id') === relId) {
        const target = attr(tag, 'Target');
        if (target) sheetPath = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
        break;
      }
    }
  }
  if (!sheetPath || !entries.has(sheetPath)) sheetPath = sheetFallback;
  if (!sheetPath || !entries.has(sheetPath)) throw new XlsxReadError('NO_SHEET', 'Lembar kerja tidak ditemukan di dalam file.');

  const sharedXml = entries.get('xl/sharedStrings.xml')?.toString('utf8');
  const shared = sharedXml ? parseSharedStrings(sharedXml) : [];
  const rows = parseSheetXml(entries.get(sheetPath)!.toString('utf8'), shared);
  return { rows, sheetName };
}
