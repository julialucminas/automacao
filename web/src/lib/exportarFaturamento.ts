import type { AjusteFaturamento, Cliente, Conferencia, Equipamento } from '../types';
import { textoFrete, type LinhaFaturamento } from './relacaoFaturamento';
import { liberacaoFaturar } from './etiquetas';
import { descreverRegra, paraData, regraDoCliente } from './calendario';
import { referenciaPorExtenso } from './email';

/*
 * Planilha do faturamento do mês, para quem emite as faturas.
 * Abas: Resumo (totais e como usar) · Por cliente (uma linha por fatura a emitir) · Por máquina (detalhe) · Avisos (o que olhar antes de emitir).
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

const ROTULO_GRAV: Record<Gravidade, string> = { atencao: '🔴 Resolver antes', conferir: '🟡 Conferir', info: '🔵 Para saber' };
const ESTILO_GRAV: Record<Gravidade, Partial<Celula>> = {
  atencao: { backgroundColor: COR.vermelhoFundo, color: COR.vermelho, fontWeight: 'bold' },
  conferir: { backgroundColor: COR.laranjaFundo, color: COR.laranja, fontWeight: 'bold' },
  info: { backgroundColor: COR.azulFundo, color: COR.azul },
};

export type EntradaPlanilha = {
  mes: string;
  hoje: string;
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
  const valor = aj?.valor ?? l.sugerido;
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

export function montarPlanilhaFaturamento(e: EntradaPlanilha) {
  const porId = new Map(e.clientes.map((c) => [c.id, c]));
  const valorDe = (l: LinhaFaturamento) => e.ajustes.get(l.chave)?.valor ?? l.sugerido;
  const avisosPorLinha = new Map(e.linhas.map((l) => [l.chave, avisosDaLinha(l, e, porId.get(l.clienteId))]));
  const todosAvisos = [...avisosPorLinha.values()].flat();

  // ---------- Por cliente ----------
  const grupos = new Map<string, LinhaFaturamento[]>();
  for (const l of e.linhas) grupos.set(l.clienteId, [...(grupos.get(l.clienteId) ?? []), l]);
  type Grupo = { id: string; nome: string; ls: LinhaFaturamento[]; pend: LinhaFaturamento[]; total: number; frete: number; avisos: Aviso[] };
  const lista: Grupo[] = [...grupos.entries()].map(([id, ls]) => {
    const pend = ls.filter((l) => l.estado !== 'faturado');
    return {
      id,
      nome: ls[0].clienteNome,
      ls,
      pend,
      total: pend.reduce((s, l) => s + valorDe(l), 0),
      frete: pend.reduce((s, l) => s + freteCliente(l), 0),
      avisos: ls.flatMap((l) => avisosPorLinha.get(l.chave) ?? []),
    };
  });
  // primeiro quem tem algo a resolver, depois a faturar, depois já faturados
  const peso = (g: Grupo) => (!g.pend.length ? 3 : g.avisos.some((a) => a.gravidade === 'atencao') ? 0 : g.avisos.some((a) => a.gravidade === 'conferir') ? 1 : 2);
  lista.sort((a, b) => peso(a) - peso(b) || a.nome.localeCompare(b.nome));

  const porCliente: Linha[] = [
    ['Cliente', 'Situação', 'Máquinas no mês', 'Locações a cobrar', 'Frete a cobrar', 'Total a faturar', 'Avisos', 'CNPJ', 'Data de faturamento', 'E-mails (Para)', '✓ Emitida (nº da fatura)'].map(cab),
  ];
  lista.forEach((g, i) => {
    const c = porId.get(g.id);
    const atencao = g.avisos.filter((a) => a.gravidade === 'atencao').length;
    const conferir = g.avisos.filter((a) => a.gravidade === 'conferir').length;
    const situacao = !g.pend.length
      ? { t: '✅ Faturado', s: { backgroundColor: COR.verdeFundo, color: COR.verde, fontWeight: 'bold' as const } }
      : atencao
        ? { t: `🔴 Resolver antes (${atencao})`, s: ESTILO_GRAV.atencao }
        : conferir
          ? { t: `🟡 Conferir (${conferir})`, s: ESTILO_GRAV.conferir }
          : { t: '🟢 Pronto para emitir', s: { backgroundColor: COR.verdeFundo, color: COR.verde, fontWeight: 'bold' as const } };
    const zebra = i % 2 ? { backgroundColor: COR.zebra } : {};
    const maquinas = g.ls
      .map((l) => `${ft(l)} — ${situacaoMes(l)}${l.proporcional ? ` (${l.dias}/30)` : ''}: ${brl(valorDe(l))}${l.estado === 'faturado' ? ' [faturado]' : ''}`)
      .join('\n');
    const avisos = g.avisos
      .filter((a) => a.gravidade !== 'info' || g.pend.length)
      .sort((x, y) => ORDEM_GRAV[x.gravidade] - ORDEM_GRAV[y.gravidade])
      .map((a) => `${a.gravidade === 'atencao' ? '🔴' : a.gravidade === 'conferir' ? '🟡' : '🔵'} ${g.ls.length > 1 ? `${a.frota}: ` : ''}${a.aviso}`)
      .join('\n');
    porCliente.push([
      txt(g.nome, { fontWeight: 'bold', ...zebra }),
      txt(situacao.t, { ...situacao.s, wrap: true }),
      txt(maquinas, { wrap: true, ...zebra }),
      reais(g.pend.length ? g.total : 0, zebra),
      reais(g.frete || null, zebra),
      reais(g.pend.length ? g.total + g.frete : 0, { fontWeight: 'bold', ...zebra }),
      txt(avisos, { wrap: true, ...zebra }),
      txt(c?.cnpj, zebra),
      txt(c && regraDoCliente(c) ? descreverRegra(regraDoCliente(c)) : 'sem data definida', zebra),
      txt(c?.para.join('; '), { wrap: true, ...zebra }),
      txt(null, { backgroundColor: '#FFFBEA' }),
    ]);
  });

  // ---------- Por máquina ----------
  const porMaquina: Linha[] = [
    [
      'Cliente',
      'Máquina',
      'Situação no mês',
      'De',
      'Até',
      'Dias (de 30)',
      'Valor mensal',
      'Sugestão',
      'A cobrar',
      'Proporcional?',
      'Frete do mês',
      'Frete a cobrar',
      'Conferência de frotas',
      'Fatura',
      'Avisos',
    ].map(cab),
  ];
  const ordenadas = [...e.linhas].sort((a, b) => a.clienteNome.localeCompare(b.clienteNome) || a.frota.localeCompare(b.frota, 'pt-BR', { numeric: true }) || a.de.localeCompare(b.de));
  for (const l of ordenadas) {
    const aj = e.ajustes.get(l.chave);
    const m = e.conferencia?.find((x) => x.clienteId === l.clienteId && x.frota === l.frota);
    const conf = !e.conferencia
      ? txt('—')
      : !m
        ? txt('Não conferida', { color: COR.laranja })
        : m.status === 'alterado'
          ? txt(`Correção: ${m.observacao || '—'} (${m.usuario})`, { color: COR.vermelho, wrap: true })
          : m.valor !== l.valorMensal
            ? txt(`Valor mudou depois (conferido ${brl(m.valor)})`, { color: COR.laranja, wrap: true })
            : txt(`✓ Correta (${m.usuario})`, { color: COR.verde });
    const avs = (avisosPorLinha.get(l.chave) ?? []).filter((a) => l.estado !== 'faturado' || a.gravidade === 'atencao');
    porMaquina.push([
      txt(l.clienteNome),
      txt(ft(l), { fontWeight: 'bold' }),
      txt(situacaoMes(l) + (l.eventos.length ? ` · ${l.eventos.map((x) => x.texto).join(' · ')}` : ''), {
        wrap: true,
        ...(l.tipo === 'mes' ? {} : { color: l.tipo === 'entrou' ? COR.azul : COR.laranja, fontWeight: 'bold' as const }),
      }),
      data(l.de),
      data(l.ate),
      num(l.dias, { align: 'center' }),
      reais(l.valorMensal || null),
      reais(l.sugerido),
      reais(valorDe(l), { fontWeight: 'bold', ...(aj?.valor != null ? { backgroundColor: COR.azulFundo } : {}) }),
      txt(l.proporcional ? 'Sim' : 'Não', l.proporcional ? { color: COR.laranja, fontWeight: 'bold', align: 'center' } : { color: COR.cinza, align: 'center' }),
      txt(l.fretes.map(textoFrete).join('\n'), { wrap: true }),
      reais(freteCliente(l) || null),
      conf,
      txt(estadoFatura(l), l.estado === 'faturado' ? { color: COR.verde } : l.estado === 'devolvido' ? { color: COR.vermelho, fontWeight: 'bold' } : { fontWeight: 'bold' }),
      txt(avs.map((a) => `${a.gravidade === 'atencao' ? '🔴' : a.gravidade === 'conferir' ? '🟡' : '🔵'} ${a.aviso}`).join('\n'), { wrap: true }),
    ]);
  }

  // ---------- Avisos ----------
  const avisosOrd = [...todosAvisos]
    .filter((a) => {
      const l = e.linhas.find((x) => x.clienteId === a.clienteId && ft(x) === a.frota);
      return !l || l.estado !== 'faturado' || a.gravidade === 'atencao';
    })
    .sort((a, b) => ORDEM_GRAV[a.gravidade] - ORDEM_GRAV[b.gravidade] || a.cliente.localeCompare(b.cliente) || a.frota.localeCompare(b.frota, 'pt-BR', { numeric: true }));
  const avisos: Linha[] = [['Prioridade', 'Cliente', 'Máquina', 'Aviso', 'O que fazer', '✓ Resolvido'].map(cab)];
  for (const a of avisosOrd)
    avisos.push([txt(ROTULO_GRAV[a.gravidade], ESTILO_GRAV[a.gravidade]), txt(a.cliente, { fontWeight: 'bold' }), txt(a.frota), txt(a.aviso, { wrap: true }), txt(a.fazer, { wrap: true }), txt(null, { backgroundColor: '#FFFBEA' })]);
  if (avisosOrd.length === 0) avisos.push([txt('Nenhum aviso: tudo pronto para emitir.', { color: COR.verde, fontWeight: 'bold' }), txt(null), txt(null), txt(null), txt(null), txt(null)]);

  // ---------- Resumo ----------
  const pendentes = lista.filter((g) => g.pend.length);
  const totalLoc = pendentes.reduce((s, g) => s + g.total, 0);
  const totalFrete = pendentes.reduce((s, g) => s + g.frete, 0);
  const prontos = pendentes.filter((g) => peso(g) === 2).length;
  const nConf = e.conferencia ? e.linhas.filter((l) => e.conferencia!.some((m) => m.clienteId === l.clienteId && m.frota === l.frota)).length : null;
  const [ha, hm, hd] = e.hoje.split('-');
  const linha2 = (rot: string, v: Celula, extra: Partial<Celula> = {}): Linha => [txt(rot, extra), v];
  const resumo: Linha[] = [
    [txt(`Faturamento de ${referenciaPorExtenso(e.mes)}`, { fontWeight: 'bold', fontSize: 16 }), txt(null)],
    [txt(`Lucminas Empilhadeiras · gerado em ${hd}/${hm}/${ha}`, { color: COR.cinza }), txt(null)],
    [txt(null), txt(null)],
    [cab('Para emitir'), cab('')],
    linha2('Clientes a faturar', num(pendentes.length, { fontWeight: 'bold' })),
    linha2('🟢 Prontos para emitir (sem aviso)', num(prontos), { color: COR.verde }),
    linha2('🟡 Com algo a conferir', num(pendentes.filter((g) => peso(g) === 1).length), { color: COR.laranja }),
    linha2('🔴 Com algo a resolver antes', num(pendentes.filter((g) => peso(g) === 0).length), { color: COR.vermelho }),
    linha2('Valor das locações a faturar', reais(totalLoc)),
    linha2('Frete a cobrar dos clientes', reais(totalFrete)),
    linha2('Total a faturar', reais(totalLoc + totalFrete, { fontWeight: 'bold', backgroundColor: '#FFF6CC' }), { fontWeight: 'bold' }),
    linha2('Clientes já faturados no mês', num(lista.length - pendentes.length)),
    linha2('Conferência de frotas', nConf === null ? txt('não carregada') : txt(`${nConf} de ${e.linhas.length} locações conferidas`)),
    [txt(null), txt(null)],
    [cab('Como usar'), cab('')],
    [txt('1. Comece pela aba "Avisos": resolva os 🔴 e confira os 🟡.', { wrap: true }), txt(null)],
    [txt('2. Na aba "Por cliente", emita na ordem da lista e anote o nº da fatura na última coluna.', { wrap: true }), txt(null)],
    [txt('3. A aba "Por máquina" tem o detalhe de cada locação (período, proporcional, frete, conferência).', { wrap: true }), txt(null)],
    [txt(null), txt(null)],
    [cab('Como o valor é calculado'), cab('')],
    [txt('Proporcional sobre 30 dias (mês comercial). O último dia do mês conta como dia 30; mês inteiro = valor cheio.', { wrap: true }), txt(null)],
    [txt('Devolução: cobra até o dia informado na devolução. Entrada: cobra desde o dia da locação.', { wrap: true }), txt(null)],
    [txt('Troca com valor novo ou reajuste no meio do mês: valor em trechos.', { wrap: true }), txt(null)],
    [txt('"A cobrar" em azul = valor corrigido pelo financeiro no sistema.', { wrap: true }), txt(null)],
    [txt('Frete: entra no mês em que a máquina foi levada ou buscada; só o que é por conta do cliente soma no total.', { wrap: true }), txt(null)],
  ];

  return {
    dados: [resumo, avisos, porCliente, porMaquina],
    sheets: ['Resumo', 'Avisos', 'Por cliente', 'Por máquina'],
    columns: [
      [{ width: 70 }, { width: 22 }],
      [{ width: 18 }, { width: 24 }, { width: 14 }, { width: 60 }, { width: 44 }, { width: 14 }],
      [{ width: 26 }, { width: 22 }, { width: 52 }, { width: 15 }, { width: 13 }, { width: 15 }, { width: 60 }, { width: 20 }, { width: 26 }, { width: 34 }, { width: 22 }],
      [{ width: 24 }, { width: 13 }, { width: 30 }, { width: 11 }, { width: 11 }, { width: 8 }, { width: 13 }, { width: 13 }, { width: 13 }, { width: 11 }, { width: 34 }, { width: 12 }, { width: 30 }, { width: 16 }, { width: 60 }],
    ],
    resumo: { pendentes: pendentes.length, prontos, avisos: avisosOrd.length, total: totalLoc + totalFrete },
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
