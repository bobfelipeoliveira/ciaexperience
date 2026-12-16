/** Encaminhamentos de vídeos: histórico (cada pessoa vê os seus; a coordenação vê todos) e indicadores. */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Badge, EmptyState, ErrorBox, PageHeader, PageLoading, StatCard, TextInput } from '../../../core/components/ui';
import { friendlyError } from '../../../core/lib/errors';
import { addDaysISO, fmtDateTime, todayISO } from '../../../core/lib/dates';
import { useAuth } from '../../../core/auth/AuthProvider';
import { CHANNEL, episodeLabel, type Material, type Share } from '../domain/education';
import { eduReport, listMaterials, listShares, type EduReport } from '../services/education';

/** Mostra só o final do telefone (proteção de dados na tela). */
const maskPhone = (d: string | null) => (d ? `(**) *****-${d.slice(-4)}` : '—');

export default function SharesPage() {
  const { hasCap } = useAuth();
  const canReport = hasCap('training', 'edu.reports');
  const [from, setFrom] = useState(addDaysISO(todayISO(), -30));
  const [to, setTo] = useState(todayISO());
  const [rows, setRows] = useState<Share[] | null>(null);
  const [mats, setMats] = useState<Record<string, Material>>({});
  const [rep, setRep] = useState<EduReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    Promise.all([listShares(90), listMaterials(), canReport ? eduReport(from, to) : Promise.resolve(null)])
      .then(([s, m, r]) => { setRows(s); setMats(Object.fromEntries(m.map((x) => [x.id, x]))); setRep(r); setError(null); })
      .catch((e) => setError(friendlyError(e)));
  }, [canReport, from, to]);
  useEffect(load, [load]);
  const list = useMemo(() => (rows ?? []).filter((s) => s.created_at.slice(0, 10) >= from && s.created_at.slice(0, 10) <= to), [rows, from, to]);

  if (error && !rows) return <ErrorBox error={error} onRetry={load} />;
  return (
    <div className="stack">
      <PageHeader title="Encaminhamentos de vídeos" subtitle={canReport ? 'Todos os encaminhamentos do período.' : 'Os encaminhamentos feitos por você.'} />
      <div className="extract-grid">
        <TextInput label="De" type="date" value={from} onChange={setFrom} />
        <TextInput label="Até" type="date" value={to} onChange={setTo} />
      </div>
      {rep && (
        <>
          <div className="grid-stats">
            <StatCard label="Encaminhamentos" value={rep.total} />
            <StatCard label="Enviados / abertos" value={rep.enviados} />
            <StatCard label="Falhas" value={rep.falhas} accent={rep.falhas ? 'var(--crit-700)' : undefined} />
            <StatCard label="Pacientes alcançados" value={rep.pacientes} />
          </div>
          <div className="extract-grid">
            <div className="table-wrap"><table className="table"><thead><tr><th>Vídeo</th><th>Envios</th></tr></thead>
              <tbody>{rep.por_video.map((v) => <tr key={`${v.episode}-${v.title}`}><td>{episodeLabel(v)}</td><td>{v.n}</td></tr>)}</tbody></table></div>
            <div className="table-wrap"><table className="table"><thead><tr><th>Quem encaminhou</th><th>Envios</th></tr></thead>
              <tbody>{rep.por_pessoa.map((v) => <tr key={v.name}><td>{v.name}</td><td>{v.n}</td></tr>)}</tbody></table></div>
            <div className="table-wrap"><table className="table"><thead><tr><th>Canal</th><th>Envios</th></tr></thead>
              <tbody>{Object.entries(rep.por_canal).map(([k, n]) => <tr key={k}><td>{CHANNEL[k as keyof typeof CHANNEL] ?? k}</td><td>{n}</td></tr>)}</tbody></table></div>
          </div>
        </>
      )}
      {!rows ? <PageLoading /> : list.length === 0 ? <EmptyState icon="message" title="Nenhum encaminhamento no período" /> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Quando</th><th>Vídeo</th><th>Destino</th><th>Canal</th><th>Situação</th><th>Link vale até</th><th>Por</th></tr></thead>
          <tbody>{list.map((s) => (
            <tr key={s.id}>
              <td>{fmtDateTime(s.created_at)}</td>
              <td>{mats[s.material_id] ? episodeLabel(mats[s.material_id]) : '—'}</td>
              <td>{s.recipient_name ?? '—'}<div className="small muted">{maskPhone(s.phone_digits)}{s.patient_id ? ' · paciente vinculado' : ''}</div></td>
              <td>{CHANNEL[s.channel]}</td>
              <td>{s.status === 'FALHOU' ? <Badge tone="b-crit" title={s.error_detail ?? ''}>falhou</Badge>
                : s.status === 'ENVIADO' ? <Badge tone="b-ok">{s.channel === 'WHATSAPP_OFICIAL' ? 'enviado' : 'registrado'}</Badge> : <Badge tone="b-warn">em envio</Badge>}</td>
              <td>{fmtDateTime(s.link_expires_at)}</td>
              <td>{s.created_by_name ?? '—'}</td>
            </tr>))}
          </tbody></table></div>
      )}
    </div>
  );
}
