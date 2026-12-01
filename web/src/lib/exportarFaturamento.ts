import type { AjusteFaturamento, Cliente, Conferencia, Equipamento } from '../types';
import { cobrancaDaLinha, textoFrete, type LinhaFaturamento } from './relacaoFaturamento';
import { liberacaoFaturar } from './etiquetas';
import { paraData } from './calendario';

/*
 * Planilha do faturamento do mês: uma linha por máquina/locação do mês, com os avisos de cada uma e o total no fim.
 * Monta só os dados (testável); quem grava o .xlsx é gerarExcelFaturamento.
 */

type Celula = {
  value: string | number | Date | null;
  type?: StringConstructor | NumberConstructor | DateConstructor;
  format?: string;
  fontWeight?: 'bold';
  fontSize?: number;
  backgroundColor?: string;
  color?: string;
  wrap?: boolean;
  alignVertical?: 'top' | 'center' | 'bottom';
  align?: 'left' | 'center' | 'right';
  height?: number;
  span?: number;
};
type Linha = Celula[];

const MOEDA = '"R$" #,##0.00';
const DATA = 'dd/mm/yyyy';
const COR = {
  cab: '#1F2937',
  amarelo: '#FFC400',
  vermelhoFundo: '#FDE2DF',
  vermelho: '#9B2318',
  laranjaFundo: '#FFF1D6',
  laranja: '#8A4B00',
  verdeFundo: '#DCF3E3',
  verde: '#166534',
  azulFundo: '#E0ECFF',
  azul: '#1E3A8A',
  cinza: '#6B7280',
  zebra: '#F7F7F5',
  corrigido: '#FFE699',
};

const cab = (t: string): Celula => ({ value: t, type: String, fontWeight: 'bold', color: '#FFFFFF', backgroundColor: COR.cab, wrap: true, alignVertical: 'center' });
const txt = (v: string | null | undefined, extra: Partial<Celula> = {}): Celula => ({ value: v ? v : null, type: String, alignVertical: 'top', ...extra });
const num = (v: number, extra: Partial<Celula> = {}): Celula => ({ value: v, type: Number, alignVertical: 'top', ...extra });
const reais = (centavos: number | null, extra: Partial<Celula> = {}): Celula =>
  centavos === null ? txt(null, extra) : { value: centavos / 100, type: Number, format: MOEDA, alignVertical: 'top', ...extra };
const data = (iso: string | null, extra: Partial<Celula> = {}): Celula => (iso ? { value: paraData(iso), type: Date, format: DATA, alignVertical: 'top', ...extra } : txt(null, extra));
const dm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const brl = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const ft = (l: LinhaFaturamento) => l.frotas.map((n) => `FT${n}`).join(' → ');

export type Gravidade = 'atencao' | 'conferir' | 'info';
export type Aviso = { gravidade: Gravidade; clienteId: string; cliente: string; frota: string; aviso: string; fazer: string };

const ESTILO_GRAV: Record<Gravidade, Partial<Celula>> = {
  atencao: { backgroundColor: COR.vermelhoFundo, color: COR.vermelho, fontWeight: 'bold' },
  conferir: { backgroundColor: COR.laranjaFundo, color: COR.laranja, fontWeight: 'bold' },
  info: { backgroundColor: COR.azulFundo, color: COR.azul },
};

export type EntradaPlanilha = {
  mes: string;
  linhas: LinhaFaturamento[];
  clientes: Cliente[];
  ajustes: Map<string, AjusteFaturamento>;
  /** marcas da conferência de frotas do mês (null = não deu para carregar) */
  conferencia: Conferencia[] | null;
  fichas: Map<string, Equipamento>;
};

const situacaoMes = (l: LinhaFaturamento) =>
  l.tipo === 'mes' ? 'Mês inteiro' : l.tipo === 'entrou' ? `Entrou em ${dm(l.de)}` : l.tipo === 'devolvida' ? `Devolvida em ${dm(l.ate)}` : `Vendida em ${dm(l.ate)}`;
const estadoFatura = (l: LinhaFaturamento) =>
  l.estado === 'faturado' ? `Faturado${l.faturadoEm ? ` em ${dm(l.faturadoEm)}` : ''}` : l.estado === 'devolvido' ? `E-mail voltou${l.faturadoEm ? ` (${dm(l.faturadoEm)})` : ''}` : 'A faturar';
const freteCliente = (l: LinhaFaturamento) => l.fretes.reduce((t, f) => t + (f.quem === 'cliente' ? (f.valor ?? 0) : 0), 0);

/** Avisos de uma linha (o que quem emite a fatura precisa saber). */
export function avisosDaLinha(l: LinhaFaturamento, e: EntradaPlanilha, cliente: Cliente | undefined): Aviso[] {
  const a: Aviso[] = [];
  const add = (gravidade: Gravidade, aviso: string, fazer: string) => a.push({ gravidade, clienteId: l.clienteId, cliente: l.clienteNome, frota: ft(l), aviso, fazer });
  const aj = e.ajustes.get(l.chave);
  const cob = cobrancaDaLinha(l, aj);
  const valor = cob.valor;
  const pend = l.estado !== 'faturado';

  if (!l.valorMensal) add('atencao', 'Locação sem valor mensal cadastrado', 'Confirmar o valor com a operação antes de emitir');
  if (e.conferencia) {
    const m = e.conferencia.find((x) => x.clienteId === l.clienteId && x.frota === l.frota);
    if (!m && pend) add('conferir', 'Ainda não conferida na Conferência de frotas', 'Confirmar com a operação (Júnior) se está certa');
    else if (m?.status === 'alterado') add('atencao', `Correção apontada na conferência: ${m.observacao || 'sem detalhe'} (${m.usuario})`, 'Ver a correção antes de emitir');
    else if (m && m.valor !== l.valorMensal) add('conferir', `Valor mudou depois de conferida (conferido ${brl(m.valor)}, agora ${brl(l.valorMensal)})`, 'Confirmar qual valor vale');
  }
  if (pend && (l.tipo === 'devolvida' || l.tipo === 'vendida'))
    add('conferir', `${l.tipo === 'devolvida' ? 'Devolvida' : 'Vendida'} em ${dm(l.ate)}: cobrar de ${dm(l.de)} a ${dm(l.ate)} (${l.dias}/30)`, `Cobrar ${brl(valor)} (proporcional) nesta fatura`);
  if (pend && l.tipo === 'entrou') add('conferir', `Entrou em ${dm(l.de)}: cobrar ${l.dias}/30 do mês`, `Cobrar ${brl(valor)} (proporcional)`);
  if (pend && l.eventos.length) add('conferir', l.eventos.map((x) => x.texto).join(' · '), `Valor por trechos: ${l.trechos.map((t) => `${dm(t.de)}–${dm(t.ate)} ${t.dias}/30 de ${brl(t.valor)}`).join(' + ')}`);
  for (const f of l.fretes) {
    if (f.quem !== 'cliente' || !pend) continue;
    if (f.valor) add('conferir', textoFrete(f), `Incluir frete de ${brl(f.valor)} na fatura`);
    else add('atencao', `${textoFrete(f)}`, 'Frete por conta do cliente sem valor: confirmar o valor');
  }
  if (cob.periodoCorrigido) add('info', `Período corrigido pelo financeiro: ${dm(cob.de)} a ${dm(cob.ate)} (${cob.dias}/30)${aj?.obs ? `: ${aj.obs}` : ''}`, `Cobrar ${brl(valor)}`);
  if (aj && aj.valor != null) add('info', `Valor corrigido pelo financeiro para ${brl(aj.valor)} (sugestão era ${brl(l.sugerido)})${aj.obs ? `: ${aj.obs}` : ''}`, 'Usar o valor corrigido');
  else if (aj?.obs) add('info', `Observação do financeiro: ${aj.obs}`, '—');
  if (l.estado === 'devolvido') add('atencao', 'A fatura foi enviada, mas o e-mail voltou', 'Corrigir o e-mail e reenviar');
  const lib = liberacaoFaturar(e.fichas.get(l.frota));
  if (lib && pend) add('info', `Liberada para faturar${lib.por ? ` por ${lib.por}` : ''}${lib.obs ? `: ${lib.obs}` : ''}`, 'Pode emitir');
  if (cliente && !cliente.para.length && pend) add('atencao', 'Cliente sem e-mail cadastrado', 'Cadastrar o e-mail antes do envio');
  if (l.modalidade === 'esporadico' && pend) add('info', 'Locação esporádica', 'Conferir a forma de cobrança combinada');
  return a;
}

const ORDEM_GRAV: Record<Gravidade, number> = { atencao: 0, conferir: 1, info: 2 };
const ICONE: Record<Gravidade, string> = { atencao: '🔴', conferir: '🟡', info: '🔵' };
export const CORRIGIDO = COR.corrigido;

export function montarPlanilhaFaturamento(e: EntradaPlanilha) {
  const porId = new Map(e.clientes.map((c) => [c.id, c]));
  const valorDe = (l: LinhaFaturamento) => cobrancaDaLinha(l, e.ajustes.get(l.chave)).valor;

  const linhas: Linha[] = [
    ['Cliente', 'Máquina', 'Situação no mês', 'De', 'Até', 'Dias (de 30)', 'Valor mensal', 'Sugestão', 'A cobrar', 'Proporcional?', 'Frete do mês', 'Frete a cobrar', 'Conferência de frotas', 'Fatura', 'Avisos'].map(cab),
  ];
  const ordenadas = [...e.linhas].sort((a, b) => a.clienteNome.localeCompare(b.clienteNome) || a.frota.localeCompare(b.frota, 'pt-BR', { numeric: true }) || a.de.localeCompare(b.de));
  let soma = 0;
  let somaFrete = 0;
  for (const l of ordenadas) {
    const aj = e.ajustes.get(l.chave);
    const m = e.conferencia?.find((x) => x.clienteId === l.clienteId && x.frota === l.frota);
    const conf = !e.conferencia
      ? txt('—')
      : !m
        ? txt('Não conferida', { color: COR.laranja })
        : m.status === 'alterado'
          ? txt(`Correção: ${m.observacao || '—'} (${m.usuario})`, { color: COR.vermelho, fontWeight: 'bold', wrap: true })
          : m.valor !== l.valorMensal
            ? txt(`Valor mudou depois (conferido ${brl(m.valor)})`, { color: COR.laranja, wrap: true })
            : txt(`✓ Correta (${m.usuario})`, { color: COR.verde });
    const avs = avisosDaLinha(l, e, porId.get(l.clienteId))
      .filter((a) => l.estado !== 'faturado' || a.gravidade === 'atencao')
      .sort((x, y) => ORDEM_GRAV[x.gravidade] - ORDEM_GRAV[y.gravidade]);
    const pior = avs[0]?.gravidade;
    // corrigido (pelo financeiro ou na conferência): "A cobrar" em amarelo para chamar atenção
    const corrigido = aj?.valor != null || !!(aj?.de && aj?.ate) || m?.status === 'alterado';
    if (l.estado !== 'faturado') {
      soma += valorDe(l);
      somaFrete += freteCliente(l);
    }
    linhas.push([
      txt(l.clienteNome, { fontWeight: 'bold' }),
      txt(ft(l), { fontWeight: 'bold' }),
      txt(situacaoMes(l) + (l.eventos.length ? ` · ${l.eventos.map((x) => x.texto).join(' · ')}` : ''), {
        wrap: true,
        ...(l.tipo === 'mes' ? {} : { color: l.tipo === 'entrou' ? COR.azul : COR.laranja, fontWeight: 'bold' as const }),
      }),
      data(cobrancaDaLinha(l, aj).de, cobrancaDaLinha(l, aj).periodoCorrigido ? { backgroundColor: COR.corrigido } : {}),
      data(cobrancaDaLinha(l, aj).ate, cobrancaDaLinha(l, aj).periodoCorrigido ? { backgroundColor: COR.corrigido } : {}),
      num(cobrancaDaLinha(l, aj).dias, { align: 'center' }),
      reais(l.valorMensal || null),
      reais(l.sugerido),
      reais(valorDe(l), { fontWeight: 'bold', ...(corrigido ? { backgroundColor: COR.corrigido } : {}) }),
      txt(l.proporcional ? 'Sim' : 'Não', l.proporcional ? { color: COR.laranja, fontWeight: 'bold', align: 'center' } : { color: COR.cinza, align: 'center' }),
      txt(l.fretes.map(textoFrete).join('\n'), { wrap: true }),
      reais(freteCliente(l) || null),
      conf,
      txt(estadoFatura(l), l.estado === 'faturado' ? { color: COR.verde } : l.estado === 'devolvido' ? { color: COR.vermelho, fontWeight: 'bold' } : { fontWeight: 'bold' }),
      txt(avs.map((a) => `${ICONE[a.gravidade]} ${a.aviso} → ${a.fazer}`).join('\n'), { wrap: true, ...(pior ? ESTILO_GRAV[pior] : {}), fontWeight: undefined }),
    ]);
  }
  const vazio = (): Celula => ({ value: null });
  linhas.push(Array.from({ length: 15 }, vazio));
  const tot = { fontWeight: 'bold' as const, backgroundColor: '#FFF6CC' };
  linhas.push([
    txt('Total a faturar', tot), txt(null, tot), txt(null, tot), txt(null, tot), txt(null, tot), txt(null, tot), txt(null, tot), txt(null, tot),
    reais(soma, tot), txt(null, tot), txt('frete:', { ...tot, align: 'right' }), reais(somaFrete, tot), txt('total com frete:', { ...tot, align: 'right' }), reais(soma + somaFrete, tot), txt(null, tot),
  ]);

  return {
    dados: [linhas],
    sheets: ['Faturamento'],
    columns: [[{ width: 24 }, { width: 13 }, { width: 30 }, { width: 11 }, { width: 11 }, { width: 8 }, { width: 13 }, { width: 13 }, { width: 13 }, { width: 11 }, { width: 34 }, { width: 13 }, { width: 30 }, { width: 16 }, { width: 70 }]],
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
