import { describe, expect, it } from 'vitest';
import writeXlsxFile from 'write-excel-file/node';
import readXlsxFile from 'read-excel-file/node';
import type { Cliente, Movimentacao, TipoMov, DadosMov, Conferencia, AjusteFaturamento } from '../types';
import { montarFaturamento } from './relacaoFaturamento';
import { CORRIGIDO, montarPlanilhaFaturamento } from './exportarFaturamento';

const cli = (id: string, frotas: Cliente['frotas'] = [], extra: Partial<Cliente> = {}) =>
  ({ id, nome: id.toUpperCase(), apelidos: [], cnpj: '11.111.111/0001-11', para: [`fin@${id}.com`], cc: [], observacoes: '', regra: 'dia', diaEmissao: 5, inicioLocacao: null, periodoDias: null, frotas, ativo: true, atualizadoEm: '', ...extra }) as Cliente;
let n = 0;
const mov = (tipo: TipoMov, frota: string, clienteId: string, data: string, d: Partial<DadosMov> = {}): Movimentacao =>
  ({ id: String(++n), tipo, frota, frotaNova: null, clienteId, clienteNome: clienteId.toUpperCase(), status: 'aprovada', criadaEm: `${data}T12:00:00Z`, criadaPorNome: '', decididaEm: null, decididaPorNome: null, motivo: '', vista: true,
    dados: { data, valor: null, frete: '', gas: 0, contrato: '', prazoPagamento: '', emails: [], contatoNome: '', contatoTelefone: '', descricao: '', observacoes: '', ...d } }) as Movimentacao;

describe('planilha do faturamento', () => {
  const movs = [
    mov('locacao', '50', 'cimbra', '2026-06-01', { valor: 300000 }),
    mov('devolucao', '50', 'cimbra', '2026-11-10', { valorAnterior: 300000, frete: 'cliente', freteValor: 40000 }),
    mov('locacao', '50', 'ortho', '2026-11-25', { valor: 360000, frete: 'cliente', freteValor: null }),
  ];
  const clientes = [
    cli('cimbra'),
    cli('ortho', [{ numero: '50', valor: 360000, descricao: '', inicio: '2026-11-25' }], { para: [] }),
    cli('esquipa', [{ numero: '40', valor: 280000, descricao: '', inicio: '2026-01-01' }]),
    cli('weir', [{ numero: '9', valor: 100000, descricao: '', inicio: '2026-01-01' }]),
  ];
  const linhas = montarFaturamento('2026-11', clientes, movs, [], []);
  const conferencia: Conferencia[] = [
    { referencia: '2026-11', clienteId: 'esquipa', frota: '40', status: 'ok', valor: 280000, descricao: '', observacao: '', quando: '', usuario: 'Júnior' },
    { referencia: '2026-11', clienteId: 'weir', frota: '9', status: 'alterado', valor: 100000, descricao: '', observacao: 'valor é 1.200', quando: '', usuario: 'Júnior' },
    { referencia: '2026-11', clienteId: 'cimbra', frota: '50', status: 'ok', valor: 300000, descricao: '', observacao: '', quando: '', usuario: 'Júnior' },
  ];
  const aj: AjusteFaturamento = { mes: '2026-11', chave: linhas.find((l) => l.clienteId === 'cimbra')!.chave, valor: 110000, obs: 'combinado 11 dias', atualizadoEm: '', atualizadoPor: 'Angelise' };
  const p = montarPlanilhaFaturamento({ mes: '2026-11', linhas, clientes, ajustes: new Map([[aj.chave, aj]]), conferencia });
  const rows = (p.dados[0] as { value: unknown }[][]).map((r) => r.map((c) => c.value));

  it('uma linha por locação, total com valor corrigido e frete', () => {
    expect(rows[0]).toEqual(['Cliente', 'CNPJ', 'Máquina', 'De', 'Até', 'Dias', 'Valor mensal', 'Valor a cobrar', 'Frete', 'Total', 'Situação', 'Observação']);
    const cimbra = rows.find((r) => r[0] === 'CIMBRA')!;
    expect(cimbra.slice(5, 11)).toEqual([10, 3000, 1100, 400, 1500, 'A faturar']);
    expect(cimbra[11]).toBe('Devolvida em 10/11 - proporcional; valor corrigido: combinado 11 dias');
    expect(rows.find((r) => r[0] === 'WEIR')![11]).toBe('correção na conferência: valor é 1.200');
    expect(rows.find((r) => r[0] === 'ORTHO')![11]).toContain('Frete entrega 25/11: cliente (sem valor)');
    const total = rows[rows.length - 1];
    expect(total[0]).toBe('Total a faturar');
    expect(total[9]).toBe((110000 + 40000 + Math.round((360000 * 6) / 30) + 280000 + 100000) / 100);
  });

  it('linha corrigida (financeiro ou conferência) fica amarela; as outras não', () => {
    const cor = (nome: string) => (p.dados[0] as { value: unknown; backgroundColor?: string }[][]).find((r) => r[0].value === nome)!.map((c) => c.backgroundColor);
    expect(cor('CIMBRA').every((c) => c === CORRIGIDO)).toBe(true);
    expect(cor('WEIR').every((c) => c === CORRIGIDO)).toBe(true);
    expect(cor('ESQUIPA').some(Boolean)).toBe(false);
  });

  it('gera um .xlsx que abre', async () => {
    const out = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.SAIDA_XLSX ?? '/tmp/faturamento-teste.xlsx';
    await writeXlsxFile(p.dados as never, { sheets: p.sheets, columns: p.columns, stickyRowsCount: 1, filePath: out } as never);
    const lido = await readXlsxFile(out);
    expect(lido[0][0]).toBe('Cliente');
    expect(lido.length).toBe(7);
  });
});
