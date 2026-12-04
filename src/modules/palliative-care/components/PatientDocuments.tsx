import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertBox, Badge, EmptyState, SelectInput, useToast } from '../../../core/components/ui';
import { friendlyError } from '../../../core/lib/errors';
import { fmtDateTime } from '../../../core/lib/dates';
import { loadDocuments, openDocument, uploadDocument, type CareDocument } from '../services/care';
import { ATTACH_ACCEPT, ATTACH_MAX, STORAGE_MIME, extractText } from '../domain/extractText';

const DOC_CATEGORY: Record<string, string> = {
  AVALIACAO: 'Avaliação', RELATORIO: 'Relatório', ADMINISTRATIVO: 'Administrativo', OPERADORA: 'Operadora', MATERIAL_EDUCATIVO: 'Material educativo', OUTRO: 'Outro',
};
const kb = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`);

/** Documentos do paciente: bucket privado, links temporários (60 s), versões preservadas. */
export default function PatientDocuments({ patientId, canAttach, canClinical }: { patientId: string; canAttach: boolean; canClinical: boolean }) {
  const toast = useToast();
  const [docs, setDocs] = useState<CareDocument[] | null>(null);
  const [category, setCategory] = useState('OUTRO');
  const [clinical, setClinical] = useState(false);
  const [replaces, setReplaces] = useState<CareDocument | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  const reload = useCallback(() => { loadDocuments(patientId).then(setDocs).catch((e) => { toast('error', friendlyError(e)); setDocs([]); }); }, [patientId, toast]);
  useEffect(reload, [reload]);

  async function send(file: File | undefined) {
    if (!file) return;
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    const mime = STORAGE_MIME[ext];
    if (!mime) { toast('error', 'Formato não aceito. Use PDF, Word (.docx), Excel, CSV, texto ou imagem.'); return; }
    if (file.size > ATTACH_MAX) { toast('error', 'Arquivo acima de 20 MB.'); return; }
    setBusy('Lendo o conteúdo do arquivo…');
    try {
      const ex = await extractText(file, (_p, s) => setBusy(s)).catch(() => null);
      setBusy('Enviando…');
      await uploadDocument(patientId, file, mime, {
        category: replaces?.category ?? category, clinical: replaces?.clinical ?? clinical,
        extracted_text: ex?.text?.slice(0, 200000), extraction_method: ex ? ex.method + (ex.reliable ? '' : ' (conferir)') : undefined,
        replaces_id: replaces?.id ?? null, version: replaces ? replaces.version + 1 : 1,
      });
      toast('success', replaces ? 'Nova versão anexada. A anterior foi preservada.' : 'Documento anexado.');
      setReplaces(null); reload();
    } catch (e) { toast('error', friendlyError(e)); } finally { setBusy(null); }
  }

  return (
    <section className="card stack">
      <div className="card-head"><div><h2>Documentos</h2><p>Armazenamento privado. Os links abrem por 60 segundos. Versões anteriores nunca são apagadas.</p></div></div>
      {canAttach && (
        <div className="stack-sm">
          {replaces && <AlertBox kind="info">Enviando nova versão de <b>{replaces.file_name}</b>. <button className="btn btn-ghost btn-sm" onClick={() => setReplaces(null)}>Cancelar</button></AlertBox>}
          <div className="row">
            {!replaces && <SelectInput label="Categoria" value={category} onChange={(v) => setCategory(v || 'OUTRO')} options={Object.entries(DOC_CATEGORY).map(([value, label]) => ({ value, label }))} />}
            {!replaces && canClinical && <label className="row"><input type="checkbox" checked={clinical} onChange={(e) => setClinical(e.target.checked)} /> Documento clínico</label>}
            <input ref={ref} type="file" hidden accept={ATTACH_ACCEPT} onChange={(e) => { void send(e.target.files?.[0]); e.target.value = ''; }} />
            <button className="btn btn-primary" disabled={!!busy} onClick={() => ref.current?.click()}>{busy ?? 'Anexar arquivo'}</button>
          </div>
        </div>
      )}
      {!docs ? <p className="muted">Carregando…</p> : docs.length === 0 ? <EmptyState icon="paperclip" title="Nenhum documento" /> : (
        <div className="table-wrap"><table className="table"><thead><tr><th>Arquivo</th><th>Categoria</th><th>Versão</th><th>Enviado</th><th>Leitura do texto</th><th></th></tr></thead><tbody>
          {docs.map((d) => (
            <tr key={d.id}>
              <td><b>{d.file_name}</b> <span className="muted small">{kb(d.size_bytes)}</span>{d.clinical && <> <Badge tone="b-info" dot={false}>Clínico</Badge></>}</td>
              <td>{DOC_CATEGORY[d.category] ?? d.category}</td>
              <td>v{d.version}{docs.some((x) => x.replaces_id === d.id) && <span className="muted small"> (substituída)</span>}</td>
              <td className="small">{fmtDateTime(d.uploaded_at)}<div className="muted">{d.uploaded_by_name ?? ''}</div></td>
              <td className="small">{d.extraction_method ?? '—'}</td>
              <td className="row">
                <button className="btn btn-ghost btn-sm" onClick={() => void openDocument(d.storage_path).catch((e) => toast('error', friendlyError(e)))}>Abrir</button>
                {canAttach && <button className="btn btn-ghost btn-sm" onClick={() => { setReplaces(d); ref.current?.click(); }}>Nova versão</button>}
              </td>
            </tr>))}
        </tbody></table></div>
      )}
    </section>
  );
}
