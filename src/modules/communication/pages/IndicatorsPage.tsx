/**
 * Indicadores do CIA CONNECT. Cada número vem das mesmas linhas mostradas ao clicar nele
 * (detalhamento rastreável). Exporta Excel (exceljs) e PDF (impressão do navegador).
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AlertBox, ChoiceChips, ErrorBox, Modal, PageHeader, PageLoading, StatCard, useToast } from '../../../core/components/ui';
import { ChartCard, HBarChart, VBarChart } from '../../../core/components/Charts';
import { Icon } from '../../../core/components/Icon';
import { friendlyError } from '../../../core/lib/errors';
import { fmtDateTime, monthLabel, todayISO, addDaysISO, WEEKDAYS } from '../../../core/lib/dates';
import { AGE_GROUP, CALL_KIND, CHANNEL, SHIFT, SPECIALTY, STATUS, classificationPath, type TicketStatus } from '../domain/tabulation';
import {
  NO_FILTER, ageLabel, collections, conversationMetrics, filterConversations, filterTickets, fmtMinutes, groupBy, groupByTime,
  heatmap, pct, resolutionMedian, shiftLabel, ticketsPerConversation, type ConversationRow, type Filters, type Group, type TicketRow,
} from '../domain/reports';
import { reportConversations, reportTickets } from '../services/tabulation';

type Drill = { title: string; tickets?: TicketRow[]; convs?: ConversationRow[] };

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = name; a.rel = 'noopener'; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

const TICKET_COLS: [string, (t: TicketRow) => string | number | null][] = [
  ['Ticket', (t) => t.code], ['Atendimento', (t) => t.conversation_code], ['Data/hora', (t) => fmtDateTime(t.created_at)], ['Turno', (t) => shiftLabel(t.shift)],
  ['Canal', (t) => CHANNEL[t.channel] ?? t.channel], ['Profissional', (t) => t.created_by_name], ['Paciente', (t) => t.patient_name],
  ['Faixa etária', (t) => ageLabel(t.age_group)], ['Categoria', (t) => t.category_label], ['Motivo', (t) => t.reason_label],
  ['Subcategoria', (t) => t.subcategory_label], ['Detalhamento', (t) => t.detail_label], ['Desfecho', (t) => t.outcome_label],
  ['Situação', (t) => STATUS[t.status as TicketStatus]?.label ?? t.status], ['Setor', (t) => t.sector_name], ['Prioridade', (t) => t.priority],
  ['Fora da Intercorrência', (t) => (t.out_of_scope ? `Sim${t.out_of_scope_sector ? ` (${t.out_of_scope_sector})` : ''}` : 'Não')],
  ['Item', (t) => t.item], ['Quantidade', (t) => t.quantity], ['Especialidade', (t) => (t.specialty ? SPECIALTY[t.specialty] ?? t.specialty : null)],
  ['Ligação', (t) => (t.call_kind ? CALL_KIND[t.call_kind as keyof typeof CALL_KIND] : null)], ['Retorno (prazo)', (t) => (t.followup_due_at ? fmtDateTime(t.followup_due_at) : null)],
  ['Protocolo Órbita', (t) => t.orbita_protocol], ['Resolvido em', (t) => (t.resolved_at ? fmtDateTime(t.resolved_at) : null)], ['Demonstração', (t) => (t.is_demo ? 'Sim' : '')],
];
const CONV_COLS: [string, (c: ConversationRow) => string | number | null][] = [
  ['Atendimento', (c) => c.code], ['Canal', (c) => CHANNEL[c.channel] ?? c.channel], ['Início', (c) => fmtDateTime(c.opened_at)],
  ['Encerramento', (c) => (c.closed_at ? fmtDateTime(c.closed_at) : 'Em aberto')], ['Encerrado por', (c) => c.closed_by_name], ['Turno', (c) => shiftLabel(c.shift)],
  ['Faixa etária', (c) => ageLabel(c.age_group)], ['Msgs recebidas', (c) => c.msgs_in], ['Msgs enviadas', (c) => c.msgs_out],
  ['1ª resposta', (c) => (c.first_response_at ? fmtDateTime(c.first_response_at) : null)], ['Tickets', (c) => c.tickets], ['Sem ticket (motivo)', (c) => c.no_ticket_reason],
];

export default function IndicatorsPage() {
  const toast = useToast();
  const [from, setFrom] = useState(addDaysISO(todayISO(), -29));
  const [to, setTo] = useState(todayISO());
  const [f, setF] = useState<Filters>(NO_FILTER);
  const [tickets, setTickets] = useState<TicketRow[] | null>(null);
  const [convs, setConvs] = useState<ConversationRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [drill, setDrill] = useState<Drill | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setTickets(null); setConvs(null);
    Promise.all([reportTickets(from, to), reportConversations(from, to)])
      .then(([t, c]) => { setTickets(t); setConvs(c); setError(null); }).catch((e) => setError(friendlyError(e)));
  }, [from, to]);
  useEffect(() => { load(); }, [load]);

  const T = useMemo(() => filterTickets(tickets ?? [], f), [tickets, f]);
  const C = useMemo(() => filterConversations(convs ?? [], f, T), [convs, f, T]);
  const col = useMemo(() => collections(T), [T]);
  const cm = useMemo(() => conversationMetrics(C), [C]);
  if (error) return <ErrorBox error={error} onRetry={load} />;
  if (!tickets || !convs) return <PageLoading />;

  const opts = (vals: (string | null)[]) => [...new Set(vals.filter((v): v is string => !!v))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const professionals = opts([...tickets.map((t) => t.created_by_name), ...convs.map((c) => c.closed_by_name)]);
  const sectors = opts(tickets.map((t) => t.sector_name));
  const categories = opts(tickets.map((t) => t.category_label));
  const demoCount = tickets.filter((t) => t.is_demo).length + convs.filter((c) => c.is_demo).length;

  const openT = (title: string, rows: TicketRow[]) => setDrill({ title, tickets: rows });
  const openC = (title: string, rows: ConversationRow[]) => setDrill({ title, convs: rows });
  const bar = (title: string, groups: Group<TicketRow>[], sub?: ReactNode, max = 12) => (
    <ChartCard title={title} subtitle={sub ?? `${groups.reduce((s, g) => s + g.value, 0)} ticket(s) · clique para ver os registros`} data={groups.map((g) => ({ label: g.label, value: g.value }))}>
      <HBarChart data={groups.map((g) => ({ label: g.label, value: g.value }))} max={max} onSelect={(l) => openT(`${title}: ${l}`, groups.find((g) => g.label === l)?.rows ?? [])} />
    </ChartCard>
  );
  const months = groupByTime(T, (t) => t.created_at, 'month');
  const days = groupByTime(T, (t) => t.created_at, 'day');
  const hm = heatmap(T, (t) => t.created_at);
  const tpc = ticketsPerConversation(C);
  const prod = groupBy([...T.map((t) => t.created_by_name ?? ''), ...cm.encerradas.map((c) => c.closed_by_name ?? '')].map((n) => ({ n })), (x) => x.n)
    .map((g) => g.label).map((name) => ({
      name, tickets: T.filter((t) => (t.created_by_name ?? 'Não informado') === name),
      convs: cm.encerradas.filter((c) => (c.closed_by_name ?? 'Não informado') === name),
    }));

  const exportXlsx = async () => {
    setBusy(true);
    try {
      const ExcelJS = (await import('exceljs')).default;
      const wb = new ExcelJS.Workbook(); wb.creator = 'CIA EXPERIENCE';
      const resumo = wb.addWorksheet('Resumo');
      resumo.addRows([
        ['Central de Atendimento — Indicadores de atendimento'], [`Período: ${from} a ${to}`],
        [`Filtros: faixa ${f.age}${f.shift ? ` · turno ${f.shift}` : ''}${f.professional ? ` · ${f.professional}` : ''}${f.sector ? ` · setor ${f.sector}` : ''}${f.category ? ` · ${f.category}` : ''}${f.includeDemo ? ' · INCLUI DADOS DE DEMONSTRAÇÃO' : ''}`],
        [], ['Indicador', 'Valor'],
        ['Atendimentos', cm.total], ['Mensagens recebidas', cm.msgsIn], ['Mensagens enviadas', cm.msgsOut], ['Tickets', T.length],
        ['Média de tickets por atendimento encerrado', tpc === null ? '—' : Number(tpc.toFixed(2))], ['Encerrados sem ticket', cm.semTicket.length],
        ['Demandas em aberto', col.abertas.length], ['Registrados no Órbita', col.noOrbita.length], ['SLA vencido', col.slaVencido.length],
        ['Tempo mediano de 1ª resposta', fmtMinutes(cm.firstResponseMedian)], ['Tempo mediano de atendimento', fmtMinutes(cm.handlingMedian)],
        ['Tempo mediano de resolução', fmtMinutes(resolutionMedian(T))],
      ]);
      resumo.getColumn(1).width = 46; resumo.getColumn(2).width = 18; resumo.getRow(1).font = { bold: true, size: 14 };
      const ws = wb.addWorksheet('Tickets');
      ws.addRow(TICKET_COLS.map((c) => c[0])).font = { bold: true };
      T.forEach((t) => ws.addRow(TICKET_COLS.map((c) => c[1](t))));
      ws.columns.forEach((c) => { c.width = 18; });
      const wc = wb.addWorksheet('Atendimentos');
      wc.addRow(CONV_COLS.map((c) => c[0])).font = { bold: true };
      C.forEach((c) => wc.addRow(CONV_COLS.map((k) => k[1](c))));
      wc.columns.forEach((c) => { c.width = 18; });
      const wcat = wb.addWorksheet('Por classificação');
      wcat.addRow(['Categoria', 'Motivo', 'Detalhamento', 'Tickets']).font = { bold: true };
      groupBy(T, (t) => classificationPath([t.category_label, t.reason_label, t.detail_label])).forEach((g) => {
        const [a, b, c] = g.label.split(' › '); wcat.addRow([a, b ?? '', c ?? '', g.value]);
      });
      wcat.columns.forEach((c) => { c.width = 28; });
      const buf = await wb.xlsx.writeBuffer();
      download(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `central-atendimento-indicadores_${from}_${to}.xlsx`);
    } catch (e) { toast('error', friendlyError(e)); } finally { setBusy(false); }
  };

  return (
    <div className="stack cx-report">
      <PageHeader title="Indicadores de atendimento" subtitle="Central de Atendimento · tickets e atendimentos. Clique em qualquer número ou barra para ver os registros."
        actions={<div className="row no-print">
          <button className="btn btn-secondary" onClick={() => window.print()}><Icon name="download" size={16} /> PDF</button>
          <button className="btn btn-primary" disabled={busy} onClick={() => void exportXlsx()}><Icon name="download" size={16} /> {busy ? 'Gerando…' : 'Excel (.xlsx)'}</button>
        </div>} />

      <section className="card stack-sm no-print">
        <div className="row wrap">
          <label className="field"><span className="field-label">De</span><input className="input" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label>
          <label className="field"><span className="field-label">Até</span><input className="input" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></label>
          <label className="field"><span className="field-label">Turno</span><select className="select" value={f.shift} onChange={(e) => setF({ ...f, shift: e.target.value })}>
            <option value="">Todos</option>{Object.entries(SHIFT).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          <label className="field"><span className="field-label">Profissional</span><select className="select" value={f.professional} onChange={(e) => setF({ ...f, professional: e.target.value })}>
            <option value="">Todos</option>{professionals.map((p) => <option key={p}>{p}</option>)}</select></label>
          <label className="field"><span className="field-label">Setor</span><select className="select" value={f.sector} onChange={(e) => setF({ ...f, sector: e.target.value })}>
            <option value="">Todos</option>{sectors.map((p) => <option key={p}>{p}</option>)}</select></label>
          <label className="field"><span className="field-label">Categoria</span><select className="select" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>
            <option value="">Todas</option>{categories.map((p) => <option key={p}>{p}</option>)}</select></label>
        </div>
        <ChoiceChips label="Faixa etária" value={f.age} allowClear={false} onChange={(v) => setF({ ...f, age: v ?? 'TODOS' })}
          options={[{ value: 'TODOS', label: 'Todos' }, { value: 'PEDIATRIA', label: 'Pediatria' }, { value: 'ADULTOS', label: 'Adultos' }, { value: 'IDOSOS', label: 'Idosos' }]}
          hint="Calculada pela data de nascimento do cadastro. Limites das faixas configuráveis (a validar pela coordenação)." />
        {demoCount > 0 && <label className="row small"><input type="checkbox" checked={f.includeDemo} onChange={(e) => setF({ ...f, includeDemo: e.target.checked })} />
          Incluir dados de DEMONSTRAÇÃO ({demoCount}) — ficam separados dos dados reais por padrão</label>}
      </section>
      <p className="print-only small">Período {from} a {to} · faixa {f.age}{f.includeDemo ? ' · inclui demonstração' : ''} · gerado em {fmtDateTime(new Date().toISOString())}</p>
      {f.includeDemo && <AlertBox kind="warning">Os números abaixo incluem registros FICTÍCIOS de demonstração.</AlertBox>}

      <div className="grid-stats">
        <StatCard label="Atendimentos" value={cm.total} foot={`${cm.abertas.length} em aberto`} onClick={() => openC('Atendimentos', C)} />
        <StatCard label="Mensagens" value={cm.msgsIn + cm.msgsOut} foot={`${cm.msgsIn} recebidas · ${cm.msgsOut} enviadas`} onClick={() => openC('Atendimentos (mensagens)', C)} />
        <StatCard label="Tickets" value={T.length} foot={`${col.duranteAtendimento.length} durante o atendimento`} onClick={() => openT('Tickets', T)} />
        <StatCard label="Tickets por atendimento" value={tpc === null ? '—' : tpc.toFixed(2)} foot={`${cm.semTicket.length} encerrado(s) sem ticket`} onClick={() => openC('Atendimentos encerrados sem ticket', cm.semTicket)} />
        <StatCard label="1ª resposta (mediana)" value={fmtMinutes(cm.firstResponseMedian)} onClick={() => openC('Atendimentos com 1ª resposta', C.filter((c) => c.first_response_at))} />
        <StatCard label="Tempo de atendimento" value={fmtMinutes(cm.handlingMedian)} foot="mediana · início ao encerramento" onClick={() => openC('Atendimentos encerrados', cm.encerradas)} />
        <StatCard label="Tempo de resolução" value={fmtMinutes(resolutionMedian(T))} foot="mediana · ticket até resolvido" onClick={() => openT('Tickets resolvidos', col.resolvidas)} />
        <StatCard label="Pendências" value={col.abertas.length} accent={col.abertas.length ? 'var(--warn-700)' : undefined} onClick={() => openT('Demandas em aberto', col.abertas)} />
        <StatCard label="Protocolo do Órbita" value={pct(col.noOrbita.length, T.length)} foot={`${col.noOrbita.length} registrados · ${col.semOrbita.length} sem protocolo`} onClick={() => openT('Tickets sem protocolo do Órbita', col.semOrbita)} />
        <StatCard label="SLA cumprido" value={col.comSla.length ? pct(col.comSla.length - col.slaVencido.length, col.comSla.length) : '—'} foot={`${col.slaVencido.length} vencido(s) · ${col.comSla.length} com SLA`} onClick={() => openT('SLA vencido', col.slaVencido)} />
        <StatCard label="Retornos vencidos" value={col.retornosVencidos.length} onClick={() => openT('Retornos vencidos', col.retornosVencidos)} />
        <StatCard label="Atendimentos indevidos" value={col.indevidos.length} foot={`${col.foraDaResponsabilidade.length} fora da responsabilidade`} onClick={() => openT('Atendimentos indevidos / fora da responsabilidade', col.indevidos)} />
      </div>

      <div className="grid-2">
        {bar('Categorias', groupBy(T, (t) => t.category_label))}
        {bar('Motivos', groupBy(T, (t) => `${t.category_label} › ${t.reason_label}`))}
        {bar('Subcategorias', groupBy(T.filter((t) => t.subcategory_label), (t) => `${t.reason_label} › ${t.subcategory_label}`))}
        {bar('Detalhamentos', groupBy(T.filter((t) => t.detail_label), (t) => `${t.category_label} › ${t.detail_label}`))}
        {bar('Equipamentos mais solicitados', groupBy(col.equipamentos, (t) => t.detail_label))}
        {bar('Motivos clínicos mais recorrentes', groupBy(col.clinicos, (t) => classificationPath([t.reason_label, t.subcategory_label, t.detail_label])))}
        {bar('Materiais e medicamentos faltantes', groupBy(col.materiaisFaltantes, (t) => t.item || t.detail_label), `${col.materiaisFaltantes.length} ticket(s) de não entrega, entrega parcial, atraso ou divergência`)}
        {bar('Pacientes sem técnica', groupBy(col.semTecnica, (t) => t.patient_name))}
        {bar('Transferências sem sucesso', groupBy(col.transferenciasSemSucesso, (t) => t.category_label))}
        {bar('Demandas eletivas e de outros setores', groupBy([...col.eletivas, ...col.outrosSetores.filter((t) => !col.eletivas.includes(t))], (t) => (col.eletivas.includes(t) ? 'Eletiva' : `Outro setor: ${t.out_of_scope_sector ?? t.sector_name ?? 'não informado'}`)))}
        {bar('Telefonia', groupBy(T.filter((t) => t.category_code === 'TELEFONIA' || t.call_kind), (t) => (t.call_kind ? CALL_KIND[t.call_kind as keyof typeof CALL_KIND] : t.reason_label)),
          `${col.contatosAtivos.length} ativo(s) · ${col.contatosReceptivos.length} receptivo(s) · ${col.tentativas.length} tentativa(s) · ${col.ligacoesRealizadas.length} realizada(s) x ${col.ligacoesPlanejadas.length} planejada(s)`)}
        {bar('Remoções e desfechos', groupBy(col.remocoes, (t) => `${t.reason_label}${t.outcome_label ? ` → ${t.outcome_label}` : ''}`))}
        {bar('Reclamações e elogios', groupBy([...col.reclamacoes, ...col.elogios], (t) => `${t.reason_label} (${t.category_label})`),
          'Manifestações ligadas a outra demanda não são contadas de novo como demanda nova.')}
        {bar('Reincidências', groupBy(col.reincidencias, (t) => `${t.category_label}${t.patient_name ? ` · ${t.patient_name}` : ''}`))}
        {bar('Desfechos', groupBy(T, (t) => t.outcome_label))}
        {bar('Situação das demandas', groupBy(T, (t) => STATUS[t.status as TicketStatus]?.label ?? t.status))}
        {bar('Por setor', groupBy(T, (t) => t.sector_name))}
        {bar('Por paciente (top)', groupBy(T.filter((t) => t.patient_name), (t) => t.patient_name), undefined, 10)}
        {bar('Por faixa etária', groupBy(T, (t) => AGE_GROUP[t.age_group] ?? t.age_group))}
        {bar('Por turno', groupBy(T, (t) => shiftLabel(t.shift)))}
      </div>

      <ChartCard title="Evolução diária de tickets" subtitle="Clique na tabela para conferir os números" data={days.map((d) => ({ label: d.label.slice(5).split('-').reverse().join('/'), value: d.value }))}>
        <VBarChart data={days.map((d) => ({ label: d.label.slice(5).split('-').reverse().join('/'), value: d.value }))} />
      </ChartCard>
      <ChartCard title="Comparativo mensal" subtitle="Tickets por mês no período selecionado" data={months.map((m) => ({ label: monthLabel(`${m.label}-01`), value: m.value }))}>
        <HBarChart data={months.map((m) => ({ label: monthLabel(`${m.label}-01`), value: m.value }))} onSelect={(l) => openT(`Tickets de ${l}`, months.find((m) => monthLabel(`${m.label}-01`) === l)?.rows ?? [])} />
      </ChartCard>

      <section className="card">
        <div className="card-head"><div><h3>Mapa de calor · dia da semana × horário</h3><p>Tickets por hora (horário de Brasília). Clique em uma célula.</p></div></div>
        <div className="cx-heat" role="group" aria-label="Mapa de calor de tickets">
          <div className="cx-heat-row"><span />{Array.from({ length: 24 }, (_, h) => <span key={h} className="cx-heat-h">{h}</span>)}</div>
          {hm.cells.map((row, wd) => (
            <div className="cx-heat-row" key={wd}>
              <span className="cx-heat-d">{WEEKDAYS[wd]}</span>
              {row.map((cell, h) => (
                <button key={h} type="button" className="cx-heat-c" title={`${WEEKDAYS[wd]} ${h}h: ${cell.length}`} aria-label={`${WEEKDAYS[wd]} às ${h} horas: ${cell.length} tickets`} disabled={!cell.length}
                  style={{ opacity: cell.length ? 0.15 + 0.85 * (cell.length / hm.max) : 1 }} data-empty={!cell.length}
                  onClick={() => openT(`Tickets ${WEEKDAYS[wd]} ${h}h`, cell)}>{cell.length || ''}</button>
              ))}
            </div>
          ))}
        </div>
      </section>

      <section className="card">
        <div className="card-head"><div><h3>Produtividade individual</h3><p>Tickets registrados e atendimentos encerrados por profissional. Ranking por tickets.</p></div></div>
        <div className="table-wrap"><table className="table">
          <thead><tr><th>#</th><th>Profissional</th><th className="num">Tickets</th><th className="num">Atendimentos encerrados</th><th className="num">Encerrados sem ticket</th><th className="num">Resolvidos</th></tr></thead>
          <tbody>{prod.sort((a, b) => b.tickets.length - a.tickets.length).map((p, i) => (
            <tr key={p.name}><td>{i + 1}</td><td>{p.name}</td>
              <td className="num"><button className="link-btn" onClick={() => openT(`Tickets de ${p.name}`, p.tickets)}>{p.tickets.length}</button></td>
              <td className="num"><button className="link-btn" onClick={() => openC(`Atendimentos encerrados por ${p.name}`, p.convs)}>{p.convs.length}</button></td>
              <td className="num">{p.convs.filter((c) => c.tickets === 0).length}</td>
              <td className="num">{p.tickets.filter((t) => t.status === 'RESOLVIDO').length}</td></tr>
          ))}</tbody>
        </table></div>
      </section>

      <section className="card">
        <div className="card-head"><div><h3>Atendimentos encerrados sem ticket</h3><p>Motivos registrados (mensagem duplicada, agradecimento, contato equivocado…)</p></div></div>
        <HBarChart data={groupBy(cm.semTicket, (c) => c.no_ticket_reason).map((g) => ({ label: g.label, value: g.value }))}
          onSelect={(l) => openC(`Sem ticket: ${l}`, cm.semTicket.filter((c) => (c.no_ticket_reason ?? 'Não informado') === l))} />
      </section>

      {drill && (
        <Modal wide title={`${drill.title} (${drill.tickets?.length ?? drill.convs?.length ?? 0})`} onClose={() => setDrill(null)}>
          <div className="table-wrap cx-drill"><table className="table">
            {drill.tickets ? <>
              <thead><tr>{TICKET_COLS.slice(0, 14).map((c) => <th key={c[0]}>{c[0]}</th>)}</tr></thead>
              <tbody>{drill.tickets.map((t) => <tr key={t.id}>{TICKET_COLS.slice(0, 14).map((c) => <td key={c[0]}>{c[1](t) ?? '—'}</td>)}</tr>)}</tbody>
            </> : <>
              <thead><tr>{CONV_COLS.map((c) => <th key={c[0]}>{c[0]}</th>)}</tr></thead>
              <tbody>{drill.convs!.map((r) => <tr key={r.id}>{CONV_COLS.map((c) => <td key={c[0]}>{c[1](r) ?? '—'}</td>)}</tr>)}</tbody>
            </>}
          </table></div>
        </Modal>
      )}
    </div>
  );
}
