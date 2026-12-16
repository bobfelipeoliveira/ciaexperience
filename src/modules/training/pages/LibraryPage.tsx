/** Biblioteca de vídeos da Educação Permanente: assistir, encaminhar e (coordenação) cadastrar. */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertBox, Badge, EmptyState, ErrorBox, Modal, PageHeader, PageLoading, SelectInput, TextArea, TextInput, useToast } from '../../../core/components/ui';
import { Icon } from '../../../core/components/Icon';
import { friendlyError } from '../../../core/lib/errors';
import { fmtDate } from '../../../core/lib/dates';
import { normalize } from '../../../core/lib/text';
import { useAuth } from '../../../core/auth/AuthProvider';
import { AUDIENCE, MAX_VIDEO_BYTES, episodeFromFilename, episodeLabel, fmtDuration, fmtSize, titleFromFilename, type Audience, type Material } from '../domain/education';
import { listMaterials, removeVideoFile, saveMaterial, uploadVideo, videoLink } from '../services/education';
import { ShareModal } from '../components/ShareModal';

export default function LibraryPage() {
  const { hasCap } = useAuth();
  const canManage = hasCap('training', 'edu.manage');
  const canSend = hasCap('training', 'edu.send');
  const [rows, setRows] = useState<Material[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [playing, setPlaying] = useState<Material | null>(null);
  const [sharing, setSharing] = useState<Material | null>(null);
  const [editing, setEditing] = useState<Material | 'new' | null>(null);
  const load = useCallback(() => { listMaterials().then((r) => { setRows(r); setError(null); }).catch((e) => setError(friendlyError(e))); }, []);
  useEffect(load, [load]);

  const list = useMemo(() => (rows ?? []).filter((m) => !q || normalize(`${m.title} ${m.theme ?? ''} ${m.series} ${m.episode ?? ''}`).includes(normalize(q))), [rows, q]);
  if (error && !rows) return <ErrorBox error={error} onRetry={load} />;

  return (
    <div className="stack">
      <PageHeader title="Educação Permanente" subtitle="Vídeos educativos: assista e encaminhe a pacientes, famílias e profissionais."
        actions={canManage && <button className="btn btn-primary" onClick={() => setEditing('new')}><Icon name="plus" /> Novo vídeo</button>} />
      <TextInput label="Buscar" value={q} onChange={setQ} placeholder="título, tema ou número do episódio" />
      {!rows ? <PageLoading /> : list.length === 0 ? (
        <EmptyState icon="book" title="Nenhum vídeo cadastrado">{canManage ? 'Clique em "Novo vídeo" para enviar o primeiro.' : 'A coordenação ainda não cadastrou vídeos.'}</EmptyState>
      ) : (
        <div className="hub-grid">
          {list.map((m) => (
            <article key={m.id} className="hub-card stack-sm" style={{ opacity: m.active ? 1 : 0.6 }}>
              <div className="small muted">{m.series}{m.theme ? ` · ${m.theme}` : ''}</div>
              <strong>{episodeLabel(m)}</strong>
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <Badge tone={m.audience === 'PROFISSIONAL' ? 'b-info' : 'b-ok'}>{AUDIENCE[m.audience]}</Badge>
                <Badge tone="b-neutral" dot={false}>{fmtDuration(m.duration_s)}</Badge>
                {m.validated_by ? <Badge tone="b-ok" title={`Validado em ${fmtDate(m.validated_at)}`}>Validado: {m.validated_by}</Badge> : <Badge tone="b-warn">Validação pendente</Badge>}
                {!m.active && <Badge tone="b-neutral">desativado</Badge>}
              </div>
              {m.description && <p className="small">{m.description}</p>}
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                {m.storage_path && <button className="btn btn-secondary btn-sm" onClick={() => setPlaying(m)}><Icon name="eye" size={14} /> Assistir</button>}
                {canSend && m.active && m.storage_path && <button className="btn btn-primary btn-sm" onClick={() => setSharing(m)}><Icon name="message" size={14} /> Encaminhar</button>}
                {canManage && <button className="btn btn-ghost btn-sm" onClick={() => setEditing(m)}><Icon name="edit" size={14} /> Editar</button>}
              </div>
            </article>
          ))}
        </div>
      )}
      {playing && <PlayerModal material={playing} onClose={() => setPlaying(null)} />}
      {sharing && <ShareModal material={sharing} onClose={() => setSharing(null)} />}
      {editing && <MaterialForm material={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
    </div>
  );
}

function PlayerModal({ material, onClose }: { material: Material; onClose: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (material.storage_path) videoLink(material.storage_path, 3600).then(setUrl).catch((e) => setErr(friendlyError(e))); }, [material]);
  return (
    <Modal wide title={episodeLabel(material)} onClose={onClose} footer={<button className="btn btn-secondary" onClick={onClose}>Fechar</button>}>
      {err ? <ErrorBox error={err} /> : !url ? <PageLoading /> : (
        <video src={url} controls autoPlay playsInline style={{ width: '100%', maxHeight: '70vh', background: '#000', borderRadius: 8 }} />
      )}
    </Modal>
  );
}

function readDuration(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const v = document.createElement('video');
    const url = URL.createObjectURL(file);
    v.preload = 'metadata';
    v.onloadedmetadata = () => { URL.revokeObjectURL(url); resolve(Number.isFinite(v.duration) ? Math.round(v.duration) : null); };
    v.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
    v.src = url;
  });
}

function MaterialForm({ material, onClose, onSaved }: { material: Material | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({
    series: material?.series ?? 'Conhecimento que Cuida', episode: material?.episode ? String(material.episode) : '', title: material?.title ?? '',
    theme: material?.theme ?? '', description: material?.description ?? '', audience: (material?.audience ?? 'PROFISSIONAL') as Audience,
    validated_by: material?.validated_by ?? '', validated_at: material?.validated_at ?? '', active: material?.active ?? true,
  });
  const [file, setFile] = useState<File | null>(null);
  const [duration, setDuration] = useState<number | null>(material?.duration_s ?? null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (v: string | boolean) => setF((x) => ({ ...x, [k]: v }));

  const pick = async (fl: File | null) => {
    if (!fl) return;
    if (!/^video\/(mp4|webm)$/.test(fl.type)) { toast('error', 'Use um vídeo MP4 ou WEBM.'); return; }
    if (fl.size > MAX_VIDEO_BYTES) { toast('error', `Arquivo de ${fmtSize(fl.size)}: o limite é 50 MB. Peça uma versão comprimida.`); return; }
    setFile(fl);
    setDuration(await readDuration(fl));
    const ep = episodeFromFilename(fl.name);
    setF((x) => ({ ...x, episode: x.episode || (ep ? String(ep) : ''), title: x.title || titleFromFilename(fl.name) }));
  };

  const save = async () => {
    if (f.title.trim().length < 3) { toast('error', 'Informe o título.'); return; }
    if (!material && !file) { toast('error', 'Escolha o arquivo do vídeo.'); return; }
    setBusy(true);
    let path: string | null = null;
    try {
      const ep = f.episode ? Number(f.episode) : null;
      if (file) path = await uploadVideo(file, ep);
      await saveMaterial({ id: material?.id, ...f, episode: f.episode, validated_at: f.validated_at || '',
        storage_path: path ?? undefined, mime_type: file?.type, size_bytes: file?.size, duration_s: duration ?? undefined });
      if (path && material?.storage_path) await removeVideoFile(material.storage_path);
      toast('success', 'Vídeo salvo.');
      onSaved();
    } catch (e) {
      if (path) await removeVideoFile(path);
      toast('error', friendlyError(e));
    } finally { setBusy(false); }
  };

  return (
    <Modal wide title={material ? 'Editar vídeo' : 'Novo vídeo'} onClose={onClose}
      footer={<><button className="btn btn-secondary" onClick={onClose} disabled={busy}>Cancelar</button>
        <button className="btn btn-primary" onClick={() => void save()} disabled={busy}>{busy ? 'Enviando… (não feche)' : 'Salvar'}</button></>}>
      <div className="stack">
        <label className="stack-sm">
          <strong>{material ? 'Trocar o arquivo (opcional)' : 'Arquivo do vídeo (MP4, até 50 MB)'}</strong>
          <input type="file" accept="video/mp4,video/webm" onChange={(e) => void pick(e.target.files?.[0] ?? null)} />
          {file && <span className="small muted">{file.name} · {fmtSize(file.size)} · {fmtDuration(duration)}</span>}
        </label>
        <div className="extract-grid">
          <TextInput label="Série" value={f.series} onChange={set('series')} maxLength={80} />
          <TextInput label="Nº do episódio" value={f.episode} onChange={(v) => set('episode')(v.replace(/\D/g, '').slice(0, 3))} inputMode="numeric" />
          <TextInput label="Título" required value={f.title} onChange={set('title')} maxLength={150} />
          <TextInput label="Tema" value={f.theme} onChange={set('theme')} maxLength={80} placeholder="ex.: Dispositivos, Curativos" />
          <SelectInput label="Público" value={f.audience} onChange={(v) => set('audience')(v)}
            options={(Object.keys(AUDIENCE) as Audience[]).map((k) => ({ value: k, label: AUDIENCE[k] }))} />
        </div>
        <TextArea label="Descrição" value={f.description} onChange={set('description')} maxLength={2000} rows={2} />
        <AlertBox kind="info" title="Validação técnica">
          Registre quem validou o conteúdo (profissional habilitado) e a data. Sem isso, o vídeo aparece como "Validação pendente".
        </AlertBox>
        <div className="extract-grid">
          <TextInput label="Validado por" value={f.validated_by} onChange={set('validated_by')} maxLength={150} placeholder="nome e registro profissional" />
          <TextInput label="Data da validação" type="date" value={f.validated_at} onChange={set('validated_at')} />
        </div>
        <label className="row small" style={{ gap: 8 }}>
          <input type="checkbox" checked={f.active} onChange={(e) => set('active')(e.target.checked)} /> Disponível para assistir e encaminhar
        </label>
      </div>
    </Modal>
  );
}
