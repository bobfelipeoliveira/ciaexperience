/**
 * Extração de texto de anexos NO NAVEGADOR (nada é enviado a serviços externos).
 *  • PDF com texto → pdf.js         • Word .docx → mammoth
 *  • Excel .xlsx / CSV → exceljs    • Imagens → OCR local (Tesseract, já usado no CIA LAB)
 * PDF escaneado (só imagem) e Word antigo (.doc) não têm texto extraível de forma
 * confiável: o arquivo é guardado e o texto deve ser revisado/digitado.
 */
export const ATTACH_ACCEPT = '.pdf,.docx,.xlsx,.csv,.txt,image/png,image/jpeg,image/webp';
export const ATTACH_MAX = 20 * 1024 * 1024;

export const STORAGE_MIME: Record<string, string> = {
  pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', csv: 'text/csv',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', txt: 'text/plain',
};

export interface Extracted { text: string; method: string; reliable: boolean; note?: string }

const ext = (f: File) => (f.name.split('.').pop() ?? '').toLowerCase();

export async function extractText(file: File, onProgress?: (p: number, s: string) => void): Promise<Extracted> {
  if (file.size > ATTACH_MAX) throw new Error('Arquivo maior que 20 MB.');
  const e = ext(file);
  if (e === 'txt') return { text: await file.text(), method: 'texto', reliable: true };
  if (e === 'csv') return { text: await file.text(), method: 'CSV', reliable: true };
  if (e === 'pdf') {
    const pdfjs = await import('pdfjs-dist');
    const worker = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
    pdfjs.GlobalWorkerOptions.workerSrc = worker;
    const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    const pages: string[] = [];
    for (let i = 1; i <= Math.min(doc.numPages, 60); i++) {
      onProgress?.(i / doc.numPages, `Lendo página ${i} de ${doc.numPages}`);
      const c = await (await doc.getPage(i)).getTextContent();
      pages.push(c.items.map((it) => ('str' in it ? it.str + (it.hasEOL ? '\n' : ' ') : '')).join(''));
    }
    const text = pages.join('\n\n').trim();
    if (text.replace(/\s/g, '').length < 20) return { text: '', method: 'PDF', reliable: false, note: 'O PDF parece ser uma imagem escaneada. O arquivo será guardado; digite ou cole o texto para revisão.' };
    return { text, method: 'PDF', reliable: true, note: doc.numPages > 60 ? 'Somente as 60 primeiras páginas foram lidas.' : undefined };
  }
  if (e === 'docx') {
    const mammoth = await import('mammoth');
    const r = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
    return { text: r.value.trim(), method: 'Word', reliable: true };
  }
  if (e === 'doc') return { text: '', method: 'Word antigo', reliable: false, note: 'Arquivos .doc (Word antigo) não são lidos. Salve como .docx ou PDF.' };
  if (e === 'xlsx') {
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await file.arrayBuffer());
    const lines: string[] = [];
    wb.eachSheet((ws) => {
      lines.push(`# ${ws.name}`);
      ws.eachRow((row) => lines.push((row.values as unknown[]).slice(1).map((v) => (v == null ? '' : typeof v === 'object' && 'text' in (v as object) ? String((v as { text: unknown }).text) : v instanceof Date ? v.toLocaleDateString('pt-BR', { timeZone: 'UTC' }) : String(v))).join(' | ')));
    });
    return { text: lines.join('\n'), method: 'Excel', reliable: true };
  }
  if (['png', 'jpg', 'jpeg', 'webp'].includes(e)) {
    const { readImageText } = await import('../../urine-collection/ocr/ocr');
    const text = await readImageText(file, onProgress);
    return { text, method: 'OCR (imagem)', reliable: false, note: 'Texto lido de imagem: confira com atenção antes de confirmar.' };
  }
  throw new Error('Formato não suportado. Use PDF, Word (.docx), Excel (.xlsx), CSV, TXT ou imagem (PNG/JPG/WEBP).');
}
