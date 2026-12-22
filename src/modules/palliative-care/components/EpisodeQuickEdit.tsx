import { useState } from 'react';
import { AlertBox, Modal, SelectInput, TextArea, useToast } from '../../../core/components/ui';
import { friendlyError } from '../../../core/lib/errors';
import { useAuth } from '../../../core/auth/AuthProvider';
import { updateEpisode, type Episode } from '../services/care';
import { ASSISTANCE_STATUS, CARE_SITUATION, ELIGIBILITY, VISIT_FREQUENCY } from '../domain/labels';

/**
 * Edição rápida dos quatro campos separados do acompanhamento:
 * frequência médica · elegibilidade · situação assistencial · situação do acompanhamento.
 * Elegível/Não elegível: só coordenação clínica (o banco também bloqueia). Óbito: só pelo encerramento.
 */
export function EpisodeQuickEdit({ ep, patientName, onClose, onDone }: { ep: Episode; patientName: string; onClose: () => void; onDone: () => void }) {
  const { hasCap } = useAuth();
  const toast = useToast();
  const clinical = hasCap('palliative_care', 'care.validate_clinical');
  const [freq, setFreq] = useState(ep.visit_frequency ?? '');
  const [elig, setElig] = useState(ep.eligibility ?? '');
  const [eligNotes, setEligNotes] = useState(ep.eligibility_notes ?? '');
  const [assist, setAssist] = useState(ep.assistance_status ?? '');
  const [sit, setSit] = useState(ep.care_situation ?? '');
  const [busy, setBusy] = useState(false);
  const eligOpts = Object.entries(ELIGIBILITY).filter(([k]) => clinical || k === 'EM_AVALIACAO' || k === ep.eligibility).map(([value, v]) => ({ value, label: v.label }));
  async function save() {
    const patch: Record<string, unknown> = {};
    if (freq !== (ep.visit_frequency ?? '')) patch.visit_frequency = freq || null;
    if (elig !== (ep.eligibility ?? '')) patch.eligibility = elig || null;
    if (eligNotes !== (ep.eligibility_notes ?? '')) patch.eligibility_notes = eligNotes.trim() || null;
    if (assist !== (ep.assistance_status ?? '')) patch.assistance_status = assist || null;
    if (sit !== (ep.care_situation ?? '')) patch.care_situation = sit || null;
    if (!Object.keys(patch).length) { onClose(); return; }
    setBusy(true);
    try { await updateEpisode(ep.id, patch); toast('success', 'Acompanhamento atualizado.'); onDone(); }
    catch (e) { toast('error', friendlyError(e)); } finally { setBusy(false); }
  }
  return (
    <Modal title={`Situação · ${patientName}`} onClose={onClose}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Voltar</button><button className="btn btn-primary" disabled={busy} onClick={() => void save()}>Salvar</button></>}>
      <div className="stack-sm">
        <SelectInput label="Frequência médica" value={freq} onChange={setFreq} placeholder="Não definida"
          options={Object.entries(VISIT_FREQUENCY).map(([value, label]) => ({ value, label }))} />
        <SelectInput label="Elegibilidade (decisão da Comissão)" value={elig} onChange={setElig} placeholder="Não registrada" options={eligOpts}
          hint={clinical ? undefined : 'Elegível / Não elegível: somente a coordenação médica ou assistencial registra.'} />
        {(elig === 'ELEGIVEL' || elig === 'NAO_ELEGIVEL') && clinical &&
          <TextArea label="Registro da decisão (referência da ata/discussão)" value={eligNotes} onChange={setEligNotes} maxLength={1000} />}
        <SelectInput label="Situação assistencial" value={assist} onChange={setAssist} placeholder="Não informada"
          options={Object.entries(ASSISTANCE_STATUS).filter(([k]) => k !== 'OBITO' || ep.assistance_status === 'OBITO').map(([value, v]) => ({ value, label: v.label }))}
          hint="Óbito é registrado em “Encerrar acompanhamento”, que também cria a pendência de acolhimento à família." />
        <SelectInput label="Situação do acompanhamento" value={sit} onChange={setSit} placeholder="Não informada"
          options={Object.entries(CARE_SITUATION).map(([value, v]) => ({ value, label: v.label }))} />
        {sit && sit !== (ep.care_situation ?? '') && CARE_SITUATION[sit]?.action && <AlertBox kind="info">Ao salvar: {CARE_SITUATION[sit].action}.</AlertBox>}
      </div>
    </Modal>
  );
}
