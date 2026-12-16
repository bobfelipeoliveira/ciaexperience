import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildShareMessage, episodeFromFilename, normalizePhoneBR, storagePathFor, titleFromFilename, waMeLink } from '../src/modules/training/domain/education.ts';

test('telefone brasileiro: aceita com e sem 55, rejeita incompleto', () => {
  assert.equal(normalizePhoneBR('(21) 98888-0000'), '5521988880000');
  assert.equal(normalizePhoneBR('+55 21 3333-4444'), '552133334444');
  assert.equal(normalizePhoneBR('0055 21 98888 0000'), '5521988880000');
  assert.equal(normalizePhoneBR('98888-0000'), null);
  assert.equal(normalizePhoneBR(''), null);
});

test('episódio e título a partir do nome do arquivo', () => {
  assert.equal(episodeFromFilename('080061ee-ep01-desobstrucao-gastrostomia.mp4'), 1);
  assert.equal(episodeFromFilename('Episodio 10 - curativo.mp4'), 10);
  assert.equal(episodeFromFilename('video.mp4'), null);
  assert.equal(titleFromFilename('080061ee-ep01-desobstrucao-gastrostomia.mp4'), 'Desobstrucao gastrostomia');
});

test('mensagem: só primeiro nome, título e link; nada clínico', () => {
  const msg = buildShareMessage({ series: 'Conhecimento que Cuida', episode: 1, title: 'Desobstrução de Gastrostomia (GTT)' },
    'https://exemplo.invalid/v', { recipientName: 'Maria Ficticia da Silva', days: 30 });
  assert.match(msg, /^Olá, Maria!/);
  assert.ok(!msg.includes('Silva'));
  assert.match(msg, /Episódio 01 · Desobstrução de Gastrostomia/);
  assert.match(msg, /30 dias/);
  assert.match(buildShareMessage({ series: 'S', episode: null, title: 'T' }, 'x', { days: 7 }), /^Olá!/);
});

test('link do WhatsApp e caminho do arquivo', () => {
  assert.equal(waMeLink('5521988880000', 'a b&c'), 'https://wa.me/5521988880000?text=a%20b%26c');
  assert.equal(storagePathFor(1, 'abc', 'video/mp4'), 'ep01/abc.mp4');
  assert.equal(storagePathFor(null, 'abc', 'video/webm'), 'avulsos/abc.webm');
});
