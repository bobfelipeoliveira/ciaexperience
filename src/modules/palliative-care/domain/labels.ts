/**
 * Rótulos do CIA CARE.
 * NOMENCLATURA INSTITUCIONAL: usar "paciente em cuidados paliativos",
 * "paciente em acompanhamento de cuidados paliativos" ou "Programa de
 * Cuidados Paliativos". A expressão proibida é verificada por teste
 * automatizado (tests/nomenclatura.test.ts).
 */
export const PROGRAM_NAME = 'Programa de Cuidados Paliativos';

export type EpisodeStatus = 'ATIVO' | 'SUSPENSO' | 'ENCERRADO';
export const EPISODE_STATUS: Record<EpisodeStatus, { label: string; tone: string }> = {
  ATIVO: { label: 'Em acompanhamento', tone: 'b-ok' },
  SUSPENSO: { label: 'Acompanhamento suspenso', tone: 'b-warn' },
  ENCERRADO: { label: 'Acompanhamento encerrado', tone: 'b-neutral' },
};

export const CLOSURE_REASONS: Record<string, string> = {
  ALTA_DO_PROGRAMA: 'Alta do Programa', TRANSFERENCIA: 'Transferência', OBITO: 'Óbito', DESISTENCIA: 'Desistência da família/paciente', OUTRO: 'Outro motivo',
};

export type TaskStatus = 'PENDENTE' | 'EM_ANDAMENTO' | 'AGUARDANDO_RETORNO' | 'AGUARDANDO_OPERADORA' | 'AGUARDANDO_AVALIACAO' | 'CONCLUIDA' | 'CANCELADA';
export const TASK_STATUS: Record<TaskStatus, { label: string; tone: string }> = {
  PENDENTE: { label: 'Pendente', tone: 'b-warn' },
  EM_ANDAMENTO: { label: 'Em andamento', tone: 'b-info' },
  AGUARDANDO_RETORNO: { label: 'Aguardando retorno', tone: 'b-neutral' },
  AGUARDANDO_OPERADORA: { label: 'Aguardando operadora', tone: 'b-neutral' },
  AGUARDANDO_AVALIACAO: { label: 'Aguardando avaliação', tone: 'b-neutral' },
  CONCLUIDA: { label: 'Concluída', tone: 'b-ok' },
  CANCELADA: { label: 'Cancelada', tone: 'b-missing' },
};
export const OPEN_TASK: TaskStatus[] = ['PENDENTE', 'EM_ANDAMENTO', 'AGUARDANDO_RETORNO', 'AGUARDANDO_OPERADORA', 'AGUARDANDO_AVALIACAO'];

export const TASK_CATEGORY: Record<string, string> = {
  ASSISTENCIAL: 'Assistencial', ADMINISTRATIVA: 'Administrativa', CONTATO_FAMILIAR: 'Contato com a família', OPERADORA: 'Operadora',
  VISITA: 'Visita', AVALIACAO: 'Avaliação', COMISSAO: 'Comissão', TREINAMENTO: 'Treinamento', OUTRA: 'Outra',
  ACOLHIMENTO: 'Acolhimento (pós-óbito)',
};
export const TASK_PRIORITY: Record<string, string> = { BAIXA: 'Baixa', MEDIA: 'Média', ALTA: 'Alta' };

export const EVENT_CATEGORY: Record<string, string> = {
  INCLUSAO: 'Inclusão no Programa', AVALIACAO: 'Avaliação', VISITA: 'Visita', CONTATO_FAMILIAR: 'Contato com a família',
  INTERCORRENCIA: 'Intercorrência', HOSPITALIZACAO: 'Hospitalização', REMOCAO: 'Remoção', SOLICITACAO: 'Solicitação',
  DOCUMENTO: 'Documento', PLANO_DE_CUIDADO: 'Plano de cuidado', DECISAO_COMISSAO: 'Decisão da comissão', COMUNICACAO: 'Comunicação',
  ENCERRAMENTO: 'Encerramento', ANOTACAO: 'Anotação', CORRECAO: 'Correção de registro',
  EVOLUCAO: 'Evolução', SOLICITACAO_TERAPIA: 'Solicitação de terapia', ORIENTACAO: 'Orientação', ATUALIZACAO_CADASTRAL: 'Atualização cadastral', OUTRO: 'Outro registro',
};
/** Categorias cujo registro é, por padrão, clínico (visível só a quem tem care.view_clinical) */
export const CLINICAL_BY_DEFAULT = new Set(['AVALIACAO', 'INTERCORRENCIA', 'HOSPITALIZACAO', 'PLANO_DE_CUIDADO', 'EVOLUCAO']);

/** Situação operacional do acompanhamento (regras da Comissão, 07/12/2026) */
export const CARE_SITUATION: Record<string, { label: string; tone: string; action?: string }> = {
  EM_ACOMPANHAMENTO: { label: 'Em acompanhamento', tone: 'b-ok' },
  AGUARDANDO_AGENDAMENTO: { label: 'Aguardando agendamento', tone: 'b-warn', action: 'Cria a pendência “Agendar visita”' },
  AGUARDANDO_AVALIACAO_MEDICA: { label: 'Aguardando avaliação médica', tone: 'b-warn', action: 'Cria a pendência “Agendar avaliação médica”' },
  INTERNADO: { label: 'Internado', tone: 'b-crit', action: 'Registra a internação na linha do tempo (sem data presumida)' },
  VERIFICAR_AUSENCIA_VISITA: { label: 'Verificar ausência de visita', tone: 'b-warn', action: 'Cria a pendência “Verificar por que não houve visita”' },
};
export const VISIT_FREQUENCY: Record<string, string> = {
  SEMANAL: 'Semanal', QUINZENAL: 'Quinzenal', MENSAL: 'Mensal', BIMESTRAL: 'Bimestral', TRIMESTRAL: 'Trimestral', SOB_DEMANDA: 'Sob demanda',
};

export const TEAM_ROLES: Record<string, string> = {
  MEDICO: 'Médico(a)', ENFERMEIRO: 'Enfermeiro(a)', TECNICO_ENFERMAGEM: 'Técnico(a) de enfermagem', FISIOTERAPEUTA: 'Fisioterapeuta',
  PSICOLOGO: 'Psicólogo(a)', NUTRICIONISTA: 'Nutricionista', ASSISTENTE_SOCIAL: 'Assistente social', FONOAUDIOLOGO: 'Fonoaudiólogo(a)', OUTRO: 'Outro',
};

export const CONSENT: Record<string, { label: string; tone: string }> = {
  PENDENTE: { label: 'Autorização pendente', tone: 'b-warn' },
  AUTORIZADO: { label: 'Comunicação autorizada', tone: 'b-ok' },
  REVOGADO: { label: 'Autorização revogada', tone: 'b-crit' },
};

export function ageFrom(birth?: string | null): number | null {
  if (!birth) return null;
  const b = new Date(birth + 'T12:00:00');
  const n = new Date();
  let a = n.getFullYear() - b.getFullYear();
  if (n.getMonth() < b.getMonth() || (n.getMonth() === b.getMonth() && n.getDate() < b.getDate())) a--;
  return a >= 0 && a < 130 ? a : null;
}

/** Elegibilidade (decisão da CCP; Elegível/Não elegível só pela coordenação clínica). Vazio = não registrada. */
export const ELIGIBILITY: Record<string, { label: string; tone: string }> = {
  EM_AVALIACAO: { label: 'Em avaliação', tone: 'b-warn' },
  ELEGIVEL: { label: 'Elegível', tone: 'b-ok' },
  NAO_ELEGIVEL: { label: 'Não elegível', tone: 'b-neutral' },
};
/** Situação assistencial (onde/como o paciente está). Vazio = não informada. Óbito só pelo encerramento. */
export const ASSISTANCE_STATUS: Record<string, { label: string; tone: string }> = {
  EM_DOMICILIO: { label: 'Em domicílio', tone: 'b-ok' },
  HOSPITALIZADO: { label: 'Hospitalizado', tone: 'b-crit' },
  OBITO: { label: 'Óbito', tone: 'b-neutral' },
};
export const VISIT_KIND: Record<string, string> = { VISITA: 'Visita médica', AVALIACAO: 'Avaliação médica' };
/** VENCIDA não é gravada: é uma visita PREVISTA com data passada. */
export const VISIT_STATUS: Record<string, { label: string; tone: string }> = {
  PREVISTA: { label: 'Prevista', tone: 'b-info' },
  VENCIDA: { label: 'Vencida (confirmar)', tone: 'b-crit' },
  REALIZADA: { label: 'Realizada', tone: 'b-ok' },
  REAGENDADA: { label: 'Reagendada', tone: 'b-neutral' },
  CANCELADA: { label: 'Cancelada', tone: 'b-missing' },
};
export function visitStatus(status: string, scheduledFor: string, today: string): string {
  return status === 'PREVISTA' && scheduledFor < today ? 'VENCIDA' : status;
}
