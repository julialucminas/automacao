import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { useEstado } from '../state';
import { api, type OkFaturamento } from '../api';
import type { AjusteFaturamento, Cliente, Conferencia, Faturamento } from '../types';
import { cobrancaDaLinha, montarFaturamentoEmissao, type LinhaFaturamento } from '../lib/relacaoFaturamento';
import { formatarReais } from '../lib/dinheiro';
import { diasNoMes } from '../lib/calendario';
import { CicloCobranca, EditarPeriodo } from './ModoFaturamento';
import { Chip } from './ui';

/*
 * Faturamento por mês de EMISSÃO, dentro da Relação das locações ("Por cliente").
 * Cada empresa: o que cobrar na fatura deste mês (período, proporcional, frete, total), os avisos e
 * as observações do Júnior na conferência (💬), correção de período/valor e "✓ Ok, próxima".
 */

const dm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const mesMais = (am: string, n: number) => {
  const d = new Date(Date.UTC(Number(am.slice(0, 4)), Number(am.slice(5, 7)) - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};
const fimDoMes = (am: string) => `${am}-${String(diasNoMes(Number(am.slice(0, 4)), Number(am.slice(5, 7)))).padStart(2, '0')}`;
export const freteCliente = (l: LinhaFaturamento) => l.fretes.reduce((t, f) => t + (f.quem === 'cliente' ? (f.valor ?? 0) : 0), 0);

export type FaturamentoEmissao = ReturnType<typeof useFaturamentoEmissao>;

/** Dados do faturamento do mês de emissão (linhas, correções, conferência do Júnior e oks). */
export function useFaturamentoEmissao(mes: string, ativo: boolean) {
  const { clientes, movimentacoes, envios, avisar } = useEstado();
  const anterior = mesMais(mes, -1);
  const [faturamentos, setFaturamentos] = useState<Faturamento[]>([]);
  const [ajustes, setAjustes] = useState<Map<string, AjusteFaturamento>>(new Map());
  const [marcas, setMarcas] = useState<Conferencia[]>([]);
  const [oks, setOks] = useState<Map<string, OkFaturamento>>(new Map());

  useEffect(() => {
    if (!ativo) return;
    api.listarFaturamentos(`${anterior}-01`, fimDoMes(mesMais(mes, 2))).then(setFaturamentos, () => setFaturamentos([]));
  }, [ativo, mes, anterior, envios.length]);
  const recarregar = useCallback(() => {
    if (!ativo) return;
    Promise.all([api.listarAjustesFaturamento(anterior), api.listarAjustesFaturamento(mes)]).then(
      ([a, b]) => setAjustes(new Map([...a, ...b].map((x) => [`${x.mes}|${x.chave}`, x]))),
      () => setAjustes(new Map()),
    );
    Promise.all([api.listarConferencia(anterior), api.listarConferencia(mes)]).then(
      ([a, b]) => setMarcas([...a, ...b]),
      () => setMarcas([]),
    );
    api.listarOkFaturamento(mes).then(
      (l) => setOks(new Map(l.map((o) => [o.clienteId, o]))),
      () => setOks(new Map()),
    );
  }, [ativo, mes, anterior]);
  useEffect(recarregar, [recarregar]);

  const linhas = useMemo(() => (ativo ? montarFaturamentoEmissao(mes, clientes, movimentacoes, envios, faturamentos) : []), [ativo, mes, clientes, movimentacoes, envios, faturamentos]);
  const porCliente = useMemo(() => {
    const m = new Map<string, LinhaFaturamento[]>();
    for (const l of linhas) m.set(l.clienteId, [...(m.get(l.clienteId) ?? []), l]);
    return m;
  }, [linhas]);

  const ajusteDe = (l: LinhaFaturamento) => ajustes.get(`${l.referencia}|${l.chave}`);
  const marcaDe = (l: LinhaFaturamento) => marcas.find((x) => x.referencia === l.referencia && x.clienteId === l.clienteId && x.frota === l.frota);
  /** observação do Júnior na conferência (correção apontada) */
  const observacaoDe = (l: LinhaFaturamento) => {
    const m = marcaDe(l);
    return m && (m.status === 'alterado' || m.observacao) ? m : null;
  };
  const corrigida = (l: LinhaFaturamento) => {
    const c = cobrancaDaLinha(l, ajusteDe(l));
    return c.periodoCorrigido || c.valorCorrigido || marcaDe(l)?.status === 'alterado';
  };

  const salvarAjuste = async (l: LinhaFaturamento, valor: number | null, obs: string, periodo: { de: string | null; ate: string | null }) => {
    const { ajuste } = await api.salvarAjusteFaturamento(l.referencia, l.chave, valor, obs, periodo);
    setAjustes((m) => {
      const n = new Map(m);
      if (ajuste) n.set(`${l.referencia}|${l.chave}`, ajuste);
      else n.delete(`${l.referencia}|${l.chave}`);
      return n;
    });
    avisar(`${l.clienteNome} FT${l.frota}: ${ajuste ? 'correção salva' : 'voltou para o que o sistema calculou'}.`);
  };
  const marcarOk = async (clienteId: string, ok: boolean) => {
    const l = await api.marcarOkFaturamento(mes, clienteId, ok);
    const novos = new Map(l.map((o) => [o.clienteId, o]));
    setOks(novos);
    return novos;
  };

  return {
    mes,
    linhas,
    porCliente,
    ajusteDe,
    marcaDe,
    observacaoDe,
    corrigida,
    oks,
    salvarAjuste,
    marcarOk,
    recarregar,
  };
}

/** avisos do que olhar antes de faturar a empresa */
export function avisosFatura(ls: LinhaFaturamento[], fe: FaturamentoEmissao, cliente: Cliente | undefined): string[] {
  const a: string[] = [];
  for (const l of ls) {
    if (l.estado === 'faturado') continue;
    if (!l.valorMensal) a.push(`FT${l.frota} sem valor mensal`);
    if (!fe.marcaDe(l)) a.push(`FT${l.frota} ainda não conferida pela operação`);
    for (const f of l.fretes) if (f.quem === 'cliente' && !f.valor) a.push(`FT${l.frota}: frete do cliente sem valor`);
  }
  if (cliente && !cliente.para.length) a.push('Empresa sem e-mail');
  return a;
}

/** Balãozinho com a observação do Júnior na conferência. */
export function BalaoJunior({ m, comTexto }: { m: Conferencia; comTexto?: boolean }) {
  const texto = `${m.status === 'alterado' ? 'Correção apontada' : 'Observação'} na conferência por ${m.usuario || '—'}: ${m.observacao || 'sem detalhe'}`;
  return (
    <span title={texto} className="inline-flex items-center gap-1 rounded-full bg-[#FDE2DF] px-2 py-0.5 text-[11.5px] font-semibold text-bad-strong">
      💬
      {comTexto ? <span className="font-normal">{m.observacao || 'correção'}</span> : null}
    </span>
  );
}

/** Faixa do faturamento dentro do cartão do cliente (resumo; abre o detalhe). */
export function FaturaDoCliente({
  cliente,
  ls,
  fe,
  aberto,
  alternar,
  okProxima,
  edita,
}: {
  cliente: Cliente | undefined;
  ls: LinhaFaturamento[];
  fe: FaturamentoEmissao;
  aberto: boolean;
  alternar: () => void;
  okProxima: () => void;
  edita: boolean;
}) {
  const { avisar } = useEstado();
  const [editando, setEditando] = useState<string | null>(null);
  const pend = ls.filter((l) => l.estado !== 'faturado');
  const total = pend.reduce((t, l) => t + cobrancaDaLinha(l, fe.ajusteDe(l)).valor + freteCliente(l), 0);
  const ok = cliente ? fe.oks.get(cliente.id) : undefined;
  const avisos = avisosFatura(ls, fe, cliente);
  const obs = ls.map((l) => fe.observacaoDe(l)).filter((m): m is Conferencia => !!m);
  const jan = ls[0].janela;
  const k = cliente?.cadastro ?? {};

  return (
    <div className={`mt-3 rounded-lg border ${ok ? 'border-ok/40 bg-ok-soft/30' : 'border-line bg-[#F8F7F3]'}`}>
      <button type="button" onClick={alternar} aria-expanded={aberto} className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-left text-[13px]">
        <span className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold ${ok ? 'bg-ok text-white' : 'border border-line-strong text-ink-3'}`}>{ok ? '✓' : ''}</span>
        <span className="font-semibold">Fatura</span>
        <span className="text-ink-2">
          {jan.ciclo > 1 ? `ciclo dia ${jan.ciclo}: ` : ''}
          {dm(jan.de)} a {dm(jan.ate)}
        </span>
        {obs.map((m) => (
          <BalaoJunior key={m.frota} m={m} />
        ))}
        {avisos.length > 0 && !ok && (
          <Chip tom="warn">
            {avisos.length} aviso{avisos.length > 1 ? 's' : ''}
          </Chip>
        )}
        {!pend.length && <Chip tom="ok">já faturada</Chip>}
        <span className="ml-auto font-mono font-bold">{formatarReais(total)}</span>
        {ok && <span className="text-[11.5px] text-ok">ok de {ok.por || '—'}</span>}
        <span className="text-ink-3">{aberto ? '▲' : '▼'}</span>
      </button>

      {aberto && (
        <div className="flex flex-col gap-2.5 border-t border-line bg-white px-3 pb-3 pt-2.5">
          <div className="flex flex-wrap gap-x-5 gap-y-1 text-[13px]">
            {k.razaoSocial && <span>{k.razaoSocial}</span>}
            <span>
              <span className="text-ink-3">CNPJ</span> {cliente?.cnpj || '—'}
            </span>
            <span>
              <span className="text-ink-3">Prazo</span> {cliente?.prazoPagamento || k.condPagamento || '—'}
            </span>
          </div>
          <CicloCobranca cliente={cliente} janela={jan} />
          {obs.length > 0 && (
            <ul className="rounded-lg bg-[#FDE2DF] px-3 py-2 text-[13px] text-bad-strong">
              {obs.map((m) => (
                <li key={m.frota}>
                  💬 <b>FT{m.frota}</b> — {m.status === 'alterado' ? 'correção' : 'observação'} do {m.usuario || 'Júnior'}: {m.observacao || 'sem detalhe'}
                </li>
              ))}
            </ul>
          )}
          {avisos.length > 0 && (
            <ul className="rounded-lg bg-warn-soft px-3 py-2 text-[13px] text-warn-strong">
              {avisos.map((a) => (
                <li key={a}>⚠ {a}</li>
              ))}
            </ul>
          )}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[600px] text-[13.5px]">
              <thead>
                <tr className="border-b border-line text-left text-[12px] text-ink-3">
                  <th className="py-1.5 pr-3 font-semibold">Máquina</th>
                  <th className="py-1.5 pr-3 font-semibold">Período a cobrar</th>
                  <th className="py-1.5 pr-3 text-right font-semibold">Valor</th>
                  <th className="py-1.5 font-semibold">Situação</th>
                </tr>
              </thead>
              <tbody>
                {ls.map((l) => {
                  const aj = fe.ajusteDe(l);
                  const cob = cobrancaDaLinha(l, aj);
                  const m = fe.marcaDe(l);
                  const corr = cob.periodoCorrigido || cob.valorCorrigido;
                  return (
                    <Fragment key={l.referencia + l.chave}>
                      <tr className={`border-b border-line-soft align-top ${l.estado === 'faturado' ? 'opacity-50' : ''}`}>
                        <td className="py-2 pr-3 font-mono font-semibold">FT{l.frotas.join(' → FT')}</td>
                        <td className="py-2 pr-3">
                          <span className={cob.periodoCorrigido ? 'rounded bg-[#FFE699] px-1' : ''}>
                            {dm(cob.de)} a {dm(cob.ate)}
                          </span>{' '}
                          <span className="text-[12px] text-ink-3">{cob.dias >= 30 ? 'mês inteiro' : `${cob.dias}/30 de ${formatarReais(l.valorMensal)}`}</span>
                          {edita && l.estado !== 'faturado' && (
                            <button type="button" className="ml-2 text-[12px] font-semibold text-info underline" onClick={() => setEditando(editando === l.chave ? null : l.chave)}>
                              ✎ alterar
                            </button>
                          )}
                        </td>
                        <td className="py-2 pr-3 text-right">
                          <span className={`font-mono font-bold ${corr ? 'rounded bg-[#FFE699] px-1' : ''}`}>{formatarReais(cob.valor)}</span>
                        </td>
                        <td className="py-2 text-[12.5px]">
                          <span className="flex flex-wrap items-center gap-1">
                            {l.tipo === 'entrou' && <b className="text-info">entrou {dm(l.de)}</b>}
                            {(l.tipo === 'devolvida' || l.tipo === 'vendida') && (
                              <b className="text-warn-strong">
                                {l.tipo === 'devolvida' ? 'devolvida' : 'vendida'} {dm(l.ate)}
                              </b>
                            )}
                            {l.eventos.map((x) => (
                              <span key={x.data + x.tipo} className="text-ink-2">
                                {x.texto}
                              </span>
                            ))}
                            {fe.observacaoDe(l) && <BalaoJunior m={fe.observacaoDe(l)!} comTexto />}
                            {l.estado === 'faturado' ? <Chip tom="ok">já faturada</Chip> : m?.status === 'ok' ? <Chip tom="ok">✓ conferida</Chip> : null}
                            {aj?.obs && <span className="italic text-ink-2">“{aj.obs}”</span>}
                          </span>
                        </td>
                      </tr>
                      {editando === l.chave && (
                        <tr>
                          <td colSpan={4}>
                            <EditarPeriodo
                              mes={l.referencia}
                              l={l}
                              aj={aj}
                              fechar={() => setEditando(null)}
                              salvar={async (v, o, p) => {
                                try {
                                  await fe.salvarAjuste(l, v, o, p);
                                  setEditando(null);
                                } catch (err) {
                                  avisar(err instanceof Error ? err.message : 'Não foi possível salvar.', 'bad');
                                }
                              }}
                            />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
                {pend.flatMap((l) =>
                  l.fretes
                    .filter((f) => f.quem === 'cliente')
                    .map((f) => (
                      <tr key={l.chave + f.tipo + f.data} className="border-b border-line-soft">
                        <td className="py-2 pr-3 text-ink-2">Frete</td>
                        <td className="py-2 pr-3 text-ink-2">
                          {f.tipo} {dm(f.data)} (FT{l.frota})
                        </td>
                        <td className="py-2 pr-3 text-right font-mono font-bold">{f.valor ? formatarReais(f.valor) : 'sem valor'}</td>
                        <td />
                      </tr>
                    )),
                )}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={2} className="pt-2 text-right text-[13px] font-semibold">
                    Total a faturar
                  </td>
                  <td className="pt-2 pr-3 text-right font-mono text-[15px] font-bold">{formatarReais(total)}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
          {edita && cliente && (
            <div className="flex justify-end gap-2">
              {ok ? (
                <button type="button" className="btn-secondary btn-sm" onClick={() => void fe.marcarOk(cliente.id, false).catch((e) => avisar(e instanceof Error ? e.message : 'Erro', 'bad'))}>
                  Desfazer ok
                </button>
              ) : (
                <button type="button" className="btn bg-ok px-5 text-white hover:opacity-90" onClick={okProxima}>
                  ✓ Ok, próxima
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
