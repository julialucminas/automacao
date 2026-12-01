/*
 * Relação de faturamento do mês: o que cobrar de cada cliente, locação por locação.
 *
 * Diferente da Relação das locações (onde cada máquina está AGORA), aqui entra tudo o que esteve
 * em algum cliente em algum momento do mês:
 * - locações que seguem no cliente (mês inteiro, ou desde o dia em que entraram);
 * - devolvidas e vendidas no mês (cobra até o dia da devolução informado);
 * - trocas e reajustes no meio do mês viram trechos com valores diferentes.
 *
 * Valor sugerido: proporcional sobre 30 dias (mês comercial). O último dia do mês conta como dia 30;
 * o mês inteiro dá sempre o valor cheio. A Angelise confere e corrige (o ajuste fica salvo).
 *
 * Situação da fatura:
 * - a fatura é emitida DEPOIS do período (ex.: fatura de 03/12 cobra novembro): a linha está faturada quando sai
 *   uma fatura do cliente com data a partir do fim do período cobrado, até 25 dias depois do fim do período do mês;
 * - devolvida/vendida: "a faturar" desde a devolução, até sair uma fatura do cliente com data na devolução ou depois.
 */
import type { Cliente, Envio, Faturamento, Frota, Movimentacao } from '../types';
import type { EstadoFatura } from './faturado';
import { diasNoMes } from './calendario';

export type TipoLinha = 'mes' | 'entrou' | 'devolvida' | 'vendida';
export type Trecho = { de: string; ate: string; dias: number; valor: number; cobrar: number };
export type Evento = { data: string; tipo: 'troca' | 'reajuste'; texto: string };
/** frete de uma ida/volta da máquina que aconteceu no mês (cobra no mês em que a máquina foi levada ou buscada) */
export type FreteMes = { tipo: 'entrega' | 'retirada' | 'troca'; data: string; quem: 'cliente' | 'lucminas'; valor: number | null };

export type LinhaFaturamento = {
  chave: string;
  clienteId: string;
  clienteNome: string;
  /** máquina no fim do período (na troca, a que entrou) */
  frota: string;
  /** frotas que passaram por esta locação no mês, em ordem (troca: FT12 → FT33) */
  frotas: string[];
  tipo: TipoLinha;
  modalidade: '' | 'contrato' | 'esporadico';
  /** período cobrado dentro do mês */
  de: string;
  ate: string;
  dias: number;
  /** valor mensal no fim do período */
  valorMensal: number;
  trechos: Trecho[];
  eventos: Evento[];
  sugerido: number;
  /** não é o mês cheio de um valor só (entrou/saiu no meio, troca com valor novo, reajuste) */
  proporcional: boolean;
  fretes: FreteMes[];
  /** período de cobrança do cliente neste mês (mês fechado ou ciclo "dia D") */
  janela: { de: string; ate: string; ciclo: number };
  /** mês de referência (uso) desta linha — é a chave das correções e da conferência */
  referencia: string;
  /** sem movimentação de locação: começou antes do sistema/mês, conta desde o dia 1 */
  inicioIncerto: boolean;
  estado: EstadoFatura;
  /** data da fatura que cobriu (se faturado) */
  faturadoEm: string | null;
};

const ultimoDia = (mes: string) => `${mes}-${String(diasNoMes(Number(mes.slice(0, 4)), Number(mes.slice(5, 7)))).padStart(2, '0')}`;
/** dia no mês comercial de 30 dias (o último dia do mês é o 30) */
function dia30(iso: string): number {
  if (iso === ultimoDia(iso.slice(0, 7))) return 30;
  return Math.min(Number(iso.slice(8, 10)), 30);
}
/** posição da data num calendário comercial (todo mês com 30 dias) */
const pos30 = (iso: string) => Number(iso.slice(0, 4)) * 360 + (Number(iso.slice(5, 7)) - 1) * 30 + dia30(iso);
/** dias cobrados entre duas datas, contando as duas pontas, sobre 30 (vale também para ciclo que atravessa o mês) */
export function dias30(de: string, ate: string): number {
  return Math.max(0, pos30(ate) - pos30(de) + 1);
}

/** dia em que começa o ciclo de cobrança do cliente (1 = mês fechado, do dia 1 ao último dia) */
export function cicloDoCliente(c: { cadastro?: { cicloDia?: string } } | undefined): number {
  const n = Number(c?.cadastro?.cicloDia);
  return Number.isInteger(n) && n >= 2 && n <= 28 ? n : 1;
}

/**
 * Período de cobrança do mês de referência: mês fechado (dia 1 ao último) ou, com ciclo no dia D,
 * o ciclo que TERMINA no mês (ex.: dia 17 em nov/2026 = 17/10/2026 a 16/11/2026), já fechado na conferência.
 */
export function janelaDoMes(mes: string, ciclo: number): { de: string; ate: string } {
  if (ciclo <= 1) return { de: `${mes}-01`, ate: ultimoDia(mes) };
  const d = new Date(Date.UTC(Number(mes.slice(0, 4)), Number(mes.slice(5, 7)) - 2, 1));
  const anterior = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  const dd = String(ciclo).padStart(2, '0');
  return { de: `${anterior}-${dd}`, ate: diaAnteriorIso(`${mes}-${dd}`) };
}
function diaAnteriorIso(iso: string) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}
const diaAnterior = (iso: string) => {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
};
const proporcional = (valor: number, dias: number) => (dias >= 30 ? valor : Math.round((valor * dias) / 30));
const ft = (n: string) => `FT${n}`;
const brl = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

/** Divide o período em trechos pelos eventos que mudam o valor (troca com valor novo, reajuste). */
function montarTrechos(de: string, ate: string, valorInicial: number, mudancas: { data: string; valor: number }[]): Trecho[] {
  const t: Trecho[] = [];
  let ini = de;
  let v = valorInicial;
  for (const m of [...mudancas].sort((a, b) => a.data.localeCompare(b.data))) {
    if (m.data > ate) break;
    if (m.data > ini) {
      const fim = diaAnterior(m.data);
      const d = dias30(ini, fim);
      t.push({ de: ini, ate: fim, dias: d, valor: v, cobrar: proporcional(v, d) });
      ini = m.data;
    }
    v = m.valor;
  }
  const d = dias30(ini, ate);
  t.push({ de: ini, ate, dias: d, valor: v, cobrar: proporcional(v, d) });
  return t.filter((x) => x.dias > 0);
}

/**
 * Volta nas movimentações para achar quando a locação desta máquina começou no cliente,
 * atravessando trocas (FT33 entrou no lugar da FT12, que tinha sido locada em tal dia).
 */
function historico(movs: Movimentacao[], frota: string, clienteId: string, ate: string) {
  const trocas: Movimentacao[] = [];
  const frotas = [frota];
  let atual = frota;
  const ordenadas = movs.filter((m) => m.dados.data <= ate).sort((a, b) => b.dados.data.localeCompare(a.dados.data) || b.criadaEm.localeCompare(a.criadaEm));
  for (const m of ordenadas) {
    if (m.tipo === 'locacao' && m.frota === atual && m.clienteId === clienteId) return { inicio: m.dados.data, trocas, frotas, locacao: m as Movimentacao | null };
    if (m.tipo === 'troca' && m.frotaNova === atual && m.clienteId === clienteId) {
      trocas.push(m);
      atual = m.frota;
      frotas.unshift(atual);
    }
    // a máquina saiu deste cliente antes: daqui para trás é outra locação
    if ((m.tipo === 'devolucao' || m.tipo === 'venda') && m.frota === atual && m.dados.data < ate) break;
  }
  return { inicio: null as string | null, trocas, frotas, locacao: null as Movimentacao | null };
}

/** Cliente de quem a máquina saiu numa venda (a movimentação de venda guarda o comprador). */
function clienteDaVenda(movs: Movimentacao[], m: Movimentacao): string | null {
  const antes = movs
    .filter((x) => x.dados.data <= m.dados.data && ((x.tipo === 'locacao' && x.frota === m.frota) || (x.tipo === 'troca' && x.frotaNova === m.frota)))
    .sort((a, b) => b.dados.data.localeCompare(a.dados.data));
  return antes[0]?.clienteId ?? m.clienteId;
}

export function montarFaturamento(
  mes: string,
  clientes: Cliente[],
  movimentacoes: Movimentacao[],
  envios: Envio[],
  faturamentos: Faturamento[],
): LinhaFaturamento[] {
  // cada ciclo de cobrança (mês fechado ou "dia D") tem a sua janela; o cliente sem cadastro (excluído) fica no mês fechado
  const porIdGeral = new Map(clientes.map((c) => [c.id, c]));
  const cicloDe = (id: string) => cicloDoCliente(porIdGeral.get(id));
  const ciclos = [...new Set([1, ...clientes.map((c) => cicloDoCliente(c))])];
  return ciclos
    .flatMap((ciclo) => linhasDaJanela(janelaDoMes(mes, ciclo), ciclo, (id) => cicloDe(id) === ciclo, clientes, movimentacoes, envios, faturamentos))
    .map((l) => ({ ...l, referencia: mes }))
    .sort((a, b) => a.clienteNome.localeCompare(b.clienteNome) || a.de.localeCompare(b.de) || a.frota.localeCompare(b.frota, 'pt-BR', { numeric: true }));
}

function linhasDaJanela(
  janela: { de: string; ate: string },
  ciclo: number,
  doCiclo: (clienteId: string) => boolean,
  clientes: Cliente[],
  movimentacoes: Movimentacao[],
  envios: Envio[],
  faturamentos: Faturamento[],
): LinhaFaturamento[] {
  const S = janela.de;
  const E = janela.ate;
  const movs = movimentacoes.filter((m) => m.status === 'aprovada');
  const noMes = (d: string) => d >= S && d <= E;
  const porId = new Map(clientes.map((c) => [c.id, c]));

  // datas de fatura de cada cliente (qualquer mês), para saber se a devolução já foi cobrada
  const faturasDe = (clienteId: string) =>
    [
      ...envios.filter((e) => e.clienteId === clienteId && e.status !== 'falhou').map((e) => ({ data: e.enviadoEm.slice(0, 10), voltou: e.status === 'devolvido' })),
      ...faturamentos.filter((f) => f.clienteId === clienteId).map((f) => ({ data: f.data, voltou: false })),
    ].sort((a, b) => a.data.localeCompare(b.data));

  // fatura que cobre este período: emitida a partir do fim da linha e até 25 dias depois do fim do período do mês
  // (uma fatura emitida no começo do mês cobra o mês anterior; a seguinte já é do próximo período)
  const limite = (() => {
    const d = new Date(E + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + 25);
    return d.toISOString().slice(0, 10);
  })();
  const estadoDoPeriodo = (clienteId: string, ateLinha: string): { estado: EstadoFatura; faturadoEm: string | null } => {
    const depois = faturasDe(clienteId).filter((f) => f.data >= ateLinha && f.data <= limite);
    const ok = depois.find((f) => !f.voltou);
    return ok ? { estado: 'faturado', faturadoEm: ok.data } : depois.length ? { estado: 'devolvido', faturadoEm: depois[0].data } : { estado: 'pendente', faturadoEm: null };
  };

  const reajustes = (clienteId: string, frotas: string[], de: string, ate: string) =>
    movs
      .filter((m) => m.tipo === 'reajuste' && m.clienteId === clienteId && m.dados.data > de && m.dados.data <= ate)
      .flatMap((m) =>
        (m.dados.itens ?? [])
          .filter((i) => frotas.includes(i.frota))
          .map((i) => ({ data: m.dados.data, antes: i.antes ?? null, depois: i.novo, frota: i.frota })),
      );

  const linhas: LinhaFaturamento[] = [];

  const montar = (o: {
    c: Cliente | undefined;
    clienteId: string;
    clienteNome: string;
    frota: string;
    tipo: TipoLinha;
    modalidade: Frota['modalidade'];
    inicio: string | null;
    ate: string;
    valorFinal: number;
    hist: ReturnType<typeof historico>;
    estado: { estado: EstadoFatura; faturadoEm: string | null };
    /** devolução/venda que encerrou a locação (para o frete de retirada) */
    saida?: Movimentacao;
  }) => {
    const de = o.inicio && o.inicio > S ? o.inicio : S;
    if (de > o.ate) return;
    const trocasMes = o.hist.trocas.filter((t) => t.dados.data > de && t.dados.data <= o.ate);
    const reajs = reajustes(o.clienteId, o.hist.frotas, de, o.ate);
    const mudancas = [
      ...trocasMes.filter((t) => t.dados.valor != null && t.dados.valor !== t.dados.valorAnterior).map((t) => ({ data: t.dados.data, valor: t.dados.valor!, antes: t.dados.valorAnterior ?? null })),
      ...reajs.map((r) => ({ data: r.data, valor: r.depois, antes: r.antes })),
    ].sort((a, b) => a.data.localeCompare(b.data));
    // valor do começo: o "antes" da primeira mudança (senão, o valor de agora)
    const valorInicial = mudancas[0]?.antes ?? o.valorFinal;
    const trechos = montarTrechos(de, o.ate, valorInicial, mudancas);
    const eventos: Evento[] = [
      ...trocasMes.map((t) => ({
        data: t.dados.data,
        tipo: 'troca' as const,
        texto: `Troca em ${dm(t.dados.data)}: ${ft(t.frota)} → ${ft(t.frotaNova ?? '')}${t.dados.valor != null && t.dados.valor !== t.dados.valorAnterior ? ` (${brl(t.dados.valorAnterior ?? 0)} → ${brl(t.dados.valor)})` : ''}`,
      })),
      ...reajs.map((r) => ({ data: r.data, tipo: 'reajuste' as const, texto: `Reajuste em ${dm(r.data)}${r.antes != null ? `: ${brl(r.antes)} → ${brl(r.depois)}` : ''}` })),
    ].sort((a, b) => a.data.localeCompare(b.data));
    const frete = (tipo: FreteMes['tipo'], m: Movimentacao | null | undefined): FreteMes[] =>
      m && m.dados.frete && noMes(m.dados.data) ? [{ tipo, data: m.dados.data, quem: m.dados.frete, valor: m.dados.frete === 'cliente' ? (m.dados.freteValor ?? null) : null }] : [];
    const fretes = [...frete('entrega', o.hist.locacao), ...trocasMes.flatMap((t) => frete('troca', t)), ...frete('retirada', o.saida)];
    const frotasMes = trocasMes.length ? o.hist.frotas.slice(o.hist.frotas.length - trocasMes.length - 1) : [o.frota];
    linhas.push({
      chave: `${o.clienteId}|${frotasMes[0]}|${de}|${o.tipo}`,
      clienteId: o.clienteId,
      clienteNome: o.clienteNome,
      frota: o.frota,
      frotas: frotasMes,
      tipo: o.tipo,
      modalidade: o.modalidade ?? '',
      de,
      ate: o.ate,
      dias: dias30(de, o.ate),
      valorMensal: o.valorFinal,
      trechos,
      eventos,
      sugerido: trechos.reduce((s, t) => s + t.cobrar, 0),
      proporcional: trechos.length > 1 || dias30(de, o.ate) < 30,
      fretes,
      janela: { de: S, ate: E, ciclo },
      referencia: '',
      inicioIncerto: !o.inicio,
      estado: o.estado.estado,
      faturadoEm: o.estado.faturadoEm,
    });
  };

  /**
   * Como a locação estava no fim do mês, olhando um mês que já passou: o que mudou DEPOIS do mês
   * (troca, reajuste) não vale para ele. Volta a máquina e o valor para como eram no último dia.
   */
  const noFimDoMes = (clienteId: string, frota: string, valorAgora: number) => {
    let numero = frota;
    let valor = valorAgora;
    const trocaDepois = movs
      .filter((m) => m.tipo === 'troca' && m.clienteId === clienteId && m.dados.data > E)
      .sort((x, y) => x.dados.data.localeCompare(y.dados.data));
    // segue a cadeia de trocas de trás para frente até a máquina que estava no fim do mês
    for (const t of [...trocaDepois].reverse()) {
      if (t.frotaNova === numero) {
        numero = t.frota;
        if (t.dados.valorAnterior != null) valor = t.dados.valorAnterior;
      }
    }
    const reajusteDepois = movs
      .filter((m) => m.tipo === 'reajuste' && m.clienteId === clienteId && m.dados.data > E)
      .flatMap((m) => (m.dados.itens ?? []).filter((i) => i.frota === numero && i.antes != null).map((i) => ({ data: m.dados.data, antes: i.antes as number })))
      .sort((x, y) => x.data.localeCompare(y.data));
    if (reajusteDepois.length && !trocaDepois.some((t) => t.frota === numero)) valor = reajusteDepois[0].antes;
    return { numero, valor };
  };

  // 1) locações que seguem no cliente
  for (const c of clientes.filter((x) => doCiclo(x.id))) {
    for (const f of c.frotas) {
      if (f.inicio && f.inicio > E) continue;
      const fim = noFimDoMes(c.id, f.numero, f.valor);
      const hist = historico(movs, fim.numero, c.id, E);
      const inicio = f.inicio ?? hist.inicio;
      montar({
        c,
        clienteId: c.id,
        clienteNome: c.nome,
        frota: fim.numero,
        tipo: inicio && inicio > S ? 'entrou' : 'mes',
        modalidade: f.modalidade,
        inicio,
        ate: E,
        valorFinal: fim.valor,
        hist,
        estado: estadoDoPeriodo(c.id, E),
      });
    }
  }

  // 1b) mês que já passou: máquinas que estavam no cliente no fim do mês e saíram depois
  //     (devolução registrada no começo do mês seguinte não pode sumir com a locação do mês)
  for (const m of movs) {
    if ((m.tipo !== 'devolucao' && m.tipo !== 'venda') || m.dados.data <= E || m.dados.valorAnterior == null) continue;
    const clienteId = m.tipo === 'venda' ? clienteDaVenda(movs, m) : m.clienteId;
    if (!clienteId || !doCiclo(clienteId)) continue;
    const c = porId.get(clienteId);
    const completo = historico(movs, m.frota, clienteId, m.dados.data);
    if (completo.inicio && completo.inicio > E) continue; // essa locação começou depois do mês
    const fim = noFimDoMes(clienteId, m.frota, m.dados.valorAnterior);
    // já está na lista (a máquina voltou para o mesmo cliente)? então não repete
    if (linhas.some((l) => l.clienteId === clienteId && l.frota === fim.numero && l.ate === E)) continue;
    const hist = historico(movs, fim.numero, clienteId, E);
    // se a máquina saiu deste cliente antes ou durante o mês, ela já entrou como devolvida (2)
    const saiuAntes = movs.some((x) => (x.tipo === 'devolucao' || x.tipo === 'venda') && x.frota === fim.numero && x.dados.data <= E && x.dados.data >= (hist.inicio ?? '0000') && (x.clienteId === clienteId || x.tipo === 'venda'));
    if (saiuAntes) continue;
    const inicio = hist.inicio;
    const loc = hist.locacao;
    montar({
      c,
      clienteId,
      clienteNome: c?.nome ?? m.clienteNome,
      frota: fim.numero,
      tipo: inicio && inicio > S ? 'entrou' : 'mes',
      modalidade: loc?.dados.modalidade ?? '',
      inicio,
      ate: E,
      valorFinal: fim.valor,
      hist,
      estado: estadoDoPeriodo(clienteId, E),
    });
  }

  // 2) devolvidas e vendidas no mês: cobra até o dia informado
  for (const m of movs) {
    if ((m.tipo !== 'devolucao' && m.tipo !== 'venda') || !noMes(m.dados.data) || m.dados.valorAnterior == null) continue;
    const clienteId = m.tipo === 'venda' ? clienteDaVenda(movs, m) : m.clienteId;
    if (!clienteId || !doCiclo(clienteId)) continue;
    const c = porId.get(clienteId);
    const hist = historico(movs, m.frota, clienteId, m.dados.data);
    // modalidade: a da movimentação de locação que começou isto
    const loc = movs.find((x) => x.tipo === 'locacao' && x.clienteId === clienteId && x.frota === hist.frotas[0] && x.dados.data === hist.inicio);
    montar({
      c,
      clienteId,
      clienteNome: c?.nome ?? m.clienteNome,
      frota: m.frota,
      tipo: m.tipo === 'venda' ? 'vendida' : 'devolvida',
      modalidade: loc?.dados.modalidade ?? '',
      inicio: hist.inicio,
      ate: m.dados.data,
      valorFinal: m.dados.valorAnterior,
      hist,
      estado: estadoDoPeriodo(clienteId, m.dados.data),
      saida: m,
    });
  }

  return linhas.sort((a, b) => a.clienteNome.localeCompare(b.clienteNome) || a.de.localeCompare(b.de) || a.frota.localeCompare(b.frota, 'pt-BR', { numeric: true }));
}

export const ROTULO_TIPO: Record<TipoLinha, string> = { mes: 'Mês inteiro', entrou: 'Entrou', devolvida: 'Devolvida', vendida: 'Vendida' };

/** "Frete entrega 17/11: cliente R$ 400,00" */
export function textoFrete(f: FreteMes): string {
  const rot = { entrega: 'entrega', retirada: 'retirada', troca: 'troca' }[f.tipo];
  return `Frete ${rot} ${dm(f.data)}: ${f.quem === 'lucminas' ? 'por conta da Lucminas' : `cliente${f.valor ? ` ${brl(f.valor)}` : ' (sem valor)'}`}`;
}

/**
 * O que cobrar de uma linha, com a correção do financeiro: período corrigido (recalcula o proporcional sobre 30 dias)
 * e/ou valor digitado (vale por cima de tudo).
 */
export function cobrancaDaLinha(l: LinhaFaturamento, aj?: { valor: number | null; de?: string | null; ate?: string | null } | null) {
  const periodoCorrigido = !!(aj?.de && aj?.ate);
  const de = periodoCorrigido ? aj!.de! : l.de;
  const ate = periodoCorrigido ? aj!.ate! : l.ate;
  const dias = periodoCorrigido ? dias30(de, ate) : l.dias;
  const base = periodoCorrigido ? proporcional(l.valorMensal, dias) : l.sugerido;
  return { de, ate, dias, base, valor: aj?.valor ?? base, periodoCorrigido, valorCorrigido: aj?.valor != null, proporcional: periodoCorrigido ? dias < 30 : l.proporcional };
}

/** valor proporcional sobre 30 dias */
export const valorProporcional = (valor: number, dias: number) => proporcional(valor, dias);

const mesMais = (am: string, n: number) => {
  const d = new Date(Date.UTC(Number(am.slice(0, 4)), Number(am.slice(5, 7)) - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};
/**
 * O que é faturado no mês de EMISSÃO: mês fechado = o mês anterior (fatura de dezembro cobra novembro);
 * ciclo "dia D" = o ciclo que fecha no próprio mês (dia 17 em dez = 17/11 a 16/12, faturado no dia 17).
 */
export function montarFaturamentoEmissao(mes: string, clientes: Cliente[], movimentacoes: Movimentacao[], envios: Envio[], faturamentos: Faturamento[]): LinhaFaturamento[] {
  return [
    ...montarFaturamento(mesMais(mes, -1), clientes, movimentacoes, envios, faturamentos).filter((l) => l.janela.ciclo === 1),
    ...montarFaturamento(mes, clientes, movimentacoes, envios, faturamentos).filter((l) => l.janela.ciclo > 1),
  ].sort((a, b) => a.clienteNome.localeCompare(b.clienteNome) || a.de.localeCompare(b.de) || a.frota.localeCompare(b.frota, 'pt-BR', { numeric: true }));
}
