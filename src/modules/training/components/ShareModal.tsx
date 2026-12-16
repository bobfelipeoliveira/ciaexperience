/**
 * Encaminhar um vídeo a paciente e/ou número de telefone.
 * - WhatsApp oficial (Central): só se o contato escreveu nas últimas 24 h (sem modelos pagos).
 * - WhatsApp deste computador: abre o WhatsApp com a mensagem pronta (a pessoa confere e envia).
 * - Copiar mensagem.
 * Cada envio fica registrado. A mensagem leva só o primeiro nome, o título e o link (nada clínico).
 */
import { useEffect, useMemo, useState } from 'react';
import { AlertBox, Badge, Modal, TextInput, useToast } from '../../../core/components/ui';
import { Icon } from '../../../core/components/Icon';
import { PatientMatch } from '../../../core/import/SmartImport';
import { friendlyError } from '../../../core/lib/errors';
import { fmtDateTime } from '../../../core/lib/dates';
import { formatPhone } from '../../../core/lib/text';
import { useAuth } from '../../../core/auth/AuthProvider';
import { sendReply } from '../../communication/services/connect';
import { AUDIENCE, buildShareMessage, episodeLabel, normalizePhoneBR, waMeLink, type Material, type PatientContact, type ShareChannel } from '../domain/education';
import { contactByPhone, linkDays, logShare, patientContacts, shareResult, videoLink } from '../services/education';

interface Dest { key: string; name: string; phone: string | null; contact_key: string | null; window_open: boolean; note?: string }

export function ShareModal({ material, onClose }: { material: Material; onClose: () => void }) {
  const toast = useToast();
  const { hasCap } = useAuth();
  const canOfficial = hasCap('communication', 'connect.send');
  const [patientName, setPatientName] = useState('');
  const [patientId, setPatientId] = useState<string | null>(null);
  const [contacts, setContacts] = useState<PatientContact[] | null>(null);
  const [phone, setPhone] = useState('');
  const [phoneName, setPhoneName] = useState('');
  const [phoneContact, setPhoneContact] = useState<{ contact_key: string; window_open: boolean; last_at: string } | null | undefined>(undefined);
  const [ackAudience, setAckAudience] = useState(material.audience !== 'PROFISSIONAL');
  const [days, setDays] = useState(30);
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<Record<string, ShareChannel>>({});

  useEffect(() => { void linkDays().then(setDays); }, []);
  useEffect(() => {
    setContacts(null);
    if (patientId) patientContacts(patientId).then(setContacts).catch((e) => { setContacts([]); toast('error', friendlyError(e)); });
  }, [patientId, toast]);

  const phoneDigits = normalizePhoneBR(phone);
  useEffect(() => {
    setPhoneContact(undefined);
    if (!phoneDigits) return;
    const t = setTimeout(() => { contactByPhone(phoneDigits).then(setPhoneContact).catch(() => setPhoneContact(null)); }, 400);
    return () => clearTimeout(t);
  }, [phoneDigits]);

  const dests: Dest[] = useMemo(() => {
    const out: Dest[] = [];
    for (const c of contacts ?? []) {
      const d = normalizePhoneBR(c.phone_digits);
      if (!d && !c.contact_key) continue;
      out.push({ key: `${c.source}-${c.contact_key ?? d}`, name: c.name, phone: d, contact_key: c.contact_key, window_open: !!c.window_open,
        note: c.source === 'CADASTRO' ? `${c.relationship ?? 'contato'} · consentimento ${c.consent === 'AUTORIZADO' ? 'autorizado' : 'pendente'}`
          : `conversa no WhatsApp oficial${c.last_at ? ` · última mensagem ${fmtDateTime(c.last_at)}` : ''}` });
    }
    if (phoneDigits && !out.some((o) => o.phone === phoneDigits)) {
      out.push({ key: `TEL-${phoneDigits}`, name: phoneName.trim() || 'Número informado', phone: phoneDigits,
        contact_key: phoneContact?.contact_key ?? null, window_open: !!phoneContact?.window_open, note: 'número digitado' });
    }
    return out;
  }, [contacts, phoneDigits, phoneName, phoneContact]);

  const send = async (d: Dest, channel: ShareChannel) => {
    if (!material.storage_path) { toast('error', 'Este vídeo ainda não tem arquivo.'); return; }
    if (!ackAudience) { toast('error', 'Confirme a orientação da equipe antes de encaminhar.'); return; }
    setBusy(d.key + channel);
    try {
      const link = await videoLink(material.storage_path, days * 86400);
      const text = buildShareMessage(material, link, { recipientName: d.name === 'Número informado' ? null : d.name, days });
      const id = await logShare({ material_id: material.id, patient_id: patientId, phone: d.phone, contact_key: channel === 'WHATSAPP_OFICIAL' ? d.contact_key : null,
        recipient_name: d.name, channel });
      if (channel === 'WHATSAPP_OFICIAL' && d.contact_key) {
        try { await sendReply(d.contact_key, text, crypto.randomUUID()); await shareResult(id, true, null); toast('success', 'Vídeo enviado pelo WhatsApp oficial.'); }
        catch (e) { await shareResult(id, false, friendlyError(e)); throw e; }
      } else if (channel === 'WHATSAPP_COMPUTADOR' && d.phone) {
        window.open(waMeLink(d.phone, text), '_blank', 'noopener');
        toast('success', 'WhatsApp aberto com a mensagem pronta. Confira e clique em enviar.');
      } else {
        await navigator.clipboard.writeText(text);
        toast('success', 'Mensagem copiada. Cole no WhatsApp ou no e-mail.');
      }
      setDone((x) => ({ ...x, [d.key]: channel }));
    } catch (e) { toast('error', friendlyError(e)); } finally { setBusy(null); }
  };

  return (
    <Modal wide title={<>Encaminhar vídeo</>} onClose={onClose}
      footer={<button className="btn btn-secondary" onClick={onClose}>Fechar</button>}>
      <div className="stack">
        <div><strong>{material.series} — {episodeLabel(material)}</strong><div className="small muted">Público: {AUDIENCE[material.audience]}</div></div>
        {material.audience === 'PROFISSIONAL' && (
          <AlertBox kind="warning" title="Material destinado à capacitação profissional">
            <label className="row small" style={{ gap: 8 }}>
              <input type="checkbox" checked={ackAudience} onChange={(e) => setAckAudience(e.target.checked)} />
              O envio a paciente/família foi orientado pela equipe assistencial responsável.
            </label>
          </AlertBox>
        )}

        <section className="form-section stack-sm">
          <h3 className="h4">1. Paciente (opcional)</h3>
          <TextInput label="Nome do paciente" value={patientName} onChange={(v) => { setPatientName(v); if (patientId) setPatientId(null); }} placeholder="digite ao menos 3 letras" />
          <PatientMatch name={patientName} patientId={patientId} onChoose={(p) => setPatientId(p?.id ?? null)} />
          {patientId && contacts && contacts.length === 0 && <span className="small muted">Nenhum contato com telefone neste cadastro. Informe o número abaixo.</span>}
        </section>

        <section className="form-section stack-sm">
          <h3 className="h4">2. Número de telefone (opcional)</h3>
          <div className="extract-grid">
            <TextInput label="Telefone com DDD" value={phone} onChange={setPhone} inputMode="tel" placeholder="(21) 99999-9999" error={phone && !phoneDigits ? 'Número incompleto' : undefined} />
            <TextInput label="Nome de quem recebe" value={phoneName} onChange={setPhoneName} placeholder="opcional — usado só no cumprimento" maxLength={150} />
          </div>
        </section>

        <section className="stack-sm">
          <h3 className="h4">3. Enviar</h3>
          {dests.length === 0 ? <span className="muted small">Escolha o paciente e/ou informe um número.</span> : (
            <div className="table-wrap"><table className="table">
              <thead><tr><th>Destino</th><th>Como enviar</th></tr></thead>
              <tbody>{dests.map((d) => (
                <tr key={d.key}>
                  <td><strong>{d.name}</strong>{d.phone && <> · {formatPhone(d.phone.slice(2))}</>}<div className="small muted">{d.note}</div>
                    {done[d.key] && <Badge tone="b-ok">registrado</Badge>}</td>
                  <td><div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                    {canOfficial && d.contact_key && d.window_open && (
                      <button className="btn btn-primary btn-sm" disabled={!!busy} onClick={() => void send(d, 'WHATSAPP_OFICIAL')}>
                        <Icon name="message" size={14} /> WhatsApp oficial</button>)}
                    {d.phone && (
                      <button className="btn btn-secondary btn-sm" disabled={!!busy} onClick={() => void send(d, 'WHATSAPP_COMPUTADOR')}>
                        <Icon name="phone" size={14} /> WhatsApp deste computador</button>)}
                    <button className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => void send(d, 'COPIA')}><Icon name="file" size={14} /> Copiar mensagem</button>
                  </div>
                  {d.contact_key && !d.window_open && <div className="small muted">WhatsApp oficial indisponível: a janela de 24 h está fechada (envio fora dela é pago e não está ativado).</div>}
                  </td>
                </tr>))}
              </tbody></table></div>
          )}
          <span className="small muted">O link do vídeo vale {days} dias. A mensagem leva apenas o primeiro nome, o título do vídeo e o link — nenhum dado clínico. Cada envio fica registrado.</span>
        </section>
      </div>
    </Modal>
  );
}
