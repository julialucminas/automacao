import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useEstado } from '../state';
import { api } from '../api';
import type { AjusteFaturamento, Cliente, Conferencia, Equipamento, Faturamento } from '../types';
import { cobrancaDaLinha, dias30, montarFaturamento, valorProporcional, type LinhaFaturamento } from '../lib/relacaoFaturamento';
import { formatarReais, lerReais, reaisParaCampo } from '../lib/dinheiro';
import { descreverRegra, diasNoMes, regraDoCliente } from '../lib/calendario';
import { enderecoDe } from '../lib/cadastroLocacao';
import { LancarFatura } from './LancarFatura';
import { Chip } from './ui';

/*
 * Modo faturamento (Conferência de frotas): uma "fatura" por empresa, no mesmo jeito da fatura de locação
 * (destinatário, dados do contrato, descrição da fatura com o período e o valor, total), para emitir na ordem.
 * O financeiro pode corrigir o período (recalcula o proporcional sobre 30 dias) e o valor.
 */

const br = (iso: string) => iso.split('-').reverse().join('/');
const fimDoMes = (am: string) => `${am}-${String(diasNoMes(Number(am.slice(0, 4)), Number(am.slice(5, 7)))).padStart(2, '0')}`;
const mesSeguinte = (am: string, n: number) => {
  const d = new Date(Date.UTC(Number(am.slice(0, 4)), Number(am.slice(5, 7)) - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};
const freteCliente = (l: LinhaFaturamento) => l.fretes.reduce((t, f) => t + (f.quem === 'cliente' ? (f.valor ?? 0) : 0), 0);

/** "EMPILHADEIRA YALE MODELO 50VX" + série + frota, como na fatura */
function descricaoMaquina(numero: string, ficha: Equipamento | undefined, descricaoCliente: string): string[] {
  const nome = ficha?.marca || ficha?.modelo ? `EMPILHADEIRA ${[ficha.marca, ficha.modelo ? `MODELO ${ficha.modelo}` : ''].filter(Boolean).join(' ')}` : descricaoCliente || ficha?.descricao || 'EMPILHADEIRA';
  return [nome.toUpperCase(), ...(ficha?.serie ? [`SÉRIE: ${ficha.serie}`] : []), `FROTA: ${numero}`];
}

type Filtro = 'pendente' | 'faturado' | 'todas';

export function ModoFaturamento({ mes, marcas }: { mes: string; marcas: Conferencia[] | null }) {
  const { clientes, movimentacoes, envios, pode, avisar } = useEstado();
  const edita = pode('envio', 2);
  const [faturamentos, setFaturamentos] = useState<Faturamento[]>([]);
  const [ajustes, setAjustes] = useState<Map<string, AjusteFaturamento>>(new Map());
  const [fichas, setFichas] = useState<Map<string, Equipamento>>(new Map());
  const [filtro, setFiltro] = useState<Filtro>('pendente');
  const [busca, setBusca] = useState('');
  const [lancando, setLancando] = useState<string | null>(null);
  const [recarga, setRecarga] = useState(0);

  useEffect(() => {
    api.listarFaturamentos(`${mes}-01`, fimDoMes(mesSeguinte(mes, 2))).then(setFaturamentos, () => setFaturamentos([]));
  }, [mes, envios.length, recarga]);
  useEffect(() => {
    api.listarAjustesFaturamento(mes).then((l) => setAjustes(new Map(l.map((a) => [a.chave, a]))), () => setAjustes(new Map()));
  }, [mes]);
  useEffect(() => {
    api.listarEquipamentos().then((l) => setFichas(new Map(l.map((e) => [e.frota, e]))), () => undefined);
  }, []);

  const linhas = useMemo(() => montarFaturamento(mes, clientes, movimentacoes, envios, faturamentos), [mes, clientes, movimentacoes, envios, faturamentos]);
  const porId = useMemo(() => new Map(clientes.map((c) => [c.id, c])), [clientes]);
  const empresas = useMemo(() => {
    const m = new Map<string, LinhaFaturamento[]>();
    for (const l of linhas) m.set(l.clienteId, [...(m.get(l.clienteId) ?? []), l]);
    return [...m.entries()]
      .map(([id, ls]) => ({ id, ls, cliente: porId.get(id), pendente: ls.some((l) => l.estado !== 'faturado') }))
      .sort((a, b) => (a.cliente?.nome ?? a.ls[0].clienteNome).localeCompare(b.cliente?.nome ?? b.ls[0].clienteNome));
  }, [linhas, porId]);
  const q = busca.trim().toUpperCase();
  const visiveis = empresas.filter(
    (e) =>
      (filtro === 'todas' || (filtro === 'pendente' ? e.pendente : !e.pendente)) &&
      (!q || e.ls[0].clienteNome.toUpperCase().includes(q) || (e.cliente?.cadastro?.razaoSocial ?? '').toUpperCase().includes(q) || e.ls.some((l) => `FT${l.frota}`.includes(q.replace(/\s/g, '')))),
  );
  const nPend = empresas.filter((e) => e.pendente).length;

  const salvarAjuste = async (l: LinhaFaturamento, valor: number | null, obs: string, periodo: { de: string | null; ate: string | null }) => {
    const { ajuste } = await api.salvarAjusteFaturamento(mes, l.chave, valor, obs, periodo);
    setAjustes((m) => {
      const n = new Map(m);
      if (ajuste) n.set(l.chave, ajuste);
      else n.delete(l.chave);
      return n;
    });
    avisar(`${l.clienteNome} FT${l.frota}: ${ajuste ? 'correção salva' : 'voltou para o período do sistema'}.`);
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            ['pendente', `A faturar ${nPend}`],
            ['faturado', `Faturadas ${empresas.length - nPend}`],
            ['todas', `Todas ${empresas.length}`],
          ] as [Filtro, string][]
        ).map(([f, r]) => (
          <button
            key={f}
            type="button"
            aria-pressed={filtro === f}
            onClick={() => setFiltro(f)}
            className={`h-9 rounded-full border px-3.5 text-[13px] font-semibold ${filtro === f ? 'border-ink bg-ink text-white' : 'border-line-strong bg-white text-ink-2'}`}
          >
            {r}
          </button>
        ))}
        <span className="text-[12.5px] text-ink-3">Em ordem alfabética por empresa.</span>
        <input type="search" className="input ml-auto h-9 w-full max-w-[260px]" placeholder="Buscar empresa ou FT" value={busca} onChange={(e) => setBusca(e.target.value)} aria-label="Buscar empresa ou frota" />
      </div>

      {visiveis.length === 0 && <p className="rounded-xl border border-line bg-white p-6 text-center text-ink-3">Nenhuma empresa com esse filtro.</p>}

      {visiveis.map((e) => (
        <FaturaEmpresa
          key={e.id}
          mes={mes}
          cliente={e.cliente}
          ls={e.ls}
          ajustes={ajustes}
          fichas={fichas}
          marcas={marcas}
          edita={edita}
          salvarAjuste={salvarAjuste}
          lancar={() => setLancando(e.id)}
        />
      ))}

      {lancando && (
        <LancarFatura
          clienteId={lancando}
          mes={mes}
          fechar={() => {
            setLancando(null);
            setRecarga((x) => x + 1);
          }}
        />
      )}
    </div>
  );
}

function Campo({ rotulo, valor, className = '' }: { rotulo: string; valor: string | null | undefined; className?: string }) {
  return (
    <div className={`min-w-0 rounded-lg border border-line px-2.5 py-1.5 ${className}`}>
      <div className="text-[10.5px] font-bold uppercase tracking-wide text-ink-3">{rotulo}</div>
      <div className={`truncate text-[13px] ${valor ? 'font-mono' : 'text-ink-3'}`} title={valor ?? ''}>
        {valor || '—'}
      </div>
    </div>
  );
}

function FaturaEmpresa({
  mes,
  cliente,
  ls,
  ajustes,
  fichas,
  marcas,
  edita,
  salvarAjuste,
  lancar,
}: {
  mes: string;
  cliente: Cliente | undefined;
  ls: LinhaFaturamento[];
  ajustes: Map<string, AjusteFaturamento>;
  fichas: Map<string, Equipamento>;
  marcas: Conferencia[] | null;
  edita: boolean;
  salvarAjuste: (l: LinhaFaturamento, valor: number | null, obs: string, periodo: { de: string | null; ate: string | null }) => Promise<void>;
  lancar: () => void;
}) {
  const { avisar } = useEstado();
  const [editando, setEditando] = useState<string | null>(null);
  const k = cliente?.cadastro ?? {};
  const pend = ls.filter((l) => l.estado !== 'faturado');
  const faturado = !pend.length;
  const cobs = new Map(ls.map((l) => [l.chave, cobrancaDaLinha(l, ajustes.get(l.chave))]));
  const totalLoc = pend.reduce((t, l) => t + cobs.get(l.chave)!.valor, 0);
  const totalFrete = pend.reduce((t, l) => t + freteCliente(l), 0);
  const maquinas = [...new Map(ls.flatMap((l) => l.frotas.map((n) => [n, l] as const))).entries()];
  const regra = cliente ? regraDoCliente(cliente) : null;
  const ultima = ls.find((l) => l.faturadoEm)?.faturadoEm;

  const textoFatura = () =>
    [
      ...pend.flatMap((l) => {
        const c = cobs.get(l.chave)!;
        return [`LOCAÇÃO REFERENTE AO PERÍODO ${br(c.de)} À ${br(c.ate)}. (FT${l.frotas.join('/FT')})\t${formatarReais(c.valor)}`];
      }),
      ...pend.flatMap((l) => l.fretes.filter((f) => f.quem === 'cliente' && f.valor).map((f) => `FRETE (${f.tipo} ${br(f.data).slice(0, 5)})\t${formatarReais(f.valor!)}`)),
      `VALOR TOTAL\t${formatarReais(totalLoc + totalFrete)}`,
    ].join('\n');

  return (
    <section aria-label={`Fatura de ${cliente?.nome ?? ls[0].clienteNome}`} className={`overflow-hidden rounded-xl border bg-white ${faturado ? 'border-line opacity-75' : 'border-line-strong'}`}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-[#F8F7F3] px-4 py-2.5">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <span className="text-[11px] font-bold uppercase tracking-wider text-ink-3">Fatura de locação</span>
          <h2 className="text-[16px] font-bold">{cliente?.nome ?? ls[0].clienteNome}</h2>
          {faturado ? <Chip tom="ok">Faturado{ultima ? ` em ${br(ultima)}` : ''}</Chip> : <Chip tom="neutro">A faturar</Chip>}
        </div>
        <div className="flex flex-wrap gap-2">
          {!faturado && (
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={() => {
                void navigator.clipboard?.writeText(textoFatura()).then(
                  () => avisar('Descrição da fatura copiada.'),
                  () => avisar('Não consegui copiar.', 'bad'),
                );
              }}
            >
              Copiar descrição
            </button>
          )}
          <button type="button" className="btn-secondary btn-sm" onClick={lancar}>
            Lançar fatura emitida
          </button>
        </div>
      </div>

      <div className="flex flex-col gap-3 p-4">
        {/* destinatário */}
        <div className="grid gap-2 sm:grid-cols-[2fr_1fr_1fr]">
          <Campo rotulo="Destinatário" valor={k.razaoSocial || cliente?.nome} />
          <Campo rotulo="CNPJ / CPF" valor={cliente?.cnpj} />
          <Campo rotulo="Inscrição estadual" valor={k.inscricaoEstadual} />
          <Campo rotulo="Endereço" valor={enderecoDe(k)} className="sm:col-span-2" />
          <Campo rotulo="Telefone" valor={[cliente?.telefone, k.celular].filter(Boolean).join(' · ')} />
          <Campo rotulo="Prazo de pagamento" valor={cliente?.prazoPagamento || k.condPagamento} />
          <Campo rotulo="Data de faturamento" valor={regra ? descreverRegra(regra) : null} />
          <Campo rotulo="E-mails" valor={cliente?.para.join('; ')} />
        </div>
        {cliente && !k.razaoSocial && !k.endereco && (
          <p className="-mt-1 text-[12px] text-ink-3">
            Cadastro sem razão social/endereço.{' '}
            <Link to={`/clientes?busca=${encodeURIComponent(cliente.nome)}`} className="font-semibold text-info underline">
              Completar no cadastro
            </Link>
          </p>
        )}

        {/* dados do contrato */}
        <div className="overflow-hidden rounded-lg border border-line">
          <div className="grid grid-cols-[90px_1fr_80px] border-b border-line bg-[#F8F7F3] px-3 py-1.5 text-[10.5px] font-bold uppercase tracking-wide text-ink-3">
            <span>Código</span>
            <span>Descrição do contrato</span>
            <span className="text-right">Quantidade</span>
          </div>
          {maquinas.map(([n, l]) => (
            <div key={n} className="grid grid-cols-[90px_1fr_80px] px-3 py-2 font-mono text-[12.5px]">
              <span>{n}</span>
              <span className="flex flex-col">
                {descricaoMaquina(n, fichas.get(n), cliente?.frotas.find((f) => f.numero === n)?.descricao ?? '').map((t) => (
                  <span key={t}>{t}</span>
                ))}
                {fichas.get(n)?.adicionais && <span className="font-sans text-[11.5px] text-ink-3">Adicionais: {fichas.get(n)!.adicionais}</span>}
              </span>
              <span className="text-right">1{l.estado === 'faturado' ? '' : ''}</span>
            </div>
          ))}
        </div>

        {/* descrição da fatura */}
        <div className="overflow-hidden rounded-lg border border-line">
          <div className="grid grid-cols-[1fr_130px] border-b border-line bg-[#F8F7F3] px-3 py-1.5 text-[10.5px] font-bold uppercase tracking-wide text-ink-3">
            <span>Descrição da fatura</span>
            <span className="text-right">Valor</span>
          </div>
          {ls.map((l) => {
            const c = cobs.get(l.chave)!;
            const aj = ajustes.get(l.chave);
            const m = marcas?.find((x) => x.clienteId === l.clienteId && x.frota === l.frota);
            const corrigido = c.periodoCorrigido || c.valorCorrigido;
            return (
              <div key={l.chave} className={`border-b border-line-soft last:border-0 ${l.estado === 'faturado' ? 'opacity-60' : ''}`}>
                <div className="grid grid-cols-[1fr_130px] items-start gap-2 px-3 py-2">
                  <div className="flex flex-col gap-1">
                    <span className="font-mono text-[12.5px]">
                      LOCAÇÃO REFERENTE AO PERÍODO <span className={c.periodoCorrigido ? 'rounded bg-[#FFE699] px-1' : ''}>{br(c.de)} À {br(c.ate)}</span>.{' '}
                      <span className="text-ink-3">(FT{l.frotas.join(' → FT')})</span>
                    </span>
                    <span className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-ink-2">
                      {l.tipo !== 'mes' && (
                        <b className={l.tipo === 'entrou' ? 'text-info' : 'text-warn-strong'}>
                          {l.tipo === 'entrou' ? `Entrou em ${br(l.de)}` : `${l.tipo === 'devolvida' ? 'Devolvida' : 'Vendida'} em ${br(l.ate)}`}
                        </b>
                      )}
                      {c.proporcional && (
                        <span>
                          proporcional {c.dias}/30 de {formatarReais(l.valorMensal)}
                        </span>
                      )}
                      {l.eventos.map((x) => (
                        <span key={x.data + x.tipo}>· {x.texto}</span>
                      ))}
                      {l.estado === 'faturado' && <Chip tom="ok">faturado</Chip>}
                      {m ? (
                        m.status === 'alterado' ? (
                          <Chip tom="bad">Correção na conferência: {m.observacao}</Chip>
                        ) : (
                          <Chip tom="ok">✓ conferida</Chip>
                        )
                      ) : (
                        l.estado !== 'faturado' && <Chip tom="warn">não conferida</Chip>
                      )}
                      {aj?.obs && <span className="italic">“{aj.obs}”</span>}
                      {edita && l.estado !== 'faturado' && (
                        <button type="button" className="font-semibold text-info underline" onClick={() => setEditando(editando === l.chave ? null : l.chave)}>
                          ✎ alterar período/valor
                        </button>
                      )}
                    </span>
                  </div>
                  <div className="flex flex-col items-end">
                    <span className={`font-mono text-[13.5px] font-bold ${corrigido ? 'rounded bg-[#FFE699] px-1' : ''}`}>{formatarReais(c.valor)}</span>
                    {corrigido && <span className="text-[11px] text-ink-3">sistema: {formatarReais(l.sugerido)}</span>}
                  </div>
                </div>
                {editando === l.chave && (
                  <EditarPeriodo
                    mes={mes}
                    l={l}
                    aj={aj}
                    fechar={() => setEditando(null)}
                    salvar={async (v, o, p) => {
                      try {
                        await salvarAjuste(l, v, o, p);
                        setEditando(null);
                      } catch (e) {
                        avisar(e instanceof Error ? e.message : 'Não foi possível salvar.', 'bad');
                      }
                    }}
                  />
                )}
              </div>
            );
          })}
          {ls
            .filter((l) => l.estado !== 'faturado')
            .flatMap((l) => l.fretes.map((f) => ({ l, f })))
            .map(({ l, f }) => (
              <div key={l.chave + f.tipo + f.data} className="grid grid-cols-[1fr_130px] gap-2 border-t border-line-soft px-3 py-2">
                <span className="font-mono text-[12.5px]">
                  FRETE {f.tipo.toUpperCase()} {br(f.data).slice(0, 5)}
                  {f.quem === 'lucminas' ? ' (POR CONTA DA LUCMINAS)' : ''} <span className="text-ink-3">(FT{l.frota})</span>
                </span>
                <span className="text-right font-mono text-[13.5px] font-bold">{f.quem === 'cliente' ? (f.valor ? formatarReais(f.valor) : 'sem valor') : '—'}</span>
              </div>
            ))}
          <div className="grid grid-cols-[1fr_130px] gap-2 border-t border-line bg-[#F8F7F3] px-3 py-2">
            <span className="text-right text-[12px] font-bold uppercase">Valor total da locação{totalFrete ? ' + frete' : ''}</span>
            <span className="text-right font-mono text-[14px] font-bold">{formatarReais(totalLoc + totalFrete)}</span>
          </div>
        </div>
      </div>
    </section>
  );
}

function EditarPeriodo({
  mes,
  l,
  aj,
  fechar,
  salvar,
}: {
  mes: string;
  l: LinhaFaturamento;
  aj: AjusteFaturamento | undefined;
  fechar: () => void;
  salvar: (valor: number | null, obs: string, periodo: { de: string | null; ate: string | null }) => Promise<void>;
}) {
  const atual = cobrancaDaLinha(l, aj);
  const [de, setDe] = useState(atual.de);
  const [ate, setAte] = useState(atual.ate);
  const [valorTxt, setValorTxt] = useState(aj?.valor != null ? reaisParaCampo(aj.valor) : '');
  const [obs, setObs] = useState(aj?.obs ?? '');
  const [salvando, setSalvando] = useState(false);
  const ok = de && ate && de <= ate;
  const dias = ok ? dias30(de, ate) : 0;
  const calculado = ok ? valorProporcional(l.valorMensal, dias) : 0;
  const digitado = valorTxt.trim() ? lerReais(valorTxt) : null;
  const ini = `${mes}-01`;
  const fim = fimDoMes(mes);
  const mudouPeriodo = de !== l.de || ate !== l.ate;

  const go = async (v: number | null, o: string, p: { de: string | null; ate: string | null }) => {
    setSalvando(true);
    await salvar(v, o, p);
    setSalvando(false);
  };

  return (
    <div className="mx-3 mb-3 flex flex-col gap-2.5 rounded-lg border border-line bg-[#F8F7F3] p-3 text-[13px]">
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 font-semibold text-ink-2">
          De
          <input type="date" className="input h-9 font-normal" min={ini} max={fim} value={de} onChange={(e) => setDe(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1 font-semibold text-ink-2">
          Até
          <input type="date" className="input h-9 font-normal" min={ini} max={fim} value={ate} onChange={(e) => setAte(e.target.value)} />
        </label>
        <div className="pb-2 text-ink-2">
          {ok ? (
            <>
              {dias >= 30 ? 'mês inteiro' : `${dias}/30`} de {formatarReais(l.valorMensal)} = <b>{formatarReais(calculado)}</b>
            </>
          ) : (
            <span className="text-bad">Período inválido</span>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 font-semibold text-ink-2">
          Valor diferente (opcional)
          <input className="input h-9 w-[150px] font-normal" inputMode="decimal" placeholder={reaisParaCampo(calculado)} value={valorTxt} onChange={(e) => setValorTxt(e.target.value)} />
        </label>
        <label className="flex min-w-[220px] flex-1 flex-col gap-1 font-semibold text-ink-2">
          Observação
          <input className="input h-9 font-normal" value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Ex.: combinado com o cliente" />
        </label>
      </div>
      {valorTxt.trim() && digitado === null && <span className="text-xs text-bad">Valor inválido.</span>}
      <div className="flex flex-wrap justify-end gap-2">
        {aj && (
          <button type="button" className="btn-secondary btn-sm mr-auto" disabled={salvando} onClick={() => void go(null, '', { de: null, ate: null })}>
            Voltar para o que o sistema calculou
          </button>
        )}
        <button type="button" className="btn-secondary btn-sm" onClick={fechar}>
          Cancelar
        </button>
        <button
          type="button"
          className="btn-primary btn-sm"
          disabled={!ok || salvando || (!!valorTxt.trim() && digitado === null)}
          onClick={() => void go(digitado, obs.trim(), mudouPeriodo ? { de, ate } : { de: null, ate: null })}
        >
          Salvar
        </button>
      </div>
    </div>
  );
}
