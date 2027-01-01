import { describe, expect, it } from 'vitest';
import { buildXlsx } from '@/lib/xlsx-writer';

describe('buildXlsx', () => {
  it('strips XML 1.0-invalid control characters and escapes markup', () => {
    const buf = buildXlsx([{ name: 'Sheet1', rows: [['a\u000bb', '<>&"']] }]);
    const xml = buf.toString('utf8').match(/<worksheet[\s\S]*<\/worksheet>/)?.[0] ?? '';
    expect(xml).not.toContain('\u000b');
    expect(xml).toContain('<t xml:space="preserve">ab</t>');
    expect(xml).toContain('<t xml:space="preserve">&lt;&gt;&amp;&quot;</t>');
  });
});
