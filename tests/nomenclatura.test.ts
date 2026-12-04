/**
 * Regra institucional: a expressão proibida (montada abaixo para não aparecer
 * literalmente neste arquivo) não pode existir em nenhuma parte do sistema
 * visível ao usuário nem na documentação.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const FORBIDDEN = new RegExp(['pacientes?', 'paliativ[oa]s?'].join('\\s+'), 'i');
const ROOTS = ['src', 'docs', 'supabase', 'index.html', 'README.md', 'MANUAL_DE_IMPLANTACAO.md', 'MANUAL_WHATSAPP_CIA_CONNECT.md'];

function walk(p: string, out: string[]) {
  let st; try { st = statSync(p); } catch { return; }
  if (st.isDirectory()) { for (const f of readdirSync(p)) walk(join(p, f), out); return; }
  if (/\.(tsx?|css|html|md|sql|json)$/.test(p)) out.push(p);
}

test('nenhum arquivo usa a expressão proibida', () => {
  const files: string[] = [];
  ROOTS.forEach((r) => walk(r, files));
  const bad = files.filter((f) => FORBIDDEN.test(readFileSync(f, 'utf8').normalize('NFD').replace(/[̀-ͯ]/g, '')));
  assert.deepEqual(bad, []);
});
