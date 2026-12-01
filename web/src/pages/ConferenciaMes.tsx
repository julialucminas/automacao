import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useEstado } from '../state';
import { janelaConferencia } from '../lib/calendario';
import { api } from '../api';
import type { Cliente, Conferencia, Frota } from '../types';
import { montarFaturamento, ROTULO_TIPO, type LinhaFaturamento } from '../lib/relacaoFaturamento';
import { dataCurta } from '../lib/calendario';
import { FretesDoMes } from '../components/FretesDoMes';
import { ModoFaturamento } from '../components/ModoFaturamento';
import { gerarExcelFaturamento } from '../lib/exportarFaturamento';
import { formatarReais, lerReais, reaisParaCampo } from '../lib/dinheiro';
import { referenciaAtual, referenciaTitulo, dataHora } from '../lib/email';
import { chaveEmpresa } from '../lib/normalizar';
import { Chip } from '../components/ui';
import { IcBusca, IcCheck } from '../components/Icones';

/**
 * Uma linha por locação do mês (mesma lista do Faturamento do mês): a máquina que passou por dois clientes
 * aparece nos dois, com período, proporcional e frete. `frota` é o cadastro de hoje no cliente (null se já saiu).
 */
type Linha = {
  cliente: Cliente;
  frota: Frota | null;
  numero: string;
  l: LinhaFaturamento;
  marca: Conferencia | null;
  situacao: 'pendente' | 'ok' | 'alterado' | 'mudou';
};
type Filtro = 'pendente' | 'ok' | 'alterado' | 'todas';

const comparaNumero = (a: string, b: string) => a.localeCompare(b, 'pt-BR', { numeric: true, sensitivity: 'base' });
const chave = (clienteId: string, frota: string) => `${clienteId}|${frota}`;

function mudarMes(ref: string, delta: number) {
  const [a, m] = ref.split('-').map(Number);
  const d = new Date(Date.UTC(a, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function ConferenciaMes() {
  const { clientes, propostas, pode, proporCliente, salvarCliente, avisar, config, usuario, movimentacoes, envios } = useEstado();
  const ehFinanceiro = pode('clientes', 2);
  // só abre no fim do mês (dia X até o dia Y do mês seguinte); o administrador entra sempre
  const janela = janelaConferencia(config);
  const admin = usuario?.perfil === 'admin';
  const aguardando = new Set(propostas.filter((p) => p.status === 'pendente' && p.clienteId).map((p) => p.clienteId));
  const [ref, setRef] = useState(janela.aberta ? janela.referencia : referenciaAtual());
  const confere = pode('conferencia', 2) && (admin || (janela.aberta && ref === janela.referencia));
  const [marcas, setMarcas] = useState<Conferencia[] | null>(null);
  const [erro, setErro] = useState('');
  const [filtro, setFiltro] = useState<Filtro>('pendente');
  const [busca, setBusca] = useState('');
  // modo faturamento: para quem emite as faturas (uma fatura por empresa); lembra a escolha neste navegador
  const verFaturamento = pode('envio', 1) || admin;
  const [modo, setModo] = useState<'lista' | 'faturamento'>(() => {
    try {
      return localStorage.getItem('conferencia:modo') === 'faturamento' ? 'faturamento' : 'lista';
    } catch {
      return 'lista';
    }
  });
  const mudarModo = (v: 'lista' | 'faturamento') => {
    setModo(v);
    try {
      localStorage.setItem('conferencia:modo', v);
    } catch {
      /* sem armazenamento: só não lembra */
    }
  };
  const [editando, setEditando] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    try {
      setMarcas(await api.listarConferencia(ref));
      setErro('');
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível carregar.');
    }
  }, [ref]);
  useEffect(() => {
    setMarcas(null);
    carregar();
  }, [carregar]);

  const linhas: Linha[] = useMemo(() => {
    const porChave = new Map((marcas ?? []).map((m) => [chave(m.clienteId, m.frota), m]));
    const porId = new Map(clientes.map((c) => [c.id, c]));
    return montarFaturamento(ref, clientes, movimentacoes, envios, [])
      .filter((l) => porId.has(l.clienteId) && (porId.get(l.clienteId)!.ativo || l.tipo === 'devolvida' || l.tipo === 'vendida'))
      .map((l) => {
        const cliente = porId.get(l.clienteId)!;
        const frota = l.tipo === 'mes' || l.tipo === 'entrou' ? (cliente.frotas.find((f) => f.numero === l.frota) ?? null) : null;
        const marca = porChave.get(chave(l.clienteId, l.frota)) ?? null;
        // conferida como certa, mas o valor mudou depois: precisa olhar de novo
        const situacao: Linha['situacao'] = !marca ? 'pendente' : marca.status === 'alterado' ? 'alterado' : marca.valor !== l.valorMensal && marca.valor !== frota?.valor ? 'mudou' : 'ok';
        return { cliente, frota, numero: l.frota, l, marca, situacao };
      })
      .sort((a, b) => comparaNumero(a.numero, b.numero) || a.l.de.localeCompare(b.l.de) || a.cliente.nome.localeCompare(b.cliente.nome));
  }, [clientes, marcas, movimentacoes, envios, ref]);

  const conta = (s: Linha['situacao'][]) => linhas.filter((l) => s.includes(l.situacao)).length;
  const conferidas = conta(['ok', 'alterado']);
  const total = linhas.length;
  const q = chaveEmpresa(busca);
  const visiveis = linhas.filter((l) => {
    if (q && !chaveEmpresa(`${l.l.frotas.join(' ')} ${l.cliente.nome} ${l.frota?.descricao ?? ''}`).includes(q)) return false;
    if (filtro === 'pendente') return l.situacao === 'pendente' || l.situacao === 'mudou';
    if (filtro === 'ok') return l.situacao === 'ok';
    if (filtro === 'alterado') return l.situacao === 'alterado';
    return true;
  });

  const marcarOk = async (l: Linha) => {
    const k = chave(l.cliente.id, l.numero);
    setOcupado(k);
    try {
      await api.marcarConferencia(ref, { clienteId: l.cliente.id, frota: l.numero, status: 'ok' });
      await carregar();
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'Não foi possível marcar.', 'bad');
    } finally {
      setOcupado(null);
    }
  };
  const desfazer = async (l: Linha) => {
    const k = chave(l.cliente.id, l.numero);
    setOcupado(k);
    try {
      await api.desmarcarConferencia(ref, l.cliente.id, l.numero);
      await carregar();
    } finally {
      setOcupado(null);
    }
  };

  const enviarCorrecao = async (l: Linha, novoValor: number, novaDescricao: string, observacao: string) => {
    const f = l.frota;
    // máquina que já saiu do cliente: não há cadastro para corrigir, só anota o que está errado
    const mudouValor = !!f && novoValor !== f.valor;
    const mudouDesc = !!f && novaDescricao !== f.descricao;
    const partes = [
      mudouValor && f ? `valor ${formatarReais(f.valor)} → ${formatarReais(novoValor)}` : '',
      mudouDesc && f ? `descrição "${f.descricao || '—'}" → "${novaDescricao || '—'}"` : '',
      observacao,
    ].filter(Boolean);
    if (!partes.length) throw new Error(f ? 'Mude o valor ou a descrição, ou escreva o que está errado.' : 'Escreva o que está errado.');
    if (f && (mudouValor || mudouDesc)) {
      const input = { ...l.cliente, frotas: l.cliente.frotas.map((x) => (x.numero === f.numero ? { ...x, valor: novoValor, descricao: novaDescricao } : x)) };
      if (ehFinanceiro) await salvarCliente(input);
      else await proporCliente(input);
    }
    await api.marcarConferencia(ref, { clienteId: l.cliente.id, frota: l.numero, status: 'alterado', observacao: partes.join('; ') });
    await carregar();
    setEditando(null);
    avisar(
      mudouValor || mudouDesc
        ? ehFinanceiro
          ? `FT${l.numero} corrigida no cadastro.`
          : `Correção da FT${l.numero} enviada para o financeiro aprovar.`
        : `Problema na FT${l.numero} anotado.`,
    );
  };

  const [exportando, setExportando] = useState(false);
  const exportar = async () => {
    setExportando(true);
    try {
      const [ajs, eqs] = await Promise.all([api.listarAjustesFaturamento(ref).catch(() => []), api.listarEquipamentos().catch(() => [])]);
      await gerarExcelFaturamento({
        mes: ref,
        linhas: linhas.map((x) => x.l),
        clientes,
        ajustes: new Map(ajs.map((a) => [a.chave, a])),
        conferencia: marcas,
        fichas: new Map(eqs.map((e) => [e.frota, e])),
      });
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'Não foi possível gerar a planilha.', 'bad');
    } finally {
      setExportando(false);
    }
  };

  const FILTROS: { id: Filtro; rotulo: string; n: number }[] = [
    { id: 'pendente', rotulo: 'A conferir', n: conta(['pendente', 'mudou']) },
    { id: 'ok', rotulo: 'Corretas', n: conta(['ok']) },
    { id: 'alterado', rotulo: 'Com correção', n: conta(['alterado']) },
    { id: 'todas', rotulo: 'Todas', n: total },
  ];
  const pct = total ? Math.round((conferidas / total) * 100) : 0;

  if (!janela.aberta && !admin)
    return (
      <div className="mx-auto flex max-w-[520px] flex-col items-center gap-3 rounded-xl border border-line bg-white p-8 text-center">
        <h1 className="text-xl font-bold">Conferência de frotas e valores</h1>
        <p className="text-[14px] text-ink-2">
          A conferência abre no <b>dia {janela.abre}</b> e fica aberta até o <b>dia {janela.fecha}</b> do mês seguinte.
        </p>
        <p className="text-[13px] text-ink-3">Até lá, as mudanças de frota e valor entram pelas Movimentações.</p>
      </div>
    );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">Conferência de frotas e valores</h1>
          <p className="text-[13px] text-ink-3">
            Confira cada frota do mês: marque ✓ se está certa ou corrija o que estiver errado.
            {!confere && pode('conferencia', 2) && ref !== janela.referencia && ' Este mês é só para consulta.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn-secondary" disabled={exportando || marcas === null} onClick={() => void exportar()} title="Lista de faturamento do mês em Excel">
          {exportando ? 'Gerando…' : '⬇ Exportar Excel'}
        </button>
        <div className="flex items-center gap-1 rounded-xl border border-line bg-white p-1">
          <button type="button" className="btn btn-sm h-10 w-10 justify-center" aria-label="Mês anterior" onClick={() => setRef(mudarMes(ref, -1))}>
            ‹
          </button>
          <span className="min-w-[140px] text-center font-semibold">{referenciaTitulo(ref)}</span>
          <button type="button" className="btn btn-sm h-10 w-10 justify-center" aria-label="Próximo mês" onClick={() => setRef(mudarMes(ref, 1))}>
            ›
          </button>
        </div>
        </div>
      </div>

      <div className="rounded-xl border border-line bg-white p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2 text-[14px]">
          <span>
            <b className="text-[20px]">{conferidas}</b> de {total} frotas conferidas
          </span>
          <span className="text-ink-3">{conferidas === total && total > 0 ? 'Conferência do mês completa :)' : `${total - conferidas} faltando`}</span>
        </div>
        <div
          className="mt-2 h-2.5 overflow-hidden rounded-full bg-line-soft"
          role="progressbar"
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Progresso da conferência"
        >
          <div className="h-full rounded-full bg-brand transition-all" style={{ width: `${pct}%` }} />
        </div>
      </div>

      {verFaturamento && (
        <div className="flex w-fit items-center gap-1 rounded-xl border border-line bg-white p-1" role="tablist" aria-label="Modo de ver">
          {(
            [
              ['lista', 'Conferência por frota'],
              ['faturamento', '🧾 Modo faturamento (por empresa)'],
            ] as const
          ).map(([v, r]) => (
            <button
              key={v}
              type="button"
              role="tab"
              aria-selected={modo === v}
              onClick={() => mudarModo(v)}
              className={`h-9 rounded-lg px-3.5 text-[13px] font-semibold ${modo === v ? 'bg-ink text-white' : 'text-ink-2 hover:bg-canvas'}`}
            >
              {r}
            </button>
          ))}
        </div>
      )}

      {modo === 'faturamento' && verFaturamento ? (
        <ModoFaturamento mes={ref} marcas={marcas} />
      ) : (
        <>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filtrar">
          {FILTROS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFiltro(f.id)}
              aria-pressed={filtro === f.id}
              className={`min-h-[40px] rounded-full border px-3.5 text-[13px] font-semibold ${filtro === f.id ? 'border-ink bg-ink text-white' : 'border-line-strong bg-white text-ink-2'}`}
            >
              {f.rotulo} ({f.n})
            </button>
          ))}
        </div>
        <label className="relative">
          <span className="sr-only">Buscar</span>
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3">
            <IcBusca tamanho={15} />
          </span>
          <input className="input w-[220px] pl-9" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Frota ou cliente" />
        </label>
      </div>

      {erro && <p className="rounded-xl bg-bad-soft p-4 text-bad-strong">{erro}</p>}
      {marcas === null && !erro && <p className="text-ink-3">Carregando…</p>}
      {marcas !== null && visiveis.length === 0 && (
        <p className="rounded-xl border border-line bg-white p-6 text-center text-ink-3">
          {filtro === 'pendente' && total > 0 ? 'Nada a conferir neste mês. :)' : 'Nenhuma frota com esse filtro.'}
        </p>
      )}
      {marcas !== null && visiveis.length > 0 && (
        <ul className="overflow-hidden rounded-xl border border-line bg-white">
          {visiveis.map((l) => {
            const k = l.l.chave;
            return (
              <li key={k} className={`border-b border-line-soft last:border-b-0 ${l.situacao === 'ok' ? 'bg-ok-soft/40' : ''}`}>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                  <span className="w-[64px] text-[17px] font-bold">{l.l.frotas.map((n) => `FT${n}`).join(' → ')}</span>
                  <span className="flex min-w-[220px] flex-1 flex-col">
                    <span className="font-semibold">{l.cliente.nome}</span>
                    {l.frota && <span className="text-xs text-ink-3">{l.frota.descricao || 'sem descrição'}</span>}
                    <span className={`text-xs ${l.l.tipo === 'mes' ? 'text-ink-3' : 'font-semibold text-warn-strong'}`}>
                      {l.l.tipo === 'mes'
                        ? `Mês inteiro (${dataCurta(l.l.de)} → ${dataCurta(l.l.ate)})`
                        : `${ROTULO_TIPO[l.l.tipo]} em ${dataCurta(l.l.tipo === 'entrou' ? l.l.de : l.l.ate)} · cobra ${dataCurta(l.l.de)} → ${dataCurta(l.l.ate)} (${l.l.dias} de 30 dias)`}
                    </span>
                    {l.l.eventos.map((e) => (
                      <span key={e.data + e.tipo} className="text-xs text-ink-2">
                        {e.tipo === 'troca' ? '⇄ ' : '↑ '}
                        {e.texto}
                      </span>
                    ))}
                    <FretesDoMes fretes={l.l.fretes} />
                  </span>
                  <span className="flex w-[150px] flex-col items-end">
                    <span className={`text-[15px] font-bold ${l.l.valorMensal ? '' : 'text-bad'}`}>{l.l.valorMensal ? formatarReais(l.l.proporcional ? l.l.sugerido : l.l.valorMensal) : 'sem valor'}</span>
                    {l.l.proporcional && l.l.valorMensal > 0 && (
                      <span className="text-right text-[11.5px] text-ink-3">
                        <b className="text-warn-strong">proporcional</b> · mensal {formatarReais(l.l.valorMensal)}
                      </span>
                    )}
                  </span>
                  <span className="flex min-w-[250px] flex-wrap items-center justify-end gap-2">
                    {l.situacao === 'ok' && (
                      <>
                        <Chip tom="ok">
                          <IcCheck tamanho={12} className="mr-1" /> Correta
                        </Chip>
                        {confere && (
                          <button type="button" className="btn btn-sm text-ink-3 underline" disabled={ocupado === k} onClick={() => desfazer(l)}>
                            Desfazer
                          </button>
                        )}
                      </>
                    )}
                    {l.situacao === 'alterado' && (
                      <>
                        <Chip tom="warn">{aguardando.has(l.cliente.id) ? 'Correção aguardando aprovação' : 'Correção apontada'}</Chip>
                        {confere && (
                          <button type="button" className="btn btn-sm text-ink-3 underline" disabled={ocupado === k} onClick={() => desfazer(l)}>
                            Desfazer
                          </button>
                        )}
                      </>
                    )}
                    {!confere && (l.situacao === 'pendente' || l.situacao === 'mudou') && <Chip tom="neutro">A conferir</Chip>}
                    {confere && (l.situacao === 'pendente' || l.situacao === 'mudou') && (
                      <>
                        {l.situacao === 'mudou' && <Chip tom="info">Valor mudou: confira de novo</Chip>}
                        <button type="button" className="btn-secondary btn-sm" onClick={() => setEditando(editando === k ? null : k)}>
                          Corrigir
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm bg-ok text-white hover:opacity-90"
                          disabled={ocupado === k}
                          onClick={() => marcarOk(l)}
                          aria-label={`FT${l.numero} de ${l.cliente.nome} está correta`}
                        >
                          <IcCheck tamanho={14} /> Correto
                        </button>
                      </>
                    )}
                  </span>
                </div>
                {l.marca && l.situacao !== 'pendente' && (
                  <p className="-mt-1 px-4 pb-2.5 text-xs text-ink-3">
                    {l.marca.usuario} em {dataHora(l.marca.quando)}
                    {l.marca.observacao && ` · ${l.marca.observacao}`}
                  </p>
                )}
                {editando === k && <Correcao linha={l} fechar={() => setEditando(null)} enviar={enviarCorrecao} ehFinanceiro={ehFinanceiro} />}
              </li>
            );
          })}
        </ul>
      )}
        </>
      )}
    </div>
  );
}

function Correcao({
  linha,
  fechar,
  enviar,
  ehFinanceiro,
}: {
  linha: Linha;
  fechar: () => void;
  enviar: (l: Linha, valor: number, descricao: string, obs: string) => Promise<void>;
  ehFinanceiro: boolean;
}) {
  const f = linha.frota;
  const [valor, setValor] = useState(f?.valor ? reaisParaCampo(f.valor) : '');
  const [descricao, setDescricao] = useState(f?.descricao ?? '');
  const [obs, setObs] = useState('');
  const [erro, setErro] = useState('');
  const [enviando, setEnviando] = useState(false);
  const id = `${linha.cliente.id}-${linha.numero}`;

  const ok = async () => {
    const v = valor.trim() ? lerReais(valor) : 0;
    if (v === null) return setErro(`Não entendi o valor "${valor}". Use, por exemplo, 3.350,00`);
    setEnviando(true);
    try {
      await enviar(linha, v, descricao.trim(), obs.trim());
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível enviar.');
    } finally {
      setEnviando(false);
    }
  };

  return (
    <div className="mx-4 mb-3 flex flex-col gap-3 rounded-xl border border-brand bg-brand-soft/40 p-3.5">
      {f ? (
      <div className="grid gap-3 sm:grid-cols-[140px_1fr]">
        <div className="flex flex-col gap-1">
          <label htmlFor={`cv-${id}`} className="text-xs font-semibold">
            Valor correto (R$)
          </label>
          <input id={`cv-${id}`} inputMode="decimal" className="input bg-white text-right" value={valor} onChange={(e) => setValor(e.target.value)} />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={`cd-${id}`} className="text-xs font-semibold">
            Descrição
          </label>
          <input id={`cd-${id}`} className="input bg-white" value={descricao} onChange={(e) => setDescricao(e.target.value)} placeholder="Ex.: Empilhadeira 2,5t a gás" />
        </div>
      </div>
      ) : (
        <p className="text-[13px] text-ink-2">
          A FT{linha.numero} já saiu de {linha.cliente.nome} ({ROTULO_TIPO[linha.l.tipo].toLowerCase()} em {dataCurta(linha.l.ate)}). Escreva o que está errado: o financeiro confere o valor proporcional no Faturamento do mês.
        </p>
      )}
      <div className="flex flex-col gap-1">
        <label htmlFor={`co-${id}`} className="text-xs font-semibold">
          O que está errado? <span className="font-normal text-ink-3">(opcional)</span>
        </label>
        <input id={`co-${id}`} className="input bg-white" value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Ex.: reajuste de outubro" />
      </div>
      <p className="text-xs text-ink-3">
        A frota não está mais com esse cliente? Registre em{' '}
        <Link to="/movimentacoes" className="font-semibold underline">
          Movimentações
        </Link>{' '}
        (devolução ou troca).
      </p>
      {erro && (
        <p role="alert" className="rounded-[10px] bg-bad-soft px-3 py-2 text-[13px] text-bad-strong">
          {erro}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-secondary btn-sm" onClick={fechar}>
          Cancelar
        </button>
        <button type="button" className="btn-primary btn-sm" disabled={enviando} onClick={ok}>
          {enviando ? 'Enviando…' : ehFinanceiro ? 'Salvar correção' : 'Enviar correção'}
        </button>
      </div>
    </div>
  );
}
