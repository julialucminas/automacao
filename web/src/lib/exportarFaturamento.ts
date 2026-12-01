import type { AjusteFaturamento, Cliente, Conferencia } from '../types';
import { textoFrete, type LinhaFaturamento } from './relacaoFaturamento';
import { paraData } from './calendario';

/*
 * Lista de faturamento do mês em Excel: uma linha por locação, com o total no fim. Sem cores nem abas extras.
 * Monta só os dados (testável); quem grava o .xlsx é gerarExcelFaturamento.
 */

type Celula = { value: string | number | Date | null; type?: StringConstructor | NumberConstructor | DateConstructor; format?: string; fontWeight?: 'bold'; backgroundColor?: string };
type Linha = Celula[];

const MOEDA = '"R$" #,##0.00';
const DATA = 'dd/mm/yyyy';
export const CORRIGIDO = '#FFE699';
const dm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

export type EntradaPlanilha = {
  mes: string;
  linhas: LinhaFaturamento[];
  clientes: Cliente[];
  /** correções do valor feitas pelo financeiro */
  ajustes: Map<string, AjusteFaturamento>;
  /** marcas da conferência de frotas do mês (null = não deu para carregar) */
  conferencia: Conferencia[] | null;
};

const situacaoMes = (l: LinhaFaturamento) =>
  l.tipo === 'entrou' ? `Entrou em ${dm(l.de)}` : l.tipo === 'devolvida' ? `Devolvida em ${dm(l.ate)}` : l.tipo === 'vendida' ? `Vendida em ${dm(l.ate)}` : '';
const freteCliente = (l: LinhaFaturamento) => l.fretes.reduce((t, f) => t + (f.quem === 'cliente' ? (f.valor ?? 0) : 0), 0);

export function montarPlanilhaFaturamento(e: EntradaPlanilha) {
  const porId = new Map(e.clientes.map((c) => [c.id, c]));
  const cab = (v: string): Celula => ({ value: v, type: String, fontWeight: 'bold' });
  const t = (v: string | null | undefined): Celula => ({ value: v ? v : null, type: String });
  const r = (c: number | null): Celula => (c === null ? { value: null } : { value: c / 100, type: Number, format: MOEDA });
  const d = (iso: string): Celula => ({ value: paraData(iso), type: Date, format: DATA });
  const vazio = (): Celula => ({ value: null });

  const linhas: Linha[] = [['Cliente', 'CNPJ', 'Máquina', 'De', 'Até', 'Dias', 'Valor mensal', 'Valor a cobrar', 'Frete', 'Total', 'Situação', 'Observação'].map(cab)];
  const ordenadas = [...e.linhas].sort((a, b) => a.clienteNome.localeCompare(b.clienteNome) || a.frota.localeCompare(b.frota, 'pt-BR', { numeric: true }) || a.de.localeCompare(b.de));
  let soma = 0;
  let somaFrete = 0;
  for (const l of ordenadas) {
    const aj = e.ajustes.get(l.chave);
    const valor = aj?.valor ?? l.sugerido;
    const frete = freteCliente(l);
    const m = e.conferencia?.find((x) => x.clienteId === l.clienteId && x.frota === l.frota);
    const obs = [
      [situacaoMes(l), l.proporcional ? 'proporcional' : ''].filter(Boolean).join(' - '),
      ...l.eventos.map((x) => x.texto),
      ...l.fretes.filter((f) => f.quem === 'cliente' && !f.valor).map(textoFrete),
      aj?.valor != null ? `valor corrigido${aj.obs ? `: ${aj.obs}` : ''}` : (aj?.obs ?? ''),
      m?.status === 'alterado' ? `correção na conferência: ${m.observacao}` : '',
    ].filter(Boolean);
    if (l.estado !== 'faturado') {
      soma += valor;
      somaFrete += frete;
    }
    const linha: Linha = [
      t(l.clienteNome),
      t(porId.get(l.clienteId)?.cnpj),
      t(l.frotas.map((n) => `FT${n}`).join(' > ')),
      d(l.de),
      d(l.ate),
      { value: l.dias, type: Number },
      r(l.valorMensal || null),
      r(valor),
      r(frete || null),
      r(valor + frete),
      t(l.estado === 'faturado' ? `Faturado${l.faturadoEm ? ` ${dm(l.faturadoEm)}` : ''}` : l.estado === 'devolvido' ? 'E-mail voltou' : 'A faturar'),
      t(obs.join('; ')),
    ];
    // corrigido (pelo financeiro ou na conferência): linha em amarelo para chamar atenção
    const corrigido = aj?.valor != null || m?.status === 'alterado';
    linhas.push(corrigido ? linha.map((c) => ({ ...c, backgroundColor: CORRIGIDO })) : linha);
  }
  linhas.push(Array.from({ length: 12 }, vazio));
  linhas.push([cab('Total a faturar'), vazio(), vazio(), vazio(), vazio(), vazio(), vazio(), { ...r(soma), fontWeight: 'bold' }, { ...r(somaFrete), fontWeight: 'bold' }, { ...r(soma + somaFrete), fontWeight: 'bold' }, vazio(), vazio()]);

  return {
    dados: [linhas],
    sheets: ['Faturamento'],
    columns: [[{ width: 28 }, { width: 20 }, { width: 14 }, { width: 11 }, { width: 11 }, { width: 6 }, { width: 13 }, { width: 14 }, { width: 11 }, { width: 13 }, { width: 13 }, { width: 50 }]],
    total: soma + somaFrete,
  };
}

/** Gera e baixa o .xlsx (carrega a biblioteca só quando precisa). */
export async function gerarExcelFaturamento(e: EntradaPlanilha) {
  const { default: writeXlsxFile } = await import('write-excel-file');
  const p = montarPlanilhaFaturamento(e);
  await writeXlsxFile(p.dados as never, {
    sheets: p.sheets,
    columns: p.columns,
    stickyRowsCount: 1,
    fontFamily: 'Calibri',
    fontSize: 11,
    fileName: `faturamento-${e.mes}.xlsx`,
  } as never);
}
