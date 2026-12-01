import { describe, expect, it } from 'vitest';
import { dias30, janelaDoMes, montarFaturamento, textoFrete } from './relacaoFaturamento';
import type { Cliente, Envio, Faturamento, Movimentacao, TipoMov, DadosMov } from '../types';

const cli = (id: string, frotas: Cliente['frotas'] = []) =>
  ({ id, nome: id.toUpperCase(), apelidos: [], cnpj: '', para: [], cc: [], observacoes: '', regra: 'dia', diaEmissao: 5, inicioLocacao: null, periodoDias: null, frotas, ativo: true, atualizadoEm: '' }) as Cliente;
let n = 0;
const mov = (tipo: TipoMov, frota: string, clienteId: string, data: string, d: Partial<DadosMov> = {}, frotaNova: string | null = null): Movimentacao =>
  ({ id: String(++n), tipo, frota, frotaNova, clienteId, clienteNome: clienteId.toUpperCase(), status: 'aprovada', criadaEm: `${data}T12:00:00Z`, criadaPorNome: '', decididaEm: null, decididaPorNome: null, motivo: '', vista: true,
    dados: { data, valor: null, frete: '', gas: 0, contrato: '', prazoPagamento: '', emails: [], contatoNome: '', contatoTelefone: '', descricao: '', observacoes: '', ...d } }) as Movimentacao;
const envio = (clienteId: string, dia: string, status: Envio['status'] = 'enviado') => ({ id: dia + clienteId, enviadoEm: `${dia}T13:00:00Z`, referencia: dia.slice(0, 7), numero: '1', clienteId, clienteNome: '', status }) as unknown as Envio;

describe('dias sobre 30', () => {
  it('mês inteiro é 30, último dia conta como 30', () => {
    expect(dias30('2026-11-01', '2026-11-30')).toBe(30);
    expect(dias30('2026-12-01', '2026-12-31')).toBe(30);
    expect(dias30('2027-02-01', '2027-02-28')).toBe(30);
    expect(dias30('2026-11-01', '2026-11-12')).toBe(12);
    expect(dias30('2026-11-17', '2026-11-30')).toBe(14);
    expect(dias30('2026-12-17', '2026-12-31')).toBe(14);
  });
});

describe('relação de faturamento', () => {
  it('devolvida no mês: cobra até o dia da devolução e fica a faturar até sair fatura depois dela', () => {
    const movs = [mov('locacao', '30', 'cimbra', '2026-03-10', { valor: 300000 }), mov('devolucao', '30', 'cimbra', '2026-11-12', { valorAnterior: 300000 })];
    const envios = [envio('cimbra', '2026-11-05')];
    const l = montarFaturamento('2026-11', [cli('cimbra')], movs, envios, []);
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({ tipo: 'devolvida', frota: '30', de: '2026-11-01', ate: '2026-11-12', dias: 12, sugerido: 120000, estado: 'pendente' });
    // fatura saiu no dia 20: cobrada
    const l2 = montarFaturamento('2026-11', [cli('cimbra')], movs, [...envios, envio('cimbra', '2026-11-20')], []);
    expect(l2[0]).toMatchObject({ estado: 'faturado', faturadoEm: '2026-11-20' });
    // ou lançada à mão no mês seguinte
    const fat: Faturamento[] = [{ clienteId: 'cimbra', data: '2026-12-05', marcadoEm: '', marcadoPor: '', origem: 'manual' }];
    expect(montarFaturamento('2026-11', [cli('cimbra')], movs, envios, fat)[0].estado).toBe('faturado');
  });

  it('entrou no mês e mês inteiro; locada e devolvida no mesmo mês', () => {
    const c = cli('esquipa', [
      { numero: '40', valor: 300000, descricao: '', inicio: '2026-02-01' },
      { numero: '50', valor: 350000, descricao: '', inicio: '2026-11-17', modalidade: 'contrato' },
    ]);
    const movs = [
      mov('locacao', '50', 'esquipa', '2026-11-17', { valor: 350000 }),
      mov('locacao', '77', 'esquipa', '2026-11-03', { valor: 90000, modalidade: 'esporadico' }),
      mov('devolucao', '77', 'esquipa', '2026-11-09', { valorAnterior: 90000 }),
    ];
    // a fatura de 05/11 cobrou outubro; a de 03/12 é a de novembro
    const antes = montarFaturamento('2026-11', [c], movs, [envio('esquipa', '2026-11-05')], []);
    expect(antes.every((x) => x.estado === 'pendente')).toBe(true);
    const l = montarFaturamento('2026-11', [c], movs, [envio('esquipa', '2026-12-03')], []);
    const por = Object.fromEntries(l.map((x) => [x.frota, x]));
    expect(por['40']).toMatchObject({ tipo: 'mes', sugerido: 300000, estado: 'faturado' });
    expect(por['50']).toMatchObject({ tipo: 'entrou', dias: 14, sugerido: Math.round((350000 * 14) / 30), estado: 'faturado' });
    expect(por['77']).toMatchObject({ tipo: 'devolvida', modalidade: 'esporadico', de: '2026-11-03', ate: '2026-11-09', dias: 7, sugerido: 21000 });
  });

  it('troca com valor novo e reajuste no meio do mês viram trechos', () => {
    const c = cli('ortho', [{ numero: '33', valor: 400000, descricao: '', inicio: '2025-05-01' }]);
    const movs = [
      mov('locacao', '12', 'ortho', '2025-05-01', { valor: 300000 }),
      mov('troca', '12', 'ortho', '2026-11-11', { valor: 360000, valorAnterior: 300000 }, '33'),
      mov('reajuste', '33', 'ortho', '2026-11-21', { itens: [{ frota: '33', antes: 360000, novo: 400000 }] }),
    ];
    const [l] = montarFaturamento('2026-11', [c], movs, [], []);
    expect(l.frotas).toEqual(['12', '33']);
    expect(l.trechos.map((t) => [t.de, t.ate, t.dias, t.valor])).toEqual([
      ['2026-11-01', '2026-11-10', 10, 300000],
      ['2026-11-11', '2026-11-20', 10, 360000],
      ['2026-11-21', '2026-11-30', 10, 400000],
    ]);
    expect(l.sugerido).toBe(100000 + 120000 + Math.round(400000 / 3));
    expect(l.eventos.map((e) => e.tipo)).toEqual(['troca', 'reajuste']);
  });

  it('venda de máquina locada: cobra do cliente que estava com ela', () => {
    const movs = [mov('locacao', '9', 'acme', '2026-01-01', { valor: 300000 }), { ...mov('venda', '9', 'comprador', '2026-11-15', { valorAnterior: 300000 }) }];
    const l = montarFaturamento('2026-11', [cli('acme')], movs, [], []);
    expect(l[0]).toMatchObject({ clienteId: 'acme', tipo: 'vendida', dias: 15, sugerido: 150000 });
  });

  it('não junta locação antiga já devolvida com a nova da mesma máquina', () => {
    const movs = [
      mov('locacao', '5', 'a', '2026-01-01', { valor: 100000 }),
      mov('devolucao', '5', 'a', '2026-11-04', { valorAnterior: 100000 }),
      mov('locacao', '5', 'a', '2026-11-20', { valor: 120000 }),
    ];
    const c = cli('a', [{ numero: '5', valor: 120000, descricao: '', inicio: '2026-11-20' }]);
    const l = montarFaturamento('2026-11', [c], movs, [], []);
    expect(l.map((x) => [x.tipo, x.de, x.ate, x.sugerido])).toEqual([
      ['devolvida', '2026-11-01', '2026-11-04', Math.round((100000 * 4) / 30)],
      ['entrou', '2026-11-20', '2026-11-30', Math.round((120000 * 11) / 30)],
    ]);
  });

  it('mesma máquina em três clientes no mês: três cobranças, cada uma com o seu valor, período e frete', () => {
    const movs = [
      mov('locacao', '50', 'a', '2026-06-01', { valor: 300000 }),
      mov('devolucao', '50', 'a', '2026-11-10', { valorAnterior: 300000, frete: 'cliente', freteValor: 40000 }),
      mov('locacao', '50', 'b', '2026-11-15', { valor: 330000, frete: 'lucminas' }),
      mov('devolucao', '50', 'b', '2026-11-22', { valorAnterior: 330000 }),
      mov('locacao', '50', 'c', '2026-11-25', { valor: 360000, frete: 'cliente', freteValor: 50000 }),
    ];
    const cs = [cli('a'), cli('b'), cli('c', [{ numero: '50', valor: 360000, descricao: '', inicio: '2026-11-25' }])];
    const l = montarFaturamento('2026-11', cs, movs, [envio('a', '2026-11-05'), envio('b', '2026-11-05')], []);
    expect(l.map((x) => [x.clienteId, x.tipo, x.de, x.ate, x.dias, x.sugerido, x.proporcional, x.estado])).toEqual([
      ['a', 'devolvida', '2026-11-01', '2026-11-10', 10, 100000, true, 'pendente'],
      ['b', 'devolvida', '2026-11-15', '2026-11-22', 8, 88000, true, 'pendente'],
      ['c', 'entrou', '2026-11-25', '2026-11-30', 6, 72000, true, 'pendente'],
    ]);
    expect(l.map((x) => x.fretes.map(textoFrete))).toEqual([
      ['Frete retirada 10/11: cliente R$\u00a0400,00'],
      ['Frete entrega 15/11: por conta da Lucminas'],
      ['Frete entrega 25/11: cliente R$\u00a0500,00'],
    ]);
    // frete de entrega de meses anteriores não volta a aparecer
    const dez = montarFaturamento('2026-12', cs, movs, [], []);
    expect(dez.map((x) => [x.clienteId, x.tipo, x.proporcional, x.fretes.length])).toEqual([['c', 'mes', false, 0]]);
  });

  it('mês que já passou: devolução, troca e reajuste feitos depois não mudam nem somem com o mês', () => {
    const movs = [
      mov('locacao', '50', 'a', '2026-06-01', { valor: 300000 }),
      mov('devolucao', '50', 'a', '2026-12-02', { valorAnterior: 300000 }),
      mov('locacao', '12', 'b', '2026-05-01', { valor: 200000 }),
      mov('troca', '12', 'b', '2026-12-03', { valor: 250000, valorAnterior: 200000 }, '33'),
      mov('reajuste', '40', 'c', '2026-12-01', { itens: [{ frota: '40', antes: 100000, novo: 110000 }] }),
      mov('locacao', '60', 'c', '2026-12-04', { valor: 90000 }),
    ];
    const cs = [
      cli('a'),
      cli('b', [{ numero: '33', valor: 250000, descricao: '', inicio: '2026-05-01' }]),
      cli('c', [
        { numero: '40', valor: 110000, descricao: '', inicio: '2025-01-01' },
        { numero: '60', valor: 90000, descricao: '', inicio: '2026-12-04' },
      ]),
    ];
    const nov = montarFaturamento('2026-11', cs, movs, [], []);
    expect(nov.map((x) => [x.clienteId, x.frota, x.tipo, x.valorMensal, x.sugerido])).toEqual([
      ['a', '50', 'mes', 300000, 300000],
      ['b', '12', 'mes', 200000, 200000],
      ['c', '40', 'mes', 100000, 100000],
    ]);
    const dez = montarFaturamento('2026-12', cs, movs, [], []);
    expect(dez.map((x) => [x.clienteId, x.frotas.join('>'), x.tipo, x.dias])).toEqual([
      ['a', '50', 'devolvida', 2],
      ['b', '12>33', 'mes', 30],
      ['c', '40', 'mes', 30],
      ['c', '60', 'entrou', 27],
    ]);
  });

  it('ciclo de cobrança salvo no cliente: o ciclo que termina no mês, sobre 30 dias', () => {
    expect(janelaDoMes('2026-11', 1)).toEqual({ de: '2026-11-01', ate: '2026-11-30' });
    expect(janelaDoMes('2026-11', 17)).toEqual({ de: '2026-10-17', ate: '2026-11-16' });
    expect(janelaDoMes('2027-01', 10)).toEqual({ de: '2026-12-10', ate: '2027-01-09' });
    expect(dias30('2026-10-17', '2026-11-16')).toBe(30);
    expect(dias30('2027-01-17', '2027-02-16')).toBe(30);
    const comCiclo = (id: string, frotas: Cliente['frotas']) => ({ ...cli(id, frotas), cadastro: { cicloDia: '17' } }) as Cliente;
    const cs = [
      comCiclo('esq', [
        { numero: '40', valor: 300000, descricao: '', inicio: '2026-01-17' },
        { numero: '50', valor: 300000, descricao: '', inicio: '2026-11-01' },
      ]),
      cli('ad', [{ numero: '43', valor: 320000, descricao: '', inicio: '2026-01-01' }]),
    ];
    const movs = [
      mov('locacao', '50', 'esq', '2026-11-01', { valor: 300000 }),
      mov('locacao', '9', 'esq', '2026-01-17', { valor: 300000 }),
      mov('devolucao', '9', 'esq', '2026-10-26', { valorAnterior: 300000 }),
    ];
    const l = montarFaturamento('2026-11', cs, movs, [], []);
    expect(l.map((x) => [x.clienteId, x.frota, x.tipo, x.de, x.ate, x.dias, x.sugerido])).toEqual([
      ['ad', '43', 'mes', '2026-11-01', '2026-11-30', 30, 320000],
      ['esq', '9', 'devolvida', '2026-10-17', '2026-10-26', 10, 100000],
      ['esq', '40', 'mes', '2026-10-17', '2026-11-16', 30, 300000],
      ['esq', '50', 'entrou', '2026-11-01', '2026-11-16', 16, 160000],
    ]);
    expect(l.find((x) => x.clienteId === 'esq')!.janela).toEqual({ de: '2026-10-17', ate: '2026-11-16', ciclo: 17 });
  });
});

describe('por mês de emissão', () => {
  it('mês fechado cobra o mês anterior; ciclo cobra o ciclo que fecha no mês', async () => {
    const { montarFaturamentoEmissao } = await import('./relacaoFaturamento');
    const base = { apelidos: [], cnpj: '', para: [], cc: [], observacoes: '', regra: 'dia', diaEmissao: 5, inicioLocacao: null, periodoDias: null, ativo: true, atualizadoEm: '' };
    const cs = [
      { ...base, id: 'a', nome: 'A', frotas: [{ numero: '1', valor: 300000, descricao: '', inicio: '2026-01-01' }] },
      { ...base, id: 'b', nome: 'B', cadastro: { cicloDia: '17' }, frotas: [{ numero: '2', valor: 300000, descricao: '', inicio: '2026-01-17' }] },
    ] as never;
    const l = montarFaturamentoEmissao('2026-12', cs, [], [], []);
    expect(l.map((x) => [x.clienteId, x.referencia, x.de, x.ate])).toEqual([
      ['a', '2026-11', '2026-11-01', '2026-11-30'],
      ['b', '2026-12', '2026-11-17', '2026-12-16'],
    ]);
  });
});
