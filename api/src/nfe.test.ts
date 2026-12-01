import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { abrirBanco, repositorio } from './db.js';
import { criarApp } from './app.js';
import { monitorCaixa } from './monitor.js';
import { gerarHash } from './senha.js';

let app: ReturnType<typeof criarApp>;
let banco: ReturnType<typeof abrirBanco>;
let pasta = '';
const cookies: Record<string, string> = {};
const como = (quem: string) => (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown) =>
  app.inject({ method, url, payload: payload as object, headers: { cookie: cookies[quem] } });
const b64 = (s: string) => Buffer.from(s).toString('base64');
const PDF = b64('%PDF-1.4\n% danfe de teste\n');
const XML = b64('<?xml version="1.0"?><nfeProc xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe><ide><nNF>4521</nNF></ide></infNFe></NFe></nfeProc>');

beforeEach(async () => {
  pasta = mkdtempSync(join(tmpdir(), 'nfe-'));
  const db = abrirBanco(':memory:');
  banco = db;
  const repo = repositorio(db);
  const h = await gerarHash('senha-teste-1');
  repo.criarUsuario('financeiro@lucminas.com.br', 'Angelise', h, '', 'financeiro');
  repo.criarUsuario('tecnico@lucminas.com.br', 'Fabrício', h, '', 'tecnico');
  repo.criarUsuario('locacao@lucminas.com.br', 'Júnior', h, '', 'operacoes');
  app = criarApp(db, { cookieSeguro: false, pastaDados: pasta });
  for (const [k, e] of [
    ['angelise', 'financeiro@lucminas.com.br'],
    ['tecnico', 'tecnico@lucminas.com.br'],
    ['junior', 'locacao@lucminas.com.br'],
  ]) {
    const r = await app.inject({ method: 'POST', url: '/api/sessao', payload: { email: e, senha: 'senha-teste-1' } });
    cookies[k] = String(r.headers['set-cookie']).split(';')[0];
  }
});
afterEach(() => rmSync(pasta, { recursive: true, force: true }));

describe('NF-e na compra e venda', () => {
  it('anexa PDF, troca por XML, abre e tira; recusa outros tipos e outras movimentações', async () => {
    const a = como('angelise');
    const compra = (await a('POST', '/api/movimentacoes', { tipo: 'compra', frota: '121', data: '2026-11-10', descricao: 'YALE GLP050VX', clienteNome: 'TRADIMAQ' })).json();
    expect((await a('POST', `/api/movimentacoes/${compra.id}/nfe`, { arquivo: b64('olá'), nome: 'x.txt' })).statusCode).toBe(400);

    let r = await a('POST', `/api/movimentacoes/${compra.id}/nfe`, { arquivo: PDF, nome: 'DANFE 4521.pdf' });
    expect(r.statusCode).toBe(200);
    expect(r.json().dados.nfArquivo).toMatchObject({ ext: 'pdf', nome: 'DANFE 4521.pdf', porNome: 'Angelise' });
    r = await a('GET', `/api/movimentacoes/${compra.id}/nfe`);
    expect(r.headers['content-type']).toBe('application/pdf');
    expect(r.body.startsWith('%PDF-')).toBe(true);

    // técnico não vê movimentações
    expect((await como('tecnico')('GET', `/api/movimentacoes/${compra.id}/nfe`)).statusCode).toBe(403);

    // troca pelo XML: o PDF antigo some
    r = await a('POST', `/api/movimentacoes/${compra.id}/nfe`, { arquivo: XML, nome: 'nfe.xml' });
    expect(r.json().dados.nfArquivo.ext).toBe('xml');
    expect(existsSync(join(pasta, 'nfe', `${compra.id}.pdf`))).toBe(false);
    expect(existsSync(join(pasta, 'nfe', `${compra.id}.xml`))).toBe(true);
    // a ficha/compra continua igual
    expect((await a('GET', '/api/movimentacoes')).json()[0].dados.nfArquivo.nome).toBe('nfe.xml');

    r = await a('DELETE', `/api/movimentacoes/${compra.id}/nfe`);
    expect(r.json().dados.nfArquivo).toBeNull();
    expect(existsSync(join(pasta, 'nfe', `${compra.id}.xml`))).toBe(false);
    expect((await a('GET', `/api/movimentacoes/${compra.id}/nfe`)).statusCode).toBe(404);

    // só compra e venda
    const loc = (await a('POST', '/api/movimentacoes', { tipo: 'locacao', frota: '121', data: '2026-11-12', clienteNome: 'TESTE' })).json();
    r = await a('POST', `/api/movimentacoes/${loc.id}/nfe`, { arquivo: PDF, nome: 'a.pdf' });
    expect(r.statusCode).toBe(409);
    expect(existsSync(join(pasta, 'nfe', `${loc.id}.pdf`))).toBe(false);
    expect((await a('POST', '/api/movimentacoes/../../x/nfe', { arquivo: PDF })).statusCode).toBeGreaterThanOrEqual(400);
  });
});

describe('observações depois de lançada', () => {
  it('acrescenta observação (normal ou urgente), guarda quem e quando; técnico não pode', async () => {
    const a = como('angelise');
    const loc = (await a('POST', '/api/movimentacoes', { tipo: 'locacao', frota: '50', data: '2026-11-12', clienteNome: 'TESTE', observacoes: 'original' })).json();
    expect((await a('POST', `/api/movimentacoes/${loc.id}/notas`, { texto: '  ' })).statusCode).toBe(400);
    let r = await a('POST', `/api/movimentacoes/${loc.id}/notas`, { texto: 'cliente pediu nota fiscal separada' });
    r = await a('POST', `/api/movimentacoes/${loc.id}/notas`, { texto: 'faltou o gás', urgente: true });
    expect(r.statusCode).toBe(200);
    expect(r.json().dados.observacoes).toBe('original');
    expect(r.json().dados.notas).toMatchObject([
      { texto: 'cliente pediu nota fiscal separada', urgente: false, porNome: 'Angelise' },
      { texto: 'faltou o gás', urgente: true, porNome: 'Angelise' },
    ]);
    // ok na nota urgente
    const nota = r.json().dados.notas[1];
    expect((await a('POST', '/api/avisos-ok', { chave: `obs:${loc.id}:${nota.id}` })).statusCode).toBeLessThan(300);
    expect((await como('tecnico')('POST', `/api/movimentacoes/${loc.id}/notas`, { texto: 'x' })).statusCode).toBe(403);
    expect((await a('POST', '/api/movimentacoes/nao-existe/notas', { texto: 'x' })).statusCode).toBe(404);
  });
});

describe('fatura lançada manualmente', () => {
  it('a Angelise lança a fatura enviada por fora: vai para o histórico e marca faturado; não repete o número', async () => {
    const a = como('angelise');
    const c = (await a('POST', '/api/clientes', { nome: 'Fenix', para: ['a@fenix.com.br'], cc: [], apelidos: [], cnpj: '', observacoes: '' })).json();
    expect((await a('POST', '/api/envios/manual', { clienteId: c.id, referencia: '2026-11', data: '' })).statusCode).toBe(400);
    const r = await a('POST', '/api/envios/manual', { clienteId: c.id, referencia: '2026-11', data: '2026-11-10', numero: '4510', observacao: 'mandei pelo meu e-mail' });
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ status: 'enviado', numero: '4510', clienteNome: 'FENIX', referencia: '2026-11', observacao: 'mandei pelo meu e-mail' });
    expect((await a('GET', '/api/envios')).json()[0]).toMatchObject({ numero: '4510', detalhe: expect.stringMatching(/manualmente/) });
    expect((await a('GET', '/api/faturamentos?de=2026-11-01&ate=2026-11-30')).json()).toEqual([expect.objectContaining({ clienteId: c.id, data: '2026-11-10', origem: 'manual' })]);
    expect((await a('POST', '/api/envios/manual', { clienteId: c.id, referencia: '2026-11', data: '2026-11-11', numero: '4510' })).statusCode).toBe(409);
    expect((await como('tecnico')('POST', '/api/envios/manual', { clienteId: c.id, referencia: '2026-11', data: '2026-11-11' })).statusCode).toBe(403);
  });
});

describe('contratos', () => {
  it('salva o contrato do cliente em várias máquinas, renova, tira máquina; técnico não pode', async () => {
    const a = como('angelise');
    const c = (await a('POST', '/api/clientes', { nome: 'Metal', para: ['a@m.com.br'], cc: [], apelidos: [], cnpj: '', observacoes: '' })).json();
    for (const f of ['10', '11']) await a('POST', '/api/movimentacoes', { tipo: 'locacao', frota: f, clienteId: c.id, data: '2026-01-10', valor: 300000 });
    expect((await a('POST', '/api/contratos', { clienteId: c.id, frotas: ['10', '99'], vencimento: '2027-01-09' })).statusCode).toBe(400);
    expect((await a('POST', '/api/contratos', { clienteId: c.id, frotas: ['10'], inicio: '2027-02-01', vencimento: '2027-01-09' })).statusCode).toBe(400);
    expect((await a('POST', '/api/contratos', { clienteId: c.id, frotas: ['FT10', '11'], numero: 'C-12', inicio: '2026-01-10', vencimento: '2027-01-09', obs: 'IPCA' })).statusCode).toBe(200);
    const ficha = async (f: string) => (await a('GET', '/api/equipamentos')).json().find((e: { frota: string }) => e.frota === f);
    expect(await ficha('11')).toMatchObject({ contratoNumero: 'C-12', contratoInicio: '2026-01-10', contratoVencimento: '2027-01-09', contratoObs: 'IPCA' });
    // renova só com a 10; a 11 sai do contrato
    await a('POST', '/api/contratos', { clienteId: c.id, frotas: ['10'], tirar: ['11'], numero: 'C-12', inicio: '2026-01-10', vencimento: '2028-01-09', renovacao: true });
    expect((await ficha('10')).contratoVencimento).toBe('2028-01-09');
    expect((await ficha('11')).contratoNumero ?? null).toBeNull();
    const log = (await a('GET', '/api/registro')).json().map((l: { acao: string }) => l.acao);
    expect(log).toContain('renovou o contrato C-12 de METAL até 09/01/2028: FT10 (saíram FT11)');
    expect((await como('tecnico')('POST', '/api/contratos', { clienteId: c.id, frotas: ['10'], vencimento: '2028-01-09' })).statusCode).toBe(403);

    // assinatura: marcar à mão, anexar o assinado (já marca), renovar volta para "falta assinar"
    await a('POST', '/api/contratos', { clienteId: c.id, frotas: ['10'], numero: 'C-12', vencimento: '2028-01-09', assinado: true, assinadoEm: '2026-11-10' });
    expect(await ficha('10')).toMatchObject({ contratoAssinado: 'sim', contratoAssinadoEm: '2026-11-10' });
    expect((await a('POST', '/api/contratos/arquivos', { clienteId: c.id, frotas: ['10'], arquivo: b64('texto'), nome: 'c.txt' })).statusCode).toBe(400);
    const arq = await a('POST', '/api/contratos/arquivos', { clienteId: c.id, frotas: ['10'], arquivo: PDF, nome: 'Contrato C-12 assinado.pdf' });
    expect(arq.statusCode).toBe(201);
    expect(arq.json()).toMatchObject({ numero: 'C-12', vencimento: '2028-01-09', frotas: ['10'], por: 'Angelise' });
    expect((await ficha('10')).contratoArquivo).toBe(arq.json().id);
    const abre = await a('GET', `/api/contratos/arquivos/${arq.json().id}`);
    expect(abre.headers['content-type']).toBe('application/pdf');
    expect((await a('GET', '/api/contratos/arquivos')).json()).toHaveLength(1);
    await a('POST', '/api/contratos', { clienteId: c.id, frotas: ['10'], numero: 'C-12', inicio: '2028-01-09', vencimento: '2029-01-09', renovacao: true });
    const f10 = await ficha('10');
    expect([f10.contratoAssinado ?? null, f10.contratoArquivo ?? null]).toEqual([null, null]);
    // o arquivo antigo continua guardado
    expect((await a('GET', `/api/contratos/arquivos/${arq.json().id}`)).statusCode).toBe(200);
  });
});

describe('fotos da empilhadeira', () => {
  it('põe, lista, abre e tira fotos da ficha; só JPEG', async () => {
    const a = como('angelise');
    const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString('base64');
    expect((await a('POST', '/api/equipamentos/FT40/fotos', { arquivo: PDF })).statusCode).toBe(400);
    const r = await a('POST', '/api/equipamentos/FT40/fotos', { arquivo: JPG, legenda: 'lateral' });
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ frota: '40', legenda: 'lateral', por: 'Angelise' });
    expect((await a('GET', '/api/equipamentos/40/fotos')).json()).toHaveLength(1);
    expect((await a('GET', `/api/equipamentos/fotos/${r.json().id}`)).headers['content-type']).toBe('image/jpeg');
    await a('DELETE', `/api/equipamentos/fotos/${r.json().id}`);
    expect((await a('GET', '/api/equipamentos/40/fotos')).json()).toEqual([]);
    expect(existsSync(join(pasta, 'equipamentos', `${r.json().id}.jpg`))).toBe(false);
  });
});

describe('entrega da máquina', () => {
  it('checklist na saída (atualiza horímetro), vídeo cru com Range; só locação/troca', async () => {
    const a = como('angelise');
    const c = (await a('POST', '/api/clientes', { nome: 'Gama', para: ['a@g.com.br'], cc: [], apelidos: [], cnpj: '', observacoes: '' })).json();
    const loc = (await a('POST', '/api/movimentacoes', { tipo: 'locacao', frota: '20', clienteId: c.id, data: '2026-11-13', valor: 300000 })).json();
    const itens = [
      { item: 'Pneus', estado: 'ok', obs: '' },
      { item: 'Extintor', estado: 'problema', obs: '' },
    ];
    expect((await a('PUT', `/api/entregas/${loc.id}/checklist`, { itens })).statusCode).toBe(400);
    itens[1].obs = 'vencido, trocar';
    const r = await a('PUT', `/api/entregas/${loc.id}/checklist`, { itens, horimetro: 1234.5, observacoes: 'saiu às 8h' });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ frota: '20', checklist: { horimetro: 1234.5, por: 'Angelise', itens: [{ estado: 'ok' }, { estado: 'problema', obs: 'vencido, trocar' }] }, video: null });
    expect((await a('GET', '/api/equipamentos')).json().find((e: { frota: string }) => e.frota === '20').horimetro).toBe(1234.5);

    const video = Buffer.alloc(5000, 7);
    const up = await app.inject({ method: 'POST', url: `/api/entregas/${loc.id}/video`, payload: video, headers: { cookie: cookies.angelise, 'content-type': 'video/mp4', 'x-nome-arquivo': encodeURIComponent('vídeo entrega.mp4') } });
    expect(up.statusCode).toBe(201);
    expect(up.json().video).toMatchObject({ nome: 'vídeo entrega.mp4', ext: 'mp4', tamanho: 5000 });
    const parte = await app.inject({ method: 'GET', url: `/api/entregas/${loc.id}/video`, headers: { cookie: cookies.angelise, range: 'bytes=0-99' } });
    expect(parte.statusCode).toBe(206);
    expect(parte.headers['content-range']).toBe('bytes 0-99/5000');
    expect(parte.rawPayload.length).toBe(100);
    expect((await a('GET', '/api/entregas?frota=FT20')).json()).toHaveLength(1);
    const ruim = await app.inject({ method: 'POST', url: `/api/entregas/${loc.id}/video`, payload: video, headers: { cookie: cookies.angelise, 'content-type': 'application/pdf' } });
    expect(ruim.statusCode).toBeGreaterThanOrEqual(400);

    const dev = (await a('POST', '/api/movimentacoes', { tipo: 'devolucao', frota: '20', data: '2026-11-14' })).json();
    expect((await a('PUT', `/api/entregas/${dev.id}/checklist`, { itens })).statusCode).toBe(400);
  });
});

describe('adicionais da locação', () => {
  it('vão para a ficha na locação, passam para a frota nova na troca e saem na devolução', async () => {
    const a = como('angelise');
    const fichaDe = async (f: string) => (await a('GET', '/api/equipamentos')).json().find((e: { frota: string }) => e.frota === f);
    const c = (await a('POST', '/api/clientes', { nome: 'Gama Adicionais', para: ['a@g.com.br'], cc: [], apelidos: [], cnpj: '', observacoes: '' })).json();
    const loc = (await a('POST', '/api/movimentacoes', { tipo: 'locacao', frota: '41', clienteId: c.id, data: '2026-11-01', valor: 300000, modalidade: 'contrato', adicionais: ' Prolongador de garfo, Carregador ' })).json();
    expect(loc.dados.adicionais).toBe('Prolongador de garfo, Carregador');
    expect((await fichaDe('41')).adicionais).toBe('Prolongador de garfo, Carregador');
    await a('POST', '/api/movimentacoes', { tipo: 'troca', frota: '41', frotaNova: '42', clienteId: c.id, data: '2026-11-05' });
    expect((await fichaDe('42')).adicionais).toBe('Prolongador de garfo, Carregador');
    expect((await fichaDe('41')).adicionais ?? null).toBeNull();
    const dev = (await a('POST', '/api/movimentacoes', { tipo: 'devolucao', frota: '42', data: '2026-11-10', adicionais: 'Prolongador de garfo, Carregador' })).json();
    expect(dev.dados.adicionais).toBe('Prolongador de garfo, Carregador');
    expect((await fichaDe('42')).adicionais ?? null).toBeNull();
  });
});

describe('pasta do cliente', () => {
  it('junta contratos (com tipo), documentos, NF-e e entregas; faturas só para financeiro', async () => {
    const a = como('angelise');
    const c = (await a('POST', '/api/clientes', { nome: 'Delta', para: ['a@d.com.br'], cc: [], apelidos: [], cnpj: '', observacoes: '' })).json();
    const loc = (await a('POST', '/api/movimentacoes', { tipo: 'locacao', frota: '30', clienteId: c.id, data: '2026-01-10', valor: 300000 })).json();
    await a('PUT', `/api/entregas/${loc.id}/checklist`, { itens: [{ item: 'Pneus', estado: 'ok', obs: '' }] });
    await a('POST', '/api/contratos', { clienteId: c.id, frotas: ['30'], numero: 'D-1', vencimento: '2027-01-09' });
    await a('POST', '/api/contratos/arquivos', { clienteId: c.id, frotas: ['30'], arquivo: PDF, nome: 'contrato.pdf', tipo: 'assinado' });
    const adit = await a('POST', '/api/contratos/arquivos', { clienteId: c.id, frotas: ['30'], arquivo: PDF, nome: 'aditivo.pdf', tipo: 'aditivo', descricao: 'Reajuste IPCA', movId: 'x' });
    expect(adit.json()).toMatchObject({ tipo: 'aditivo', descricao: 'Reajuste IPCA' });
    // aditivo não troca o "contrato atual" da máquina
    const f30 = (await a('GET', '/api/equipamentos')).json().find((e: { frota: string }) => e.frota === '30');
    expect(f30.contratoArquivo).not.toBe(adit.json().id);
    expect((await a('POST', `/api/clientes/${c.id}/documentos`, { arquivo: PDF, nome: 'virus.exe' })).statusCode).toBe(400);
    const doc = await a('POST', `/api/clientes/${c.id}/documentos`, { arquivo: PDF, nome: 'Cartão CNPJ.pdf', descricao: 'cartão' });
    expect(doc.statusCode).toBe(201);
    await a('POST', '/api/envios/manual', { clienteId: c.id, referencia: '2026-11', data: '2026-11-10', numero: '77' });
    const pasta = (await a('GET', `/api/clientes/${c.id}/pasta`)).json();
    expect(pasta.contratos.map((x: { tipo: string }) => x.tipo).sort()).toEqual(['aditivo', 'assinado']);
    expect(pasta.documentos).toMatchObject([{ nome: 'Cartão CNPJ.pdf', descricao: 'cartão', por: 'Angelise' }]);
    expect(pasta.entregas).toHaveLength(1);
    expect(pasta.faturas).toMatchObject([{ numero: '77', manual: true, arquivos: [] }]);
    expect((await a('GET', `/api/clientes/documentos/${doc.json().id}`)).headers['content-type']).toBe('application/pdf');
    await a('DELETE', `/api/clientes/documentos/${doc.json().id}`);
    expect((await a('GET', `/api/clientes/${c.id}/pasta`)).json().documentos).toEqual([]);
  });
});

describe('acompanhamento dos contratos', () => {
  it('registra contato com retorno, pendência, resolve, muda etapa (vai para a linha do tempo) e conta alertas', async () => {
    const a = como('angelise');
    const c = (await a('POST', '/api/clientes', { nome: 'Omega', para: ['a@o.com.br'], cc: [], apelidos: [], cnpj: '', observacoes: '' })).json();
    const chave = `${c.id}|n:OM-1`;
    expect((await a('POST', '/api/contratos/registros', { clienteId: c.id, chave, tipo: 'contato', texto: '' })).statusCode).toBe(400);
    await a('POST', '/api/contratos/registros', { clienteId: c.id, chave, assunto: 'reajuste', tipo: 'contato', texto: 'Liguei, pediu proposta por e-mail', canal: 'telefone', contato: 'Carla', proximaData: '2026-01-01' });
    const pend = (await a('POST', '/api/contratos/registros', { clienteId: c.id, chave, tipo: 'pendencia', texto: 'Falta a via assinada do aditivo' })).json();
    expect((await a('GET', '/api/contratos/alertas')).json()).toEqual({ pendencias: 1, retornos: 1 });
    await a('POST', `/api/contratos/registros/${pend.id}/resolver`, { resolucao: 'chegou pelo correio' });
    expect((await a('GET', '/api/contratos/alertas')).json().pendencias).toBe(0);
    expect((await a('PUT', '/api/contratos/status', { clienteId: c.id, chave, reajuste: 'xyz' })).statusCode).toBe(400);
    const st = await a('PUT', '/api/contratos/status', { clienteId: c.id, chave, reajuste: 'proposta_enviada', reajustePercentual: 4.8 });
    expect(st.json()).toMatchObject({ reajuste: 'proposta_enviada', reajustePercentual: 4.8, renovacao: '' });
    const ac = (await a('GET', '/api/contratos/acompanhamento')).json();
    expect(ac.registros.map((r: { tipo: string }) => r.tipo).sort()).toEqual(['contato', 'etapa', 'pendencia']);
    expect(ac.registros.find((r: { tipo: string }) => r.tipo === 'pendencia')).toMatchObject({ resolucao: 'chegou pelo correio', resolvidaPor: 'Angelise' });
    expect(ac.registros.find((r: { tipo: string }) => r.tipo === 'contato')).toMatchObject({ canal: 'telefone', contato: 'Carla', por: 'Angelise', assunto: 'reajuste' });
    expect((await como('tecnico')('POST', '/api/contratos/registros', { clienteId: c.id, chave, texto: 'x' })).statusCode).toBe(403);
  });
});

describe('caixa de entrada das faturas', () => {
  it('guarda e-mails de gente, acha o cliente pelo endereço ou domínio e o financeiro dá ok', async () => {
    const a = como('angelise');
    const c = (await a('POST', '/api/clientes', { nome: 'Essenza', para: ['compras@essenza.com.br'], cc: [], apelidos: [], cnpj: '', observacoes: '' })).json();
    const m = monitorCaixa(banco, repositorio(banco), () => null);
    m.registrarRecebido({ uid: 10, validade: '7', deNome: 'Maria', deEmail: 'maria@essenza.com.br', assunto: 'Re: Fatura 123', quando: '2026-11-13T12:00:00.000Z', anexos: 1 });
    m.registrarRecebido({ uid: 11, validade: '7', deNome: '', deEmail: 'alguem@gmail.com', assunto: 'Orçamento', quando: '2026-11-13T13:00:00.000Z', anexos: 0 });
    m.registrarRecebido({ uid: 11, validade: '7', deNome: '', deEmail: 'alguem@gmail.com', assunto: 'Orçamento', quando: '2026-11-13T13:00:00.000Z', anexos: 0 }); // repetido: ignora
    const l = (await a('GET', '/api/caixa-entrada')).json().emails;
    expect(l).toHaveLength(2);
    expect(l[1]).toMatchObject({ id: '7:10', clienteId: c.id, clienteNome: 'ESSENZA', anexos: 1, vistoEm: null });
    expect(l[0].clienteId).toBeNull();
    expect((await a('POST', '/api/caixa-entrada/ok', { ids: ['7:10'] })).json()).toEqual({ alterados: 1 });
    const depois = (await a('GET', '/api/caixa-entrada')).json().emails.find((e: { id: string }) => e.id === '7:10');
    expect(depois).toMatchObject({ vistoPorNome: 'Angelise' });
    await a('POST', '/api/caixa-entrada/ok', { ids: ['7:10'], desfazer: true });
    expect((await a('GET', '/api/caixa-entrada')).json().emails.find((e: { id: string }) => e.id === '7:10').vistoEm).toBeNull();
    expect((await como('tecnico')('GET', '/api/caixa-entrada')).statusCode).toBe(403);
  });
});

describe('aviso de devolução', () => {
  it('fica na ficha e sai quando a devolução é registrada', async () => {
    const a = como('angelise');
    const c = (await a('POST', '/api/clientes', { nome: 'Fenix', para: ['a@f.com.br'], cc: [], apelidos: [], cnpj: '', observacoes: '' })).json();
    await a('POST', '/api/movimentacoes', { tipo: 'locacao', frota: '61', clienteId: c.id, data: '2026-10-01', valor: 300000, modalidade: 'contrato' });
    const put = await app.inject({ method: 'PUT', url: '/api/equipamentos/61', payload: { dados: { devolucaoAvisada: 'sim', devolucaoAvisadaEm: '2026-11-13', devolucaoPrevista: '2026-11-30', devolucaoObs: 'obra acabou', etiquetas: 'Negociando' } }, headers: { cookie: cookies.angelise } });
    expect(put.json()).toMatchObject({ devolucaoAvisada: 'sim', devolucaoPrevista: '2026-11-30', etiquetas: 'Negociando' });
    await a('POST', '/api/movimentacoes', { tipo: 'devolucao', frota: '61', data: '2026-11-30' });
    const f = (await a('GET', '/api/equipamentos')).json().find((e: { frota: string }) => e.frota === '61');
    expect(f.devolucaoAvisada ?? null).toBeNull();
    expect(f.devolucaoPrevista ?? null).toBeNull();
    expect(f.etiquetas).toBe('Negociando'); // etiqueta é da máquina: fica
  });
});

describe('configurações separadas', () => {
  it('operações muda as regras da operação e o cadastro de clientes, mas não o e-mail', async () => {
    const j = como('junior');
    expect((await j('PUT', '/api/config', { 'entrega.checklist': 'Pneus\nGarfos' })).json()['entrega.checklist']).toBe('Pneus\nGarfos');
    expect((await j('PUT', '/api/config', { 'email.assunto': 'Outro' })).statusCode).toBe(403);
    // mandando tudo junto, o do e-mail é ignorado
    const r = (await j('PUT', '/api/config', { 'email.assunto': 'Outro', 'conferencia.abreDia': '24' })).json();
    expect(r['conferencia.abreDia']).toBe('24');
    expect(r['email.assunto']).not.toBe('Outro');
    expect((await como('angelise')('PUT', '/api/config', { 'email.assunto': 'Fatura {numero}' })).json()['email.assunto']).toBe('Fatura {numero}');
    expect((await j('POST', '/api/clientes', { nome: 'Cliente do Júnior', para: ['x@y.com.br'], cc: [], apelidos: [], cnpj: '', observacoes: '' })).statusCode).toBe(201);
  });
});

describe('completar cadastro (sistema de locação)', () => {
  it('preenche só o que está vazio, aponta CNPJ diferente e nunca mexe nos e-mails', async () => {
    const j = como('junior');
    const a = (await j('POST', '/api/clientes', { nome: 'ORTHOCRIN', para: ['fin@orthocrin.com'], cc: ['cc@orthocrin.com'], cnpj: '' })).json();
    const b = (await j('POST', '/api/clientes', { nome: 'ESQUIPA', para: ['nf@esquipa.com'], cnpj: '11.111.111/0001-11', contato: 'Elvys', telefone: '' })).json();
    const r = await j('POST', '/api/clientes/completar-cadastro', {
      itens: [
        { id: a.id, cnpj: '17.245.986/0001-62', telefone: '31-3333', cadastro: { razaoSocial: 'ORTHOCRIN IND E COM LTDA', cidade: 'SANTA LUZIA', uf: 'MG', codigoLocacao: '03082', para: 'x@x.com' } },
        { id: b.id, cnpj: '47.962.676/0001-20', contato: 'Mylena', telefone: '31-9999', cadastro: { cidade: 'CONTAGEM', conferir: 'confira a filial' } },
      ],
    });
    expect(r.statusCode).toBe(200);
    expect(r.json().atualizados).toBe(2);
    expect(r.json().cnpjDiferente).toEqual([expect.objectContaining({ nome: 'ESQUIPA', atual: '11.111.111/0001-11', planilha: '47.962.676/0001-20' })]);
    const l = (await j('GET', '/api/clientes')).json() as Array<Record<string, any>>;
    const oa = l.find((c) => c.id === a.id)!;
    const ob = l.find((c) => c.id === b.id)!;
    expect(oa).toMatchObject({ cnpj: '17.245.986/0001-62', telefone: '31-3333', para: ['fin@orthocrin.com'], cc: ['cc@orthocrin.com'] });
    expect(oa.cadastro).toEqual({ razaoSocial: 'ORTHOCRIN IND E COM LTDA', cidade: 'SANTA LUZIA', uf: 'MG', codigoLocacao: '03082' });
    expect(ob).toMatchObject({ cnpj: '11.111.111/0001-11', contato: 'Elvys', telefone: '31-9999', para: ['nf@esquipa.com'] });
    expect(ob.cadastro).toEqual({ cidade: 'CONTAGEM', conferir: 'confira a filial' });

    // de novo: nada muda, e não troca o que já foi preenchido
    const r2 = await j('POST', '/api/clientes/completar-cadastro', { itens: [{ id: a.id, cadastro: { cidade: 'BH' } }] });
    expect(r2.json().atualizados).toBe(0);

    // editar o cliente sem mandar cadastro mantém o cadastro
    await app.inject({ method: 'PUT', url: `/api/clientes/${a.id}`, payload: { nome: 'ORTHOCRIN', para: ['fin@orthocrin.com'], cnpj: oa.cnpj }, headers: { cookie: cookies.junior } });
    expect(((await j('GET', '/api/clientes')).json() as Array<Record<string, any>>).find((c) => c.id === a.id)!.cadastro.cidade).toBe('SANTA LUZIA');

    // técnico não pode
    expect((await como('tecnico')('POST', '/api/clientes/completar-cadastro', { itens: [{ id: a.id, cadastro: {} }] })).statusCode).toBe(403);
  });
});

describe('pode faturar', () => {
  it('quem libera fica registrado e a liberação sai quando sai fatura do cliente', async () => {
    const a = como('angelise');
    const j = como('junior');
    const c = (await a('POST', '/api/clientes', { nome: 'ESQUIPA', para: ['a@e.com.br'], cc: [], apelidos: [], cnpj: '', observacoes: '' })).json();
    await a('POST', '/api/movimentacoes', { tipo: 'locacao', frota: '61', clienteId: c.id, data: '2026-10-01', valor: 300000, modalidade: 'contrato' });
    await a('POST', '/api/movimentacoes', { tipo: 'locacao', frota: '62', clienteId: c.id, data: '2026-11-17', valor: 350000, modalidade: 'contrato' });
    const put = (frota: string, dados: object, quem = 'junior') => app.inject({ method: 'PUT', url: `/api/equipamentos/${frota}`, payload: { dados }, headers: { cookie: cookies[quem] } });
    const r = await put('61', { podeFaturar: 'sim', podeFaturarEm: '2026-11-18', podeFaturarObs: 'medição ok', podeFaturarPor: 'outra pessoa' });
    expect(r.json()).toMatchObject({ podeFaturar: 'sim', podeFaturarPor: 'Júnior', podeFaturarObs: 'medição ok' });
    await put('62', { podeFaturar: 'sim', podeFaturarEm: '2026-11-25' }, 'angelise');
    // fatura do dia 20: a liberação do dia 18 foi usada; a do dia 25 continua
    expect((await a('POST', '/api/faturamentos', { clienteId: c.id, data: '2026-11-20' })).statusCode).toBeLessThan(300);
    const fichas = (await a('GET', '/api/equipamentos')).json() as Array<Record<string, unknown>>;
    const f61 = fichas.find((e) => e.frota === '61')!;
    const f62 = fichas.find((e) => e.frota === '62')!;
    expect(f61.podeFaturar ?? null).toBeNull();
    expect(f61.podeFaturarPor ?? null).toBeNull();
    expect(f62).toMatchObject({ podeFaturar: 'sim', podeFaturarPor: 'Angelise' });
    // desmarcar limpa quem liberou
    expect((await put('62', { podeFaturar: null, podeFaturarEm: null, podeFaturarObs: null })).json().podeFaturarPor ?? null).toBeNull();
    // devolução também tira
    await put('61', { podeFaturar: 'sim', podeFaturarEm: '2026-11-21' });
    await a('POST', '/api/movimentacoes', { tipo: 'devolucao', frota: '61', data: '2026-11-22' });
    expect(((await a('GET', '/api/equipamentos')).json() as Array<Record<string, unknown>>).find((e) => e.frota === '61')!.podeFaturar ?? null).toBeNull();
  });
});

describe('relação de faturamento: correções', () => {
  it('salva, devolve com quem corrigiu, apaga ao voltar para a sugestão; operação não corrige', async () => {
    const a = como('angelise');
    const r = await a('PUT', '/api/faturamento-ajustes', { mes: '2026-11', chave: 'c1|30|2026-11-01|devolvida', valor: 125000, obs: 'cobrar até dia 12 combinado' });
    expect(r.statusCode).toBe(200);
    expect(r.json().ajuste).toMatchObject({ valor: 125000, obs: 'cobrar até dia 12 combinado', atualizadoPor: 'Angelise' });
    expect((await a('GET', '/api/faturamento-ajustes?mes=2026-11')).json()).toHaveLength(1);
    expect((await a('GET', '/api/faturamento-ajustes?mes=2026-12')).json()).toHaveLength(0);
    expect((await a('PUT', '/api/faturamento-ajustes', { mes: '2026-11', chave: 'c1|30|2026-11-01|devolvida', valor: null, obs: '' })).json().ajuste).toBeNull();
    expect((await a('GET', '/api/faturamento-ajustes?mes=2026-11')).json()).toHaveLength(0);
    expect((await a('PUT', '/api/faturamento-ajustes', { mes: '2026-13', chave: 'x', valor: 1 })).statusCode).toBe(400);
    // período corrigido (modo faturamento)
    const p = (await a('PUT', '/api/faturamento-ajustes', { mes: '2026-11', chave: 'k2', valor: null, obs: '', de: '2026-11-05', ate: '2026-11-30' })).json().ajuste;
    expect(p).toMatchObject({ de: '2026-11-05', ate: '2026-11-30', valor: null });
    expect((await a('PUT', '/api/faturamento-ajustes', { mes: '2026-11', chave: 'k2', de: '2026-11-20', ate: '2026-11-05' })).statusCode).toBe(400);
    expect((await a('PUT', '/api/faturamento-ajustes', { mes: '2026-11', chave: 'k2', de: '2026-11-20' })).statusCode).toBe(400);
    expect((await a('PUT', '/api/faturamento-ajustes', { mes: '2026-11', chave: 'k2', valor: null, obs: '' })).json().ajuste).toBeNull();
    expect((await como('junior')('PUT', '/api/faturamento-ajustes', { mes: '2026-11', chave: 'x', valor: 1 })).statusCode).toBe(403);
  });
});

describe('editar e excluir movimentação', () => {
  const cli = async (nome: string) => (await como('angelise')('POST', '/api/clientes', { nome, para: [`f@${nome.toLowerCase()}.com`] })).json();
  const clientes = async () => (await como('angelise')('GET', '/api/clientes')).json() as Array<{ id: string; nome: string; frotas: Array<Record<string, unknown>> }>;
  const ficha = async (frota: string) => ((await como('angelise')('GET', '/api/equipamentos')).json() as Array<Record<string, unknown>>).find((e) => e.frota === frota) ?? {};
  const loc = (clienteId: string, frota: string, extra: object = {}) => ({ tipo: 'locacao', frota, clienteId, data: '2026-11-03', valor: 300000, contrato: '12 meses', fim: '2027-11-02', ...extra });

  it('corrigir dados da locação atualiza cliente e ficha; o que mudou depois fica e vira aviso', async () => {
    const a = como('angelise');
    const c = await cli('ACME');
    await a('PUT', '/api/equipamentos/50', { dados: { marca: 'Hyster' } } as never);
    const m = (await a('POST', '/api/movimentacoes', loc(c.id, '50', { adicionais: 'Bateria' }))).json();
    const r = await a('PUT', `/api/movimentacoes/${m.id}`, loc(c.id, '50', { data: '2026-11-05', valor: 320000, fim: '2027-11-04', adicionais: 'Bateria, carregador', frete: 'cliente', freteValor: 40000 }));
    expect(r.statusCode).toBe(200);
    expect(r.json().avisos).toEqual([]);
    const f = (await clientes()).find((x) => x.id === c.id)!.frotas[0];
    expect(f).toMatchObject({ numero: '50', valor: 320000, inicio: '2026-11-05', fim: '2027-11-04', frete: 'cliente', freteValor: 40000 });
    expect(await ficha('50')).toMatchObject({ contratoValor: 320000, contratoVencimento: '2027-11-04', adicionais: 'Bateria, carregador', marca: 'Hyster' });
    // reajuste depois: corrigir o valor da locação não desfaz o reajuste
    await a('POST', '/api/movimentacoes', { tipo: 'reajuste', clienteId: c.id, data: '2026-11-20', itens: [{ frota: '50', novo: 350000 }] });
    const r2 = (await a('PUT', `/api/movimentacoes/${m.id}`, loc(c.id, '50', { data: '2026-11-05', valor: 330000, fim: '2027-11-04', adicionais: 'Bateria, carregador', frete: 'cliente', freteValor: 40000 }))).json();
    expect(r2.avisos.join(' ')).toMatch(/Valor da FT50 no cadastro não mudou/);
    expect((await clientes()).find((x) => x.id === c.id)!.frotas[0].valor).toBe(350000);
    expect(r2.movimentacao.dados).toMatchObject({ valor: 330000, editada: { porNome: 'Angelise', acao: 'editou' } });
  });

  it('cliente errado: desfaz e aplica no certo (só se for a última da máquina)', async () => {
    const a = como('angelise');
    const errado = await cli('ERRADO');
    const certo = await cli('CERTO');
    const m = (await a('POST', '/api/movimentacoes', loc(errado.id, '60'))).json();
    const r = await como('junior')('PUT', `/api/movimentacoes/${m.id}`, loc(certo.id, '60'));
    expect(r.statusCode).toBe(200);
    const cs = await clientes();
    expect(cs.find((x) => x.id === errado.id)!.frotas).toEqual([]);
    expect(cs.find((x) => x.id === certo.id)!.frotas.map((f) => f.numero)).toEqual(['60']);
    expect(r.json().movimentacao).toMatchObject({ clienteId: certo.id, vista: true });
    // vira "nova" para quem já tinha visto (aviso)
    const daAngelise = ((await a('GET', '/api/movimentacoes')).json() as Array<{ id: string; vista: boolean }>).find((x) => x.id === m.id)!;
    expect(daAngelise.vista).toBe(false);
    // depois de uma devolução, a locação não pode mais trocar de cliente
    await a('POST', '/api/movimentacoes', { tipo: 'devolucao', frota: '60', data: '2026-11-20' });
    const r2 = await a('PUT', `/api/movimentacoes/${m.id}`, loc(errado.id, '60'));
    expect(r2.statusCode).toBe(409);
    expect(r2.json().erro ?? r2.body).toMatch(/já teve outra movimentação depois/);
  });

  it('excluir devolução devolve a máquina ao cliente como estava; excluir locação tira', async () => {
    const a = como('angelise');
    const c = await cli('BETA');
    const l = (await a('POST', '/api/movimentacoes', loc(c.id, '70', { modalidade: 'contrato' }))).json();
    const antes = (await clientes()).find((x) => x.id === c.id)!.frotas[0];
    const d = (await a('POST', '/api/movimentacoes', { tipo: 'devolucao', frota: '70', data: '2026-11-25' })).json();
    expect((await clientes()).find((x) => x.id === c.id)!.frotas).toEqual([]);
    expect((await a('DELETE', `/api/movimentacoes/${l.id}`)).statusCode).toBe(409); // a devolução é mais nova
    expect((await a('DELETE', `/api/movimentacoes/${d.id}`)).statusCode).toBe(200);
    expect((await clientes()).find((x) => x.id === c.id)!.frotas[0]).toEqual(antes);
    expect((await a('DELETE', `/api/movimentacoes/${l.id}`)).statusCode).toBe(200);
    expect((await clientes()).find((x) => x.id === c.id)!.frotas).toEqual([]);
    expect(((await a('GET', '/api/movimentacoes')).json() as unknown[]).length).toBe(0);
  });

  it('movimentação antiga (sem fotografia) também é desfeita: troca volta para a máquina anterior', async () => {
    const a = como('angelise');
    const c = await cli('GAMA');
    await a('POST', '/api/movimentacoes', loc(c.id, '12'));
    const t = (await a('POST', '/api/movimentacoes', { tipo: 'troca', frota: '12', frotaNova: '33', clienteId: c.id, data: '2026-11-10', valor: 360000 })).json();
    banco.prepare('DELETE FROM movimentacoes_antes WHERE movimentacao_id = ?').run(t.id);
    expect((await clientes()).find((x) => x.id === c.id)!.frotas[0]).toMatchObject({ numero: '33', valor: 360000 });
    expect((await a('DELETE', `/api/movimentacoes/${t.id}`)).statusCode).toBe(200);
    expect((await clientes()).find((x) => x.id === c.id)!.frotas[0]).toMatchObject({ numero: '12', valor: 300000 });
  });

  it('pendente do Júnior: edita só os dados; técnico não edita nem exclui', async () => {
    const c = await cli('DELTA');
    banco
      .prepare(`INSERT INTO movimentacoes (id, tipo, frota, frota_nova, cliente_id, cliente_nome, dados, status, criada_em, criada_por) VALUES ('00000000-0000-4000-8000-000000000001', 'locacao', '80', NULL, ?, 'DELTA', ?, 'pendente', ?, 3)`)
      .run(c.id, JSON.stringify({ data: '2026-11-03', valor: 300000, frete: '', gas: 0, contrato: '', prazoPagamento: '', emails: [], contatoNome: '', contatoTelefone: '', descricao: '', observacoes: '' }), new Date().toISOString());
    const m = { id: '00000000-0000-4000-8000-000000000001' };
    const r = (await como('junior')('PUT', `/api/movimentacoes/${m.id}`, loc(c.id, '81', { valor: 1000 }))).json();
    expect(r.movimentacao).toMatchObject({ frota: '81', status: 'pendente', dados: { valor: 1000 } });
    expect((await clientes()).find((x) => x.id === c.id)!.frotas).toEqual([]);
    expect((await como('tecnico')('PUT', `/api/movimentacoes/${m.id}`, loc(c.id, '81'))).statusCode).toBe(403);
    expect((await como('tecnico')('DELETE', `/api/movimentacoes/${m.id}`)).statusCode).toBe(403);
    expect((await como('junior')('DELETE', `/api/movimentacoes/${m.id}`)).statusCode).toBe(200);
  });
});

describe('ciclo de cobrança no cadastro', () => {
  it('guarda o dia (2 a 28); 1 = mês fechado', async () => {
    const a = como('angelise');
    const c = (await a('POST', '/api/clientes', { nome: 'CICLO', para: ['c@c.com'], cadastro: { cicloDia: '17' } })).json();
    expect(c.cadastro.cicloDia).toBe('17');
    expect((await a('PUT', `/api/clientes/${c.id}`, { ...c, cadastro: { cicloDia: '31' } })).statusCode).toBe(400);
    expect((await a('PUT', `/api/clientes/${c.id}`, { ...c, cadastro: { cicloDia: '1' } })).json().cadastro.cicloDia).toBeUndefined();
  });
});

describe('modo faturamento: ok por empresa', () => {
  it('marca e desmarca no mês; operação não marca', async () => {
    const a = como('angelise');
    const c = (await a('POST', '/api/clientes', { nome: 'OKZ', para: ['o@k.com'] })).json();
    expect((await a('PUT', '/api/faturamento-ok', { mes: '2026-11', clienteId: c.id, ok: true })).json()).toEqual([expect.objectContaining({ clienteId: c.id, por: 'Angelise' })]);
    expect((await a('GET', '/api/faturamento-ok?mes=2026-12')).json()).toEqual([]);
    expect((await a('PUT', '/api/faturamento-ok', { mes: '2026-11', clienteId: c.id, ok: false })).json()).toEqual([]);
    expect((await como('junior')('PUT', '/api/faturamento-ok', { mes: '2026-11', clienteId: c.id, ok: true })).statusCode).toBe(403);
  });
});
