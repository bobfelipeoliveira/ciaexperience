import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertBox, Badge, ConfirmDialog, EmptyState, ErrorBox, PageHeader, PageLoading, SelectInput, StatCard, Tabs, TextInput, useToast } from '../../../core/components/ui';
import { friendlyError } from '../../../core/lib/errors';
import { fmtDateTime } from '../../../core/lib/dates';
import { useAuth } from '../../../core/auth/AuthProvider';
import {
  decideChange, ingestRows, loadPatients, loadSyncChanges, loadSyncRuns, loadSyncSources, revertRun, runSheetSync, saveSyncSource, stopSource,
  type PatientRow, type SyncChange, type SyncRun, type SyncSource,
} from '../services/care';
import { readWorkbook, parseDelimited, suggestField, type Table } from '../domain/tableReader';
import { analyzeSheet, SHEET_COLUMNS, type SheetReport } from '../domain/medicalSheet';
import { Icon } from '../../../core/components/Icon';
import { deleteAlias, loadAliases, loadNameVariants, saveAlias, type NameAlias, type NameVariant } from '../services/care';

const CCP_SOURCE = 'Planilha da equipe médica (CCP)';
function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = name; a.rel = 'noopener'; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Modelo VAZIO (sem nenhum dado de paciente) com as colunas esperadas, incluindo ID e Data de nascimento. */
async function downloadTemplate() {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Página1');
  ws.addRow([...SHEET_COLUMNS]);
  ws.getRow(1).font = { bold: true };
  ws.columns.forEach((c) => { c.width = 20; });
  const info = wb.addWorksheet('Como preencher');
  [['ID', 'Nº de atendimento/prontuário do paciente. Quando preenchido, identifica o paciente com segurança (evita confundir homônimos).'],
   ['Data de nascimento', 'dd/mm/aaaa. Ajuda a diferenciar pacientes com o mesmo nome.'],
   ['Frequencia', 'Semanal, Quinzenal, Mensal, Bimestral, Trimestral, Demanda, Avaliar, Stand by, Hospitalizado ou Não teve visita.'],
   ['Agendada', 'Somente data (dd/mm/aaaa). Texto livre não vira data.'],
   ['Região', 'Bairro ou município. Junto com o Nome, identifica o paciente enquanto não houver ID.'],
   ['Importante', 'Não renomeie os títulos das colunas. Não apague linhas de pacientes: use a ficha no sistema para encerrar acompanhamentos.']]
    .forEach((r) => info.addRow(r));
  info.getColumn(1).width = 22; info.getColumn(2).width = 110;
  const buf = await wb.xlsx.writeBuffer();
  downloadBlob(new Blob([buf], { type: XLSX }), 'modelo_planilha_cuidados_paliativos.xlsx');
}

function SheetReportCard({ r, sheet }: { r: SheetReport; sheet: Table }) {
  async function exportReport() {
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    const res = wb.addWorksheet('Resumo');
    [['Arquivo/aba', sheet.sheet], ['Linhas com dados', r.rows], ['Linhas com nome', r.withName], ['Nomes distintos', r.distinctNames],
     ['Nomes repetidos', r.repeatedNames.length], ['Frequência reconhecida', r.frequency.frequencias], ['Situação (Avaliar, Stand by, Hospitalizado…)', r.frequency.situacoes],
     ['Frequência não reconhecida', r.frequency.desconhecidos], ['Frequência vazia', r.frequency.vazios], ['Agendada com data', r.scheduled.datas],
     ['Agendada em texto livre', r.scheduled.textos], ...Object.entries(r.empty).map(([k, v]) => [`Campo vazio: ${k}`, v])].forEach((x) => res.addRow(x));
    res.getColumn(1).width = 45;
    const inc = wb.addWorksheet('Inconsistências');
    inc.addRow(['Linha', 'Paciente', 'Tipo', 'Detalhe']); inc.getRow(1).font = { bold: true };
    r.issues.forEach((i) => inc.addRow([i.row, i.name, i.kind, i.detail]));
    inc.getColumn(2).width = 35; inc.getColumn(3).width = 26; inc.getColumn(4).width = 90;
    const gr = wb.addWorksheet('Grafias diferentes');
    gr.addRow(['Tipo', 'Grafias encontradas (quantidade)']); gr.getRow(1).font = { bold: true };
    r.doctors.forEach((g) => gr.addRow(['Médico', g.spellings.map((x) => `${x.value} (${x.count})`).join(' | ')]));
    r.plans.forEach((g) => gr.addRow(['Operadora', g.spellings.map((x) => `${x.value} (${x.count})`).join(' | ')]));
    gr.getColumn(2).width = 110;
    const buf = await wb.xlsx.writeBuffer();
    downloadBlob(new Blob([buf], { type: XLSX }), `relatorio_inconsistencias_${new Date().toISOString().slice(0, 10)}.xlsx`);
  }
  return (
    <section className="card stack-sm">
      <div className="row-between"><h3 className="section-title">Relatório de inconsistências (antes de importar)</h3>
        <button className="btn btn-secondary btn-sm" onClick={() => void exportReport()}><Icon name="download" size={16} /> Baixar relatório (Excel)</button></div>
      <div className="grid grid-stats">
        <StatCard label="Linhas com nome" value={r.withName} /><StatCard label="Nomes distintos" value={r.distinctNames} />
        <StatCard label="Nomes repetidos" value={r.repeatedNames.length} /><StatCard label="Frequência não reconhecida" value={r.frequency.desconhecidos} />
        <StatCard label="Agendada em texto livre" value={r.scheduled.textos} /><StatCard label="Grafias diferentes (médicos/OPS)" value={r.doctors.length + r.plans.length} />
      </div>
      {r.missingColumns.length > 0 && <AlertBox kind="warning">Colunas não encontradas: {r.missingColumns.join(', ')}.</AlertBox>}
      {r.optionalMissing.length > 0 && <p className="muted small">Ainda sem as colunas {r.optionalMissing.join(' e ')}: o paciente é identificado por <b>Nome + Região</b>. Quando a equipe incluir essas colunas, a identificação fica mais segura.</p>}
      {Object.keys(r.empty).length > 0 && <p className="small">Campos vazios: {Object.entries(r.empty).map(([k, v]) => `${k} ${v}`).join(' · ')}</p>}
      {(r.doctors.length + r.plans.length) > 0 && <p className="small">Grafias diferentes do mesmo nome: padronize na aba <b>Dicionário de nomes</b> (antes ou depois de importar). O texto original continua guardado no histórico da importação.</p>}
      <p className="muted small">Este relatório contém nomes de pacientes: guarde-o apenas em local de acesso restrito. Nenhum paciente é mesclado ou excluído automaticamente; nomes repetidos na mesma região vão para a aba Revisão.</p>
    </section>
  );
}

/** Dicionário: grafias diferentes → nome padrão (médicos e operadoras). Padroniza também os registros já existentes. */
function NamesTab() {
  const { hasCap } = useAuth();
  const toast = useToast();
  const can = hasCap('palliative_care', 'care.import');
  const [kind, setKind] = useState<'MEDICO' | 'OPERADORA'>('MEDICO');
  const [variants, setVariants] = useState<NameVariant[] | null>(null);
  const [aliases, setAliases] = useState<NameAlias[]>([]);
  const [alias, setAlias] = useState(''); const [canon, setCanon] = useState('');
  const reload = useCallback(async () => {
    try { const [v, a] = await Promise.all([loadNameVariants(kind), loadAliases()]); setVariants(v); setAliases(a.filter((x) => x.kind === kind)); }
    catch (e) { toast('error', friendlyError(e)); }
  }, [kind, toast]);
  useEffect(() => { void reload(); }, [reload]);
  async function save(a = alias, c = canon) {
    try { const n = await saveAlias(kind, a, c); toast('success', `Regra salva. ${n} registro(s) padronizado(s).`); setAlias(''); setCanon(''); await reload(); }
    catch (e) { toast('error', friendlyError(e)); }
  }
  return (
    <section className="card stack">
      <div className="chips">
        <button className="chip" aria-pressed={kind === 'MEDICO'} onClick={() => setKind('MEDICO')}>Médicos</button>
        <button className="chip" aria-pressed={kind === 'OPERADORA'} onClick={() => setKind('OPERADORA')}>Operadoras</button>
      </div>
      <p className="small">Escolha uma grafia e informe o <b>nome padrão</b>. A regra vale para as próximas importações e corrige os registros atuais. Nenhum paciente é alterado além desse nome.</p>
      {can && <div className="row">
        <TextInput label="Grafia encontrada" value={alias} onChange={setAlias} maxLength={150} />
        <TextInput label="Nome padrão" value={canon} onChange={setCanon} maxLength={150} />
        <button className="btn btn-primary" disabled={alias.trim().length < 2 || canon.trim().length < 2} onClick={() => void save()}>Salvar regra</button>
      </div>}
      <h3 className="section-title">Grafias em uso no sistema</h3>
      {!variants ? <PageLoading /> : variants.length === 0 ? <p className="muted small">Nenhum nome cadastrado ainda.</p> : (
        <div className="table-wrap"><table className="table"><thead><tr><th>Grafia</th><th>Registros</th><th>Nome padrão</th>{can && <th></th>}</tr></thead><tbody>
          {variants.map((v) => <tr key={v.name_norm}><td>{v.name}</td><td>{v.uses}</td><td>{v.canonical ?? <span className="muted">—</span>}</td>
            {can && <td><button className="btn btn-ghost btn-sm" onClick={() => { setAlias(v.name); setCanon(v.canonical ?? v.name); }}>Usar</button></td>}</tr>)}
        </tbody></table></div>)}
      <h3 className="section-title">Regras salvas</h3>
      {aliases.length === 0 ? <p className="muted small">Nenhuma regra.</p> : (
        <div className="table-wrap"><table className="table"><thead><tr><th>Grafia (normalizada)</th><th>Nome padrão</th><th>Por</th>{can && <th></th>}</tr></thead><tbody>
          {aliases.map((a) => <tr key={a.id}><td>{a.alias_norm}</td><td><b>{a.canonical}</b></td><td className="small">{a.created_by_name ?? '—'} · {fmtDateTime(a.created_at)}</td>
            {can && <td><button className="btn btn-ghost btn-sm" onClick={() => void deleteAlias(a.id).then(reload).catch((e) => toast('error', friendlyError(e)))}>Remover regra</button></td>}</tr>)}
        </tbody></table></div>)}
    </section>
  );
}

type Tab = 'painel' | 'importar' | 'revisao' | 'historico' | 'dicionario' | 'config';
const FIELD_LABEL: Record<string, string> = {
  ignorar: 'Não importar', full_name: 'Nome completo', social_name: 'Nome social', birth_date: 'Data de nascimento', external_id: 'Nº de atendimento / prontuário',
  health_plan: 'Operadora / convênio', care_modality: 'Modalidade assistencial', address_raw: 'Endereço', neighborhood: 'Bairro / região', city: 'Cidade', state: 'UF', cep: 'CEP',
  next_visit_at: 'Próxima visita (agendada)', referral_source: 'Quem indicou',
  frequencia_situacao: 'Frequência / situação (regras da Comissão)',
  diagnostico: 'Diagnóstico → registro clínico a validar', medico_rota: 'Médico de rota → equipe', medico_paliativista: 'Médico paliativista → equipe (referência)',
  visit_frequency: 'Frequência de visitas', care_situation: 'Situação do acompanhamento',
};
const KIND: Record<string, [string, string]> = {
  NOVO: ['Novo cadastro', 'b-ok'], ATUALIZADO: ['Atualização', 'b-info'], IGNORADO: ['Ignorado', 'b-neutral'], DUPLICIDADE: ['Duplicidade', 'b-warn'],
  CONFLITO: ['Conflito', 'b-crit'], ERRO: ['Erro', 'b-crit'], AUSENTE: ['Ausente da planilha', 'b-neutral'],
};
const STATUS: Record<string, string> = { APLICADO: 'Aplicado', PENDENTE_REVISAO: 'Aguardando revisão', APROVADO: 'Aprovado', REJEITADO: 'Rejeitado', REVERTIDO: 'Revertido', INFORMATIVO: 'Informativo' };
const SLOTS = (h: number) => (h === 6 ? '00h, 06h, 12h e 18h' : h === 12 ? '00h e 12h' : '00h');

export default function SyncPage() {
  const { hasCap } = useAuth();
  const toast = useToast();
  const canAdmin = hasCap('palliative_care', 'care.sync');
  const [tab, setTab] = useState<Tab>('painel');
  const [sources, setSources] = useState<SyncSource[] | null>(null);
  const [runs, setRuns] = useState<SyncRun[]>([]);
  const [pending, setPending] = useState<SyncChange[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const reload = useCallback(async () => {
    try {
      const [s, r, p] = await Promise.all([loadSyncSources(), loadSyncRuns(), loadSyncChanges({ pendingOnly: true })]);
      setSources(s); setRuns(r); setPending(p); setError(null);
    } catch (e) { setError(friendlyError(e)); }
  }, []);
  useEffect(() => { void reload(); }, [reload]);

  if (error) return <ErrorBox error={error} onRetry={() => void reload()} />;
  if (!sources) return <PageLoading />;
  const last = runs[0];

  async function manual(s: SyncSource, dry: boolean) {
    setBusy(true);
    try {
      const r = await runSheetSync(s.id, dry);
      const res = r.results?.[0];
      if (r.error || res?.error) toast('error', r.error ?? res?.error ?? 'Falha.');
      else toast('success', dry ? `Prévia: ${JSON.stringify(res?.contagens)}` : 'Sincronização concluída.');
      await reload();
    } catch (e) { toast('error', friendlyError(e) + ' (a função cia-sync está publicada?)'); } finally { setBusy(false); }
  }
  async function toggle(s: SyncSource) {
    try { await saveSyncSource({ id: s.id, active: !s.active }); toast('success', s.active ? 'Sincronização desativada.' : 'Sincronização ativada.'); await reload(); }
    catch (e) { toast('error', friendlyError(e)); }
  }

  return (
    <div className="stack">
      <PageHeader title="Importação da planilha" subtitle="Planilha da equipe médica (Comissão de Cuidados Paliativos) → CIA EXPERIENCE · prévia, relatório de inconsistências e revisão humana. Nada é mesclado ou excluído automaticamente." />
      <Tabs value={tab} onChange={setTab} tabs={[
        { value: 'painel', label: 'Painel' }, { value: 'importar', label: 'Importar arquivo' },
        { value: 'revisao', label: `Revisão${pending.length ? ` (${pending.length})` : ''}` }, { value: 'historico', label: 'Histórico' },
        { value: 'dicionario', label: 'Dicionário de nomes' },
        ...(canAdmin ? [{ value: 'config' as Tab, label: 'Configuração' }] : []),
      ]} />

      {tab === 'painel' && (
        sources.length === 0 ? (
          <EmptyState icon="refresh" title="Nenhuma fonte configurada">{canAdmin ? 'Abra a aba Configuração para cadastrar a planilha e o mapeamento das colunas.' : 'A coordenação ainda não configurou a sincronização.'}</EmptyState>
        ) : (
          <div className="stack">
            {sources.map((s) => (
              <section key={s.id} className="card stack-sm">
                <div className="row-between">
                  <div><h2>{s.name}</h2><span className="muted small">{s.kind === 'GOOGLE_SHEETS' ? `Google Sheets · ${s.sheet_range ?? 'intervalo não definido'}` : 'Importação por arquivo'} · identificador: {s.key_columns.join(' + ') || 'NÃO DEFINIDO'}</span></div>
                  {s.stopped_at ? <Badge tone="b-neutral">Encerrada em {fmtDateTime(s.stopped_at)}</Badge> : s.kind === 'GOOGLE_SHEETS' ? <Badge tone={s.active ? 'b-ok' : 'b-warn'}>{s.active ? 'Automática ativa' : 'Automática desativada'}</Badge> : null}
                </div>
                {s.kind === 'GOOGLE_SHEETS' && !s.stopped_at && <p className="small">Horários (Brasília): {SLOTS(s.frequency_hours)} · Última execução: <b>{s.last_run_at ? fmtDateTime(s.last_run_at) : 'nunca'}</b> · Próxima: <b>{s.active ? (s.next_run_at ? fmtDateTime(s.next_run_at) : 'no próximo horário') : '—'}</b></p>}
                {canAdmin && !s.stopped_at && s.kind === 'GOOGLE_SHEETS' && (
                  <div className="row">
                    <button className="btn btn-secondary" disabled={busy} onClick={() => void manual(s, true)}>Prévia (não grava)</button>
                    <button className="btn btn-primary" disabled={busy} onClick={() => void manual(s, false)}>Sincronizar agora</button>
                    <button className="btn btn-ghost" onClick={() => void toggle(s)}>{s.active ? 'Desativar automática' : 'Ativar automática'}</button>
                  </div>
                )}
              </section>
            ))}
            {last && (
              <section>
                <h2 className="section-title">Última execução · {fmtDateTime(last.started_at)} · {last.status}</h2>
                {last.error_message && <AlertBox kind="critical">{last.error_message}</AlertBox>}
                <RunStats r={last} />
              </section>
            )}
          </div>
        )
      )}
      {tab === 'importar' && <ImportTab sources={sources} onDone={() => { void reload(); setTab('historico'); }} />}
      {tab === 'revisao' && <ReviewTab changes={pending} onChanged={() => void reload()} />}
      {tab === 'historico' && <HistoryTab runs={runs} sources={sources} canAdmin={canAdmin} onChanged={() => void reload()} />}
      {tab === 'dicionario' && <NamesTab />}
      {tab === 'config' && canAdmin && <ConfigPicker sources={sources} onSaved={() => void reload()} />}
    </div>
  );
}

function RunStats({ r }: { r: SyncRun }) {
  const items: [string, number][] = [['Linhas lidas', r.rows_read], ['Identificadas', r.identified], ['Novos cadastros', r.created], ['Atualizados', r.updated],
    ['Sem alteração', r.unchanged], ['Ignorados', r.ignored], ['Duplicidades', r.duplicates], ['Conflitos', r.conflicts], ['Erros', r.errors], ['Ausentes da planilha', r.missing]];
  if (r.legacy_skipped) items.push(['Pacientes atuais sem nº (atualizados no sistema)', r.legacy_skipped]);
  return <div className="grid grid-stats">{items.map(([l, v]) => <StatCard key={l} label={l} value={v} />)}</div>;
}

/* ------------------------------ Importar arquivo ------------------------------ */
function ImportTab({ sources, onDone }: { sources: SyncSource[]; onDone: () => void }) {
  const toast = useToast();
  const { environment } = useAuth();
  const [sourceId, setSourceId] = useState((sources.find((x) => x.name === CCP_SOURCE && !x.stopped_at) ?? sources.find((x) => !x.stopped_at))?.id ?? '');
  const [tables, setTables] = useState<Table[]>([]);
  const [sheet, setSheet] = useState(0);
  const [paste, setPaste] = useState('');
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof ingestRows>> | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const s = sources.find((x) => x.id === sourceId);
  const t = tables[sheet];
  // Bloqueia só se faltar coluna do identificador; colunas do mapeamento ausentes (ex.: ID, Data de nascimento) são avisadas
  const missingHeaders = s && t ? s.key_columns.filter((h) => !t.headers.includes(h)) : [];
  // grafias alternativas do mesmo campo (ex.: "Frequencia"/"Frequência") não contam como ausentes
  const absentMapped = s && t ? Object.keys(s.mapping).filter((h) => !t.headers.includes(h) && s.mapping[h] !== 'ignorar'
    && !t.headers.some((x) => s.mapping[x] === s.mapping[h])) : [];
  const report = useMemo(() => (t && s?.name === CCP_SOURCE ? analyzeSheet(t) : null), [t, s?.name]);

  async function load(f: File | undefined) {
    if (!f) return;
    try { const ts = await readWorkbook(f, s?.header_row ?? 1); setTables(ts); setSheet(0); setPreview(null); } catch (e) { toast('error', friendlyError(e)); }
  }
  async function run(dry: boolean) {
    if (!s || !t) return;
    setBusy(true);
    try {
      const r = await ingestRows(s.id, t.rows, dry);
      setPreview(dry ? r : null);
      if (!dry) { toast('success', `Importação concluída: ${r.contagens.novas} novo(s), ${r.contagens.atualizadas} atualizado(s), ${r.contagens.conflitos} conflito(s).`); onDone(); }
    } catch (e) { toast('error', friendlyError(e)); } finally { setBusy(false); }
  }

  if (sources.length === 0) return <EmptyState icon="upload" title="Configure uma fonte antes">A coordenação define o identificador e o mapeamento das colunas na aba Configuração.</EmptyState>;
  return (
    <section className="card stack">
      {environment === 'DEMONSTRACAO'
        ? <AlertBox kind="warning" title="Ambiente de demonstração">Enquanto o sistema estiver em modo demonstração, use somente uma cópia <b>anonimizada</b> (nomes e documentos fictícios). Dados reais só depois da aprovação institucional e da troca do ambiente para Produção.</AlertBox>
        : <AlertBox kind="info" title="Dados reais">O arquivo é lido somente neste navegador e enviado direto ao banco protegido. Não salve cópias da planilha em pastas compartilhadas.</AlertBox>}
      <div><button className="btn btn-ghost btn-sm" onClick={() => void downloadTemplate()}><Icon name="download" size={16} /> Baixar modelo vazio da planilha (com as colunas ID e Data de nascimento)</button></div>
      <SelectInput label="Fonte / mapeamento" value={sourceId} onChange={setSourceId} options={sources.filter((x) => !x.stopped_at).map((x) => ({ value: x.id, label: x.name }))} />
      <div className="row">
        <input ref={fileRef} type="file" accept=".xlsx,.csv" hidden onChange={(e) => { void load(e.target.files?.[0]); e.target.value = ''; }} />
        <button className="btn btn-secondary" onClick={() => fileRef.current?.click()}>Escolher arquivo Excel ou CSV</button>
        <span className="muted small">ou cole abaixo as linhas copiadas da planilha (com o cabeçalho)</span>
      </div>
      <textarea className="textarea" rows={4} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder="Cole aqui (Ctrl+V) as células copiadas do Google Sheets ou Excel, incluindo a linha de títulos" />
      {paste.trim() && <div><button className="btn btn-secondary btn-sm" onClick={() => { setTables([parseDelimited(paste, 'Texto colado', 1)]); setSheet(0); setPreview(null); }}>Usar texto colado</button></div>}
      {tables.length > 1 && <SelectInput label="Aba" value={String(sheet)} onChange={(v) => { setSheet(Number(v)); setPreview(null); }} options={tables.map((x, i) => ({ value: String(i), label: `${x.sheet} (${x.rows.length} linhas)` }))} />}
      {t && (<>
        <p className="small"><b>{t.rows.length}</b> linha(s) com dados · {t.headers.length} coluna(s).</p>
        {missingHeaders.length > 0 && <AlertBox kind="critical" title="Colunas do identificador não encontradas">{missingHeaders.join(', ')}. Confira a aba e a linha de títulos.</AlertBox>}
        {absentMapped.length > 0 && <p className="muted small">Colunas previstas que não estão neste arquivo (serão ignoradas): {absentMapped.join(', ')}.</p>}
        {report && <SheetReportCard r={report} sheet={t} />}
        <div className="row">
          <button className="btn btn-secondary" disabled={busy || missingHeaders.length > 0} onClick={() => void run(true)}>1. Ver prévia (não grava)</button>
          <button className="btn btn-primary" disabled={busy || !preview || missingHeaders.length > 0} onClick={() => void run(false)}>2. Confirmar importação</button>
        </div>
      </>)}
      {preview && (
        <div className="stack-sm">
          <h3 className="section-title">Prévia</h3>
          <div className="row">{Object.entries(preview.contagens).map(([k, v]) => <Badge key={k} tone="b-neutral" dot={false}>{k.replace('_', ' ')}: {v}</Badge>)}</div>
          <ChangesTable rows={(preview.alteracoes ?? []).map((a, i) => ({ id: String(i), row_number: a.linha, source_key: a.chave, kind: a.tipo, field: a.campo, sheet_value: a.planilha, system_value: a.sistema, message: a.mensagem, status: '' } as unknown as SyncChange))} />
        </div>
      )}
    </section>
  );
}

function ChangesTable({ rows, actions }: { rows: SyncChange[]; actions?: (c: SyncChange) => React.ReactNode }) {
  if (rows.length === 0) return <p className="muted small">Nenhuma alteração.</p>;
  return (
    <div className="table-wrap"><table className="table"><thead><tr><th>Linha</th><th>Identificador</th><th>Tipo</th><th>Campo</th><th>Planilha</th><th>Sistema</th><th>Situação</th>{actions && <th></th>}</tr></thead><tbody>
      {rows.slice(0, 500).map((c) => (
        <tr key={c.id}>
          <td>{c.row_number ?? '—'}</td><td>{c.source_key ?? '—'}</td>
          <td><Badge tone={KIND[c.kind]?.[1] ?? 'b-neutral'}>{KIND[c.kind]?.[0] ?? c.kind}</Badge></td>
          <td>{c.field ? FIELD_LABEL[c.field] ?? c.field : c.row_data?.full_name ?? '—'}</td>
          <td>{c.sheet_value ?? '—'}</td><td>{c.system_value ?? '—'}</td>
          <td className="small">{STATUS[c.status] ?? ''}{c.message && <div className="muted">{c.message}</div>}{c.patient_id && <div><Link to={`/care/pacientes/${c.patient_id}`}>ver paciente</Link></div>}</td>
          {actions && <td>{actions(c)}</td>}
        </tr>))}
    </tbody></table></div>
  );
}

/* ------------------------------ Revisão humana ------------------------------ */
function ReviewTab({ changes, onChanged }: { changes: SyncChange[]; onChanged: () => void }) {
  const toast = useToast();
  const [patients, setPatients] = useState<PatientRow[]>([]);
  useEffect(() => { loadPatients().then(setPatients).catch(() => {}); }, []);
  const act = (c: SyncChange, ok: boolean, link?: string | null) => decideChange(c.id, ok, link).then(() => { toast('success', 'Decisão registrada.'); onChanged(); }).catch((e) => toast('error', friendlyError(e)));
  if (changes.length === 0) return <EmptyState icon="check" title="Nada aguardando revisão" />;
  return (
    <section className="stack">
      <AlertBox kind="info" title="Como decidir">
        <b>Conflito:</b> o valor mudou no sistema e na planilha. “Usar planilha” substitui; “Manter sistema” preserva. <b>Atualização:</b> confirme se a mudança da planilha deve ser aplicada.
        <b> Duplicidade:</b> “É a mesma pessoa” vincula ao cadastro existente (completa só campos vazios); “Cadastrar como novo” cria outro paciente; “Não importar” ignora a linha.
      </AlertBox>
      <ChangesTable rows={changes} actions={(c) => c.kind === 'DUPLICIDADE' ? (
        <div className="stack-sm">
          {c.patient_id && <button className="btn btn-secondary btn-sm" onClick={() => void act(c, true, c.patient_id)}>É a mesma pessoa ({patients.find((p) => p.id === c.patient_id)?.full_name ?? 'cadastro existente'})</button>}
          <button className="btn btn-ghost btn-sm" onClick={() => void act(c, true, null)}>Cadastrar como novo</button>
          <button className="btn btn-ghost btn-sm" onClick={() => void act(c, false)}>Não importar</button>
        </div>
      ) : (
        <div className="stack-sm">
          <button className="btn btn-secondary btn-sm" onClick={() => void act(c, true)}>Usar planilha</button>
          <button className="btn btn-ghost btn-sm" onClick={() => void act(c, false)}>Manter sistema</button>
        </div>
      )} />
    </section>
  );
}

/* ------------------------------ Histórico ------------------------------ */
function HistoryTab({ runs, sources, canAdmin, onChanged }: { runs: SyncRun[]; sources: SyncSource[]; canAdmin: boolean; onChanged: () => void }) {
  const toast = useToast();
  const [open, setOpen] = useState<string | null>(null);
  const [changes, setChanges] = useState<SyncChange[]>([]);
  const [kind, setKind] = useState('');
  const [revert, setRevert] = useState<SyncRun | null>(null);
  useEffect(() => { if (open) void loadSyncChanges({ runId: open, kind: kind || undefined }).then(setChanges).catch(() => setChanges([])); }, [open, kind]);
  if (runs.length === 0) return <EmptyState icon="history" title="Nenhuma sincronização executada" />;
  return (
    <section className="stack">
      <div className="table-wrap"><table className="table"><thead><tr><th>Início</th><th>Fonte</th><th>Origem</th><th>Situação</th><th>Novos</th><th>Atualiz.</th><th>Confl.</th><th>Dupl.</th><th>Erros</th><th></th></tr></thead><tbody>
        {runs.map((r) => (
          <tr key={r.id}>
            <td>{fmtDateTime(r.started_at)}</td><td>{sources.find((s) => s.id === r.source_id)?.name ?? '—'}</td><td>{r.trigger_kind}</td>
            <td><Badge tone={r.status === 'CONCLUIDO' ? 'b-ok' : r.status === 'FALHOU' ? 'b-crit' : 'b-neutral'}>{r.status}</Badge>{r.error_message && <div className="small muted">{r.error_message}</div>}</td>
            <td>{r.created}</td><td>{r.updated}</td><td>{r.conflicts}</td><td>{r.duplicates}</td><td>{r.errors}</td>
            <td className="row"><button className="btn btn-ghost btn-sm" onClick={() => setOpen(open === r.id ? null : r.id)}>{open === r.id ? 'Fechar' : 'Detalhes'}</button>
              {canAdmin && r.status === 'CONCLUIDO' && (r.created + r.updated) > 0 && <button className="btn btn-ghost btn-sm" onClick={() => setRevert(r)}>Reverter</button>}</td>
          </tr>))}
      </tbody></table></div>
      {open && (
        <div className="stack-sm">
          <div className="chips">{['', 'NOVO', 'ATUALIZADO', 'CONFLITO', 'DUPLICIDADE', 'IGNORADO', 'ERRO', 'AUSENTE'].map((k) => <button key={k} className="chip" aria-pressed={kind === k} onClick={() => setKind(k)}>{k ? KIND[k][0] : 'Todos'}</button>)}</div>
          <ChangesTable rows={changes} />
        </div>
      )}
      {revert && (
        <ConfirmDialog danger title="Reverter este lote?" confirmLabel="Reverter" onCancel={() => setRevert(null)}
          message={<>Desfaz os cadastros e atualizações deste lote. Pacientes que já receberam registros, documentos ou pendências, e campos alterados depois, são <b>mantidos</b>.</>}
          onConfirm={() => void revertRun(revert.id).then((r) => { toast('success', `Revertidos: ${r.revertidos}. Mantidos: ${r.mantidos_por_terem_registros_novos}.`); setRevert(null); onChanged(); }).catch((e) => toast('error', friendlyError(e)))} />
      )}
    </section>
  );
}

/* ------------------------------ Configuração ------------------------------ */
/** Duas fontes na transição: importação única dos pacientes atuais + robô dos novos (com Nº Atendimento). */
const PRESETS: Record<string, Partial<SyncSource>> = {
  atuais: { name: 'Pacientes atuais da Comissão (importação única)', kind: 'ARQUIVO', header_row: 1, key_columns: [], mapping: {}, frequency_hours: 24, review_updates: true, active: false, one_shot: true },
  novos: { name: 'Planilha da Comissão (pacientes novos com Nº Atendimento)', kind: 'GOOGLE_SHEETS', header_row: 1, key_columns: [], mapping: {}, frequency_hours: 6, review_updates: true, active: false, one_shot: false },
};
function ConfigPicker({ sources, onSaved }: { sources: SyncSource[]; onSaved: () => void }) {
  const [sel, setSel] = useState<string>(sources[0]?.id ?? 'novo:atuais');
  const source = sources.find((x) => x.id === sel);
  const preset = sel.startsWith('novo:') ? PRESETS[sel.slice(5)] : undefined;
  return (
    <div className="stack">
      <AlertBox kind="info" title="Transição combinada com a coordenação">
        <b>1.</b> Os pacientes <b>atuais</b> (sem Nº Atendimento) entram por uma <b>importação única</b>, com revisão dos nomes repetidos. Depois disso, eles são atualizados <b>no sistema</b>.{' '}
        <b>2.</b> Os pacientes <b>novos</b> entram na planilha com <b>Nº Atendimento</b>, e o robô os sincroniza por esse número.
      </AlertBox>
      <div className="row">
        <SelectInput label="Fonte" value={sel} onChange={(v) => setSel(v || sel)} options={[
          ...sources.map((x) => ({ value: x.id, label: `${x.name}${x.stopped_at ? ' (encerrada)' : ''}` })),
          { value: 'novo:atuais', label: '+ Nova: importação única dos pacientes atuais' },
          { value: 'novo:novos', label: '+ Nova: robô dos pacientes novos (Nº Atendimento)' },
        ]} />
      </div>
      <ConfigTab key={sel} source={source} preset={preset} sources={sources} onSaved={onSaved} />
    </div>
  );
}

function ConfigTab({ source, preset, sources, onSaved }: { source?: SyncSource; preset?: Partial<SyncSource>; sources: SyncSource[]; onSaved: () => void }) {
  const toast = useToast();
  const [s, setS] = useState<Partial<SyncSource>>(source ?? preset ?? PRESETS.novos);
  const [headers, setHeaders] = useState<string[]>(Object.keys(source?.mapping ?? {}));
  const [stop, setStop] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const mapping = s.mapping ?? {};
  const keys = s.key_columns ?? [];
  const nameOnlyKey = keys.length > 0 && keys.every((k) => mapping[k] === 'full_name');
  const blockedKey = nameOnlyKey && !s.one_shot;
  const legacyOptions = sources.filter((x) => x.one_shot && x.id !== s.id);

  async function sample(f: File | undefined) {
    if (!f) return;
    try {
      const [t] = await readWorkbook(f, s.header_row ?? 1);
      setHeaders(t.headers);
      setS((x) => ({ ...x, mapping: Object.fromEntries(t.headers.map((h) => [h, x.mapping?.[h] ?? suggestField(h)])) }));
      toast('info', `${t.headers.length} colunas lidas. Confira o mapeamento sugerido.`);
    } catch (e) { toast('error', friendlyError(e)); }
  }
  async function save() {
    try {
      const sheetId = (s.spreadsheet_id ?? '').match(/\/d\/([A-Za-z0-9_-]{20,})/)?.[1] ?? s.spreadsheet_id ?? null;
      await saveSyncSource({ ...s, spreadsheet_id: s.kind === 'GOOGLE_SHEETS' ? sheetId : null });
      toast('success', 'Configuração salva.'); onSaved();
    } catch (e) { toast('error', friendlyError(e)); }
  }
  return (
    <section className="card stack">
      <div className="grid grid-2">
        <TextInput label="Nome da fonte" required value={s.name} onChange={(v) => setS((x) => ({ ...x, name: v }))} maxLength={120} />
        <SelectInput label="Tipo" value={s.kind} onChange={(v) => setS((x) => ({ ...x, kind: (v || 'GOOGLE_SHEETS') as SyncSource['kind'] }))} options={[{ value: 'GOOGLE_SHEETS', label: 'Google Sheets (robô automático)' }, { value: 'ARQUIVO', label: 'Somente arquivo (Excel/CSV)' }]} />
        {s.kind === 'GOOGLE_SHEETS' && (<>
          <TextInput label="Link ou ID da planilha" value={s.spreadsheet_id} onChange={(v) => setS((x) => ({ ...x, spreadsheet_id: v.trim() }))} hint="Cole o link da planilha. Só o ID é guardado. A planilha continua privada." />
          <TextInput label="Aba e intervalo" value={s.sheet_range} onChange={(v) => setS((x) => ({ ...x, sheet_range: v }))} placeholder="Ex.: Pacientes!A1:AZ" hint="Nome da aba exatamente como aparece embaixo da planilha, seguido de !A1:AZ" />
          <SelectInput label="Frequência" value={String(s.frequency_hours)} onChange={(v) => setS((x) => ({ ...x, frequency_hours: Number(v) || 6 }))} options={[{ value: '6', label: 'A cada 6 horas (00h, 06h, 12h, 18h)' }, { value: '12', label: 'A cada 12 horas (00h, 12h)' }, { value: '24', label: 'Uma vez por dia (00h)' }]} />
        </>)}
        <TextInput label="Linha dos títulos" type="number" value={s.header_row} onChange={(v) => setS((x) => ({ ...x, header_row: Math.min(50, Math.max(1, Number(v) || 1)) }))} />
      </div>
      {s.kind === 'ARQUIVO' && <label className="row"><input type="checkbox" checked={!!s.one_shot} onChange={(e) => setS((x) => ({ ...x, one_shot: e.target.checked }))} /> Importação única dos pacientes atuais (encerra sozinha depois de importar)</label>}
      {!s.one_shot && legacyOptions.length > 0 && <SelectInput label="Pacientes atuais (já importados)" value={s.legacy_source_id ?? ''} onChange={(v) => setS((x) => ({ ...x, legacy_source_id: v || null }))}
        hint="Linhas sem Nº Atendimento desses pacientes são ignoradas em silêncio. Qualquer outra linha sem número aparece na Revisão."
        options={[{ value: '', label: 'Nenhuma' }, ...legacyOptions.map((x) => ({ value: x.id, label: x.name }))]} />}
      <label className="row"><input type="checkbox" checked={!!s.review_updates} onChange={(e) => setS((x) => ({ ...x, review_updates: e.target.checked }))} /> Atualizações de pacientes já cadastrados exigem revisão humana antes de aplicar (recomendado no início)</label>

      <h3 className="section-title">Mapeamento das colunas</h3>
      <div className="row">
        <input ref={fileRef} type="file" accept=".xlsx,.csv" hidden onChange={(e) => { void sample(e.target.files?.[0]); e.target.value = ''; }} />
        <button className="btn btn-secondary" onClick={() => fileRef.current?.click()}>Ler títulos de uma cópia ANONIMIZADA (.xlsx ou .csv)</button>
      </div>
      {headers.length > 0 && (
        <div className="table-wrap"><table className="table"><thead><tr><th>Coluna da planilha</th><th>Campo no sistema</th><th>Faz parte do identificador?</th></tr></thead><tbody>
          {headers.map((h) => (
            <tr key={h}><td><b>{h}</b></td>
              <td><select className="select" value={mapping[h] ?? 'ignorar'} onChange={(e) => setS((x) => ({ ...x, mapping: { ...x.mapping, [h]: e.target.value } }))}>{Object.entries(FIELD_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></td>
              <td><input type="checkbox" checked={keys.includes(h)} onChange={(e) => setS((x) => ({ ...x, key_columns: e.target.checked ? [...(x.key_columns ?? []), h] : (x.key_columns ?? []).filter((k) => k !== h) }))} /></td>
            </tr>))}
        </tbody></table></div>
      )}
      {keys.length === 0 && <AlertBox kind="warning">Marque a(s) coluna(s) do <b>identificador estável</b> (ex.: nº de atendimento ou carteirinha). Sem isso a sincronização não roda.</AlertBox>}
      {nameOnlyKey && s.one_shot && <AlertBox kind="warning" title="Importação única pelo nome">Aceito só nesta importação, porque os pacientes atuais não têm número. Nomes iguais ou parecidos com cadastros existentes vão para a <b>Revisão</b>. Depois da importação, esta fonte se encerra sozinha.</AlertBox>}
      {blockedKey && <AlertBox kind="critical">O identificador não pode ser só o nome: nomes se repetem e mudam. Use um número de atendimento/carteirinha ou combine nome + data de nascimento.</AlertBox>}
      <div className="row">
        <button className="btn btn-primary" disabled={!s.name || blockedKey || (!!s.one_shot && s.kind !== 'ARQUIVO')} onClick={() => void save()}>Salvar configuração</button>
        {source && !source.stopped_at && <button className="btn btn-ghost" onClick={() => setStop(true)}>Encerrar definitivamente</button>}
      </div>
      {stop && source && (
        <ConfirmDialog danger title="Encerrar a sincronização definitivamente?" confirmLabel="Encerrar" onCancel={() => setStop(false)}
          message={<>Use quando o CIA EXPERIENCE substituir a planilha. O robô deixa de ler esta fonte; pacientes e históricos são mantidos. Depois, siga a etapa 18 do manual para remover o agendamento e as credenciais.</>}
          onConfirm={() => void stopSource(source.id).then(() => { toast('success', 'Sincronização encerrada.'); setStop(false); onSaved(); }).catch((e) => toast('error', friendlyError(e)))} />
      )}
    </section>
  );
}
