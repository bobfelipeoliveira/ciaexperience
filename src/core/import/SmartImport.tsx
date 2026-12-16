/**
 * IMPORTAÇÃO INTELIGENTE — componentes reutilizáveis por qualquer serviço.
 *
 * Fluxo: colar texto → extrair (regras locais) → preencher o formulário → destacar o que falta →
 * identificar o paciente (com confirmação em caso de divergência/homônimo) → verificar duplicidade →
 * a pessoa revisa e CONFIRMA. O texto original fica guardado no registro (opção marcada por padrão,
 * pode ser desmarcada por minimização de dados — LGPD).
 * Nenhum texto é enviado a serviços externos.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { supabase } from '../supabase';
import { Badge } from '../components/ui';
import { Icon } from '../components/Icon';
import { friendlyError } from '../lib/errors';
import { normalize } from '../lib/text';
import { countDetected, missingRequired, type Extracted, type ImportParser, type ParseOutcome } from './extract';

export type EntryMode = 'MANUAL' | 'IMPORTACAO';

/** Mede o tempo de preenchimento (do momento em que o formulário abre até a confirmação). */
export function useFillTimer() {
  const start = useRef(Date.now());
  return { restart: () => { start.current = Date.now(); }, seconds: () => Math.min(86400, Math.round((Date.now() - start.current) / 1000)) };
}

/** Registra o indicador de produtividade (manual × importação). Falha silenciosa: nunca impede o registro. */
export async function logEntry(service: string, recordId: string | null, mode: EntryMode, seconds: number, detected?: number, missingCount?: number) {
  try {
    await supabase.rpc('app_log_entry', { p_service: service, p_record: recordId, p_mode: mode, p_seconds: seconds, p_detected: detected ?? null, p_missing: missingCount ?? null });
  } catch { /* indicador opcional */ }
}

export function EntryModeTabs({ mode, onChange }: { mode: EntryMode; onChange: (m: EntryMode) => void }) {
  return (
    <div className="chips" role="radiogroup" aria-label="Forma de preenchimento">
      <button type="button" className="chip" aria-pressed={mode === 'IMPORTACAO'} onClick={() => onChange('IMPORTACAO')}>
        <Icon name="paperclip" size={16} /> Colar texto (preenche sozinho)
      </button>
      <button type="button" className="chip" aria-pressed={mode === 'MANUAL'} onClick={() => onChange('MANUAL')}>
        <Icon name="edit" size={16} /> Preencher manualmente
      </button>
    </div>
  );
}

export function ConfidenceTag({ e }: { e?: Extracted }) {
  if (!e) return null;
  if (e.confidence === 'found') return <Badge tone="b-ok" title={e.evidence ? `Trecho: ${e.evidence}` : undefined}>lido do texto</Badge>;
  if (e.confidence === 'inferred') return <Badge tone="b-warn" title={e.note}>deduzido — confira</Badge>;
  return null;
}

/** Rótulo de campo com a marcação da importação e o destaque de obrigatório não encontrado. */
export function ImportLabel({ text, e, required, filled }: { text: ReactNode; e?: Extracted; required?: boolean; filled?: boolean }) {
  return (
    <span className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
      {text}
      <ConfidenceTag e={e} />
      {required && !filled && e && <Badge tone="b-crit">obrigatório — não veio no texto</Badge>}
    </span>
  );
}

export interface PasteResult { outcome: ParseOutcome; text: string; detected: number; missing: string[] }

export function PastePanel({ parser, onExtract, initialText = '' }: { parser: ImportParser; onExtract: (r: PasteResult) => void; initialText?: string }) {
  const [text, setText] = useState(initialText);
  const [last, setLast] = useState<PasteResult | null>(null);
  const run = () => {
    const outcome = parser.parse(text, new Date());
    const r: PasteResult = { outcome, text, detected: countDetected(outcome.fields), missing: missingRequired(parser.fields, outcome.fields).map((f) => f.label) };
    setLast(r); onExtract(r);
  };
  return (
    <section className="form-section stack-sm">
      <h3><Icon name="paperclip" /> Colar texto — {parser.label}</h3>
      <p className="small muted">Cole o e-mail ou a mensagem inteira. O sistema lê os campos <strong>aqui mesmo, no seu navegador</strong> (nada é enviado para fora),
        preenche o formulário abaixo e destaca o que faltar. Nada é inventado: confira tudo antes de salvar.</p>
      <textarea className="textarea" rows={8} value={text} onChange={(e) => setText(e.target.value)} maxLength={8000}
        aria-label="Texto colado" placeholder={`Exemplo (fictício):\n${parser.example}`} />
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <button type="button" className="btn btn-primary" disabled={text.trim().length < 10} onClick={run}><Icon name="sparkles" /> Ler texto e preencher</button>
        {text && <button type="button" className="btn btn-ghost" onClick={() => { setText(''); setLast(null); }}>Limpar</button>}
      </div>
      {last && (
        <div className="stack-sm" role="status">
          <div className="row small" style={{ gap: 6, flexWrap: 'wrap' }}>
            <Badge tone="b-ok">{last.detected} campo(s) preenchido(s) pelo texto</Badge>
            {last.missing.length > 0
              ? <Badge tone="b-crit">Falta(m): {last.missing.join(', ')}</Badge>
              : <Badge tone="b-ok">todos os obrigatórios encontrados</Badge>}
          </div>
          {last.outcome.warnings.map((w) => <div key={w} className="small" style={{ color: 'var(--warn-700, #8a5a00)' }}>⚠ {w}</div>)}
        </div>
      )}
    </section>
  );
}

export interface PatientCandidate { id: string; full_name: string; external_id: string | null; birth_year: number | null; health_plan: string | null; city: string | null }

/**
 * Identifica o paciente cadastrado a partir do nome lido/digitado.
 * Nunca vincula sozinho: mesmo com 1 resultado, a pessoa confirma. Homônimos → escolher.
 */
export function PatientMatch({ name, patientId, onChoose, disabled }: {
  name: string; patientId: string | null; onChoose: (p: PatientCandidate | null) => void; disabled?: boolean;
}) {
  const [list, setList] = useState<PatientCandidate[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [chosen, setChosen] = useState<PatientCandidate | null>(null);
  useEffect(() => {
    if (patientId || disabled) return;
    const q = name.trim();
    if (q.length < 3) { setList(null); return; }
    const t = setTimeout(() => {
      supabase.rpc('patient_lookup', { p_q: q }).then(({ data, error }) => {
        if (error) { setErr(friendlyError(error)); setList([]); } else { setErr(null); setList((data ?? []) as PatientCandidate[]); }
      });
    }, 350);
    return () => clearTimeout(t);
  }, [name, patientId, disabled]);

  if (patientId) {
    return (
      <div className="cx-patient-chosen row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <Badge tone="b-ok">Paciente cadastrado vinculado</Badge>
        <span>{chosen?.full_name ?? name}</span>
        {!disabled && <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setChosen(null); onChoose(null); }}>Trocar</button>}
      </div>
    );
  }
  if (disabled || !list) return null;
  const exact = list.filter((p) => normalize(p.full_name) === normalize(name));
  return (
    <div className="stack-sm small">
      {err && <span className="muted">{err}</span>}
      {list.length === 0 && !err && <span className="muted">Nenhum paciente cadastrado com esse nome. O registro será salvo com o nome digitado (sem vínculo ao cadastro).</span>}
      {exact.length > 1 && <Badge tone="b-warn">Atenção: {exact.length} pacientes com o mesmo nome (homônimos). Escolha pelo ano de nascimento/operadora.</Badge>}
      {list.length > 0 && exact.length === 0 && <Badge tone="b-warn">Nome não idêntico ao cadastro — confira se é a mesma pessoa.</Badge>}
      {list.length > 0 && (
        <div className="stack-sm" role="list" aria-label="Pacientes encontrados">
          {list.slice(0, 6).map((p) => (
            <div key={p.id} role="listitem" className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <span><strong>{p.full_name}</strong>{p.birth_year ? ` · nasc. ${p.birth_year}` : ''}{p.health_plan ? ` · ${p.health_plan}` : ''}{p.city ? ` · ${p.city}` : ''}</span>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setChosen(p); onChoose(p); }}>É este paciente</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Caixa "guardar o texto original" (padrão: sim, para conferência; pode desmarcar). */
export function KeepOriginal({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="row small" style={{ gap: 8 }}>
      <input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} />
      Guardar o texto original junto do registro (visível só para quem tem acesso ao serviço)
    </label>
  );
}
