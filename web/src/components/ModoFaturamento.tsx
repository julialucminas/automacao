import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useEstado } from '../state';
import { api, type OkFaturamento } from '../api';
import type { AjusteFaturamento, Cliente, Conferencia, Faturamento } from '../types';
import { cobrancaDaLinha, dias30, montarFaturamento, valorProporcional, type LinhaFaturamento } from '../lib/relacaoFaturamento';
import { formatarReais, lerReais, reaisParaCampo } from '../lib/dinheiro';
import { diasNoMes } from '../lib/calendario';
import { Chip } from './ui';

/*
 * Modo faturamento (Conferência de frotas): um roteiro para quem emite as faturas.
 * Empresas em ordem alfabética; abre uma por vez com o que cobrar (máquina, período, valor, frete, avisos)
 * e "✓ Ok, próxima" leva para a seguinte. Não emite nada: é só o norte.
 */

const br = (iso: string) => iso.split('-').reverse().join('/');
const dm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const fimDoMes = (am: string) => `${am}-${String(diasNoMes(Number(am.slice(0, 4)), Number(am.slice(5, 7)))).padStart(2, '0')}`;
const mesSeguinte = (am: string, n: number) => {
  const d = new Date(Date.UTC(Number(am.slice(0, 4)), Number(am.slice(5, 7)) - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};
const freteCliente = (l: LinhaFaturamento) => l.fretes.reduce((t, f) => t + (f.quem === 'cliente' ? (f.valor ?? 0) : 0), 0);

type Empresa = {
  id: string;
  nome: string;
  cliente: Cliente | undefined;
  ls: LinhaFaturamento[];
  pendente: boolean;
};

export function ModoFaturamento({ mes, marcas }: { mes: string; marcas: Conferencia[] | null }) {
  const { clientes, movimentacoes, envios, pode, avisar } = useEstado();
  const edita = pode('envio', 2);
  const [faturamentos, setFaturamentos] = useState<Faturamento[]>([]);
  const [ajustes, setAjustes] = useState<Map<string, AjusteFaturamento>>(new Map());
  const [oks, setOks] = useState<Map<string, OkFaturamento>>(new Map());
  const [aberta, setAberta] = useState<string | null>(null);
  const [busca, setBusca] = useState('');
  const [soFalta, setSoFalta] = useState(false);
  const refs = useRef(new Map<string, HTMLElement | null>());

  useEffect(() => {
    api.listarFaturamentos(`${mes}-01`, fimDoMes(mesSeguinte(mes, 2))).then(setFaturamentos, () => setFaturamentos([]));
  }, [mes, envios.length]);
  useEffect(() => {
    api.listarAjustesFaturamento(mes).then(
      (l) => setAjustes(new Map(l.map((a) => [a.chave, a]))),
      () => setAjustes(new Map()),
    );
    api.listarOkFaturamento(mes).then(
      (l) => setOks(new Map(l.map((o) => [o.clienteId, o]))),
      () => setOks(new Map()),
    );
  }, [mes]);

  const linhas = useMemo(() => montarFaturamento(mes, clientes, movimentacoes, envios, faturamentos), [mes, clientes, movimentacoes, envios, faturamentos]);
  const empresas: Empresa[] = useMemo(() => {
    const porId = new Map(clientes.map((c) => [c.id, c]));
    const m = new Map<string, LinhaFaturamento[]>();
    for (const l of linhas) m.set(l.clienteId, [...(m.get(l.clienteId) ?? []), l]);
    return [...m.entries()]
      .map(([id, ls]) => ({
        id,
        ls,
        cliente: porId.get(id),
        nome: porId.get(id)?.nome ?? ls[0].clienteNome,
        pendente: ls.some((l) => l.estado !== 'faturado'),
      }))
      .sort((a, b) => a.nome.localeCompare(b.nome));
  }, [linhas, clientes]);

  const q = busca.trim().toUpperCase();
  const visiveis = empresas.filter((e) => (!soFalta || !oks.has(e.id)) && (!q || e.nome.toUpperCase().includes(q) || e.ls.some((l) => l.frotas.some((n) => `FT${n}`.includes(q.replace(/\s/g, ''))))));
  const feitas = empresas.filter((e) => oks.has(e.id)).length;
  // abre sozinha a primeira que falta
  useEffect(() => {
    if (aberta === null && empresas.length) setAberta(empresas.find((e) => !oks.has(e.id))?.id ?? '');
  }, [empresas, oks, aberta]);

  const abrir = (id: string) => {
    setAberta(id);
    setTimeout(() => refs.current.get(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  };

  const marcarOk = async (e: Empresa, ok: boolean) => {
    try {
      const l = await api.marcarOkFaturamento(mes, e.id, ok);
      const novos = new Map(l.map((o) => [o.clienteId, o]));
      setOks(novos);
      if (ok) {
        const i = empresas.findIndex((x) => x.id === e.id);
        const prox = [...empresas.slice(i + 1), ...empresas.slice(0, i)].find((x) => !novos.has(x.id));
        if (prox) abrir(prox.id);
        else {
          setAberta('');
          avisar('Todas as empresas do mês estão com ok. 🎉');
        }
      }
    } catch (err) {
      avisar(err instanceof Error ? err.message : 'Não foi possível salvar.', 'bad');
    }
  };

  const salvarAjuste = async (l: LinhaFaturamento, valor: number | null, obs: string, periodo: { de: string | null; ate: string | null }) => {
    const { ajuste } = await api.salvarAjusteFaturamento(mes, l.chave, valor, obs, periodo);
    setAjustes((m) => {
      const n = new Map(m);
      if (ajuste) n.set(l.chave, ajuste);
      else n.delete(l.chave);
      return n;
    });
    avisar(`${l.clienteNome} FT${l.frota}: ${ajuste ? 'correção salva' : 'voltou para o que o sistema calculou'}.`);
  };

  const total = (e: Empresa) => e.ls.filter((l) => l.estado !== 'faturado').reduce((t, l) => t + cobrancaDaLinha(l, ajustes.get(l.chave)).valor + freteCliente(l), 0);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-white px-4 py-3">
        <div className="text-[14px]">
          <b className="text-[18px]">{feitas}</b> de {empresas.length} empresas com ok
        </div>
        <div className="h-2 min-w-[120px] flex-1 overflow-hidden rounded-full bg-line-soft">
          <div
            className="h-full rounded-full bg-ok transition-all"
            style={{
              width: `${empresas.length ? Math.round((feitas / empresas.length) * 100) : 0}%`,
            }}
          />
        </div>
        <label className="flex items-center gap-1.5 text-[13px]">
          <input type="checkbox" className="accent-ink" checked={soFalta} onChange={(e) => setSoFalta(e.target.checked)} /> só as que faltam
        </label>
        <input
          type="search"
          className="input h-9 w-full max-w-[220px]"
          placeholder="Buscar empresa ou FT"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          aria-label="Buscar empresa ou frota"
        />
      </div>

      <ol className="flex flex-col gap-2">
        {visiveis.map((e) => {
          const ok = oks.get(e.id);
          const avisos = avisosDaEmpresa(e, marcas);
          const aberto = aberta === e.id;
          return (
            <li
              key={e.id}
              ref={(el) => {
                refs.current.set(e.id, el);
              }}
              className={`scroll-mt-20 overflow-hidden rounded-xl border bg-white ${aberto ? 'border-ink shadow-sm' : ok ? 'border-ok/40' : 'border-line'}`}
            >
              <button type="button" className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-left" onClick={() => (aberto ? setAberta('') : abrir(e.id))} aria-expanded={aberto}>
                <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[13px] font-bold ${ok ? 'bg-ok text-white' : 'border border-line-strong text-ink-3'}`}>
                  {ok ? '✓' : empresas.indexOf(e) + 1}
                </span>
                <span className="min-w-[160px] flex-1 font-bold">{e.nome}</span>
                <span className="text-[12.5px] text-ink-3">
                  {e.ls.length} máquina{e.ls.length > 1 ? 's' : ''}
                </span>
                {!e.pendente && <Chip tom="ok">já faturada</Chip>}
                {avisos.length > 0 && !ok && (
                  <Chip tom="warn">
                    {avisos.length} aviso{avisos.length > 1 ? 's' : ''}
                  </Chip>
                )}
                <span className="w-[120px] text-right font-mono font-bold">{formatarReais(total(e))}</span>
                {ok && <span className="w-full text-[11.5px] text-ok sm:w-auto">ok de {ok.por || '—'}</span>}
              </button>
              {aberto && <DetalheEmpresa e={e} ajustes={ajustes} marcas={marcas} avisos={avisos} edita={edita} ok={!!ok} marcarOk={(v) => void marcarOk(e, v)} salvarAjuste={salvarAjuste} />}
            </li>
          );
        })}
      </ol>
      {visiveis.length === 0 && <p className="rounded-xl border border-line bg-white p-6 text-center text-ink-3">{soFalta ? 'Todas com ok. 🎉' : 'Nenhuma empresa.'}</p>}
    </div>
  );
}

/** o que merece atenção antes de faturar a empresa */
function avisosDaEmpresa(e: Empresa, marcas: Conferencia[] | null): string[] {
  const a: string[] = [];
  for (const l of e.ls) {
    if (l.estado === 'faturado') continue;
    const m = marcas?.find((x) => x.clienteId === l.clienteId && x.frota === l.frota);
    if (!l.valorMensal) a.push(`FT${l.frota} sem valor mensal`);
    if (m?.status === 'alterado') a.push(`FT${l.frota}: correção na conferência — ${m.observacao || 'sem detalhe'}`);
    else if (marcas && !m) a.push(`FT${l.frota} ainda não conferida pela operação`);
    for (const f of l.fretes) if (f.quem === 'cliente' && !f.valor) a.push(`FT${l.frota}: frete do cliente sem valor`);
  }
  if (e.cliente && !e.cliente.para.length) a.push('Empresa sem e-mail');
  return a;
}

function DetalheEmpresa({
  e,
  ajustes,
  marcas,
  avisos,
  edita,
  ok,
  marcarOk,
  salvarAjuste,
}: {
  e: Empresa;
  ajustes: Map<string, AjusteFaturamento>;
  marcas: Conferencia[] | null;
  avisos: string[];
  edita: boolean;
  ok: boolean;
  marcarOk: (ok: boolean) => void;
  salvarAjuste: (l: LinhaFaturamento, valor: number | null, obs: string, periodo: { de: string | null; ate: string | null }) => Promise<void>;
}) {
  const { avisar } = useEstado();
  const [editando, setEditando] = useState<string | null>(null);
  const c = e.cliente;
  const k = c?.cadastro ?? {};
  const pend = e.ls.filter((l) => l.estado !== 'faturado');
  const totalLoc = pend.reduce((t, l) => t + cobrancaDaLinha(l, ajustes.get(l.chave)).valor, 0);
  const totalFrete = pend.reduce((t, l) => t + freteCliente(l), 0);

  return (
    <div className="flex flex-col gap-3 border-t border-line px-4 pb-4 pt-3">
      <div className="flex flex-wrap gap-x-5 gap-y-1 text-[13px]">
        {k.razaoSocial && <span>{k.razaoSocial}</span>}
        <span>
          <span className="text-ink-3">CNPJ</span> {c?.cnpj || '—'}
        </span>
        <span>
          <span className="text-ink-3">Prazo</span> {c?.prazoPagamento || k.condPagamento || '—'}
        </span>
        <span className="min-w-0 truncate">
          <span className="text-ink-3">E-mails</span> {c?.para.join('; ') || '—'}
        </span>
        {c && (
          <Link to={`/clientes?busca=${encodeURIComponent(c.nome)}`} className="text-info underline">
            cadastro
          </Link>
        )}
      </div>
      <CicloCobranca cliente={c} janela={e.ls[0].janela} />

      {avisos.length > 0 && (
        <ul className="rounded-lg bg-warn-soft px-3 py-2 text-[13px] text-warn-strong">
          {avisos.map((a) => (
            <li key={a}>⚠ {a}</li>
          ))}
        </ul>
      )}

      <div className="overflow-x-auto">
        <table className="w-full min-w-[620px] text-[13.5px]">
          <thead>
            <tr className="border-b border-line text-left text-[12px] text-ink-3">
              <th className="py-1.5 pr-3 font-semibold">Máquina</th>
              <th className="py-1.5 pr-3 font-semibold">Período a cobrar</th>
              <th className="py-1.5 pr-3 text-right font-semibold">Valor</th>
              <th className="py-1.5 font-semibold">Situação</th>
            </tr>
          </thead>
          <tbody>
            {e.ls.map((l) => {
              const cob = cobrancaDaLinha(l, ajustes.get(l.chave));
              const aj = ajustes.get(l.chave);
              const m = marcas?.find((x) => x.clienteId === l.clienteId && x.frota === l.frota);
              const corrigido = cob.periodoCorrigido || cob.valorCorrigido;
              return (
                <Fragment key={l.chave}>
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
                      <span className={`font-mono font-bold ${corrigido ? 'rounded bg-[#FFE699] px-1' : ''}`}>{formatarReais(cob.valor)}</span>
                    </td>
                    <td className="py-2 text-[12.5px]">
                      <span className="flex flex-wrap gap-1">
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
                        {l.estado === 'faturado' ? <Chip tom="ok">já faturada</Chip> : m?.status === 'ok' ? <Chip tom="ok">✓ conferida</Chip> : null}
                        {aj?.obs && <span className="italic text-ink-2">“{aj.obs}”</span>}
                      </span>
                    </td>
                  </tr>
                  {editando === l.chave && (
                    <tr>
                      <td colSpan={4}>
                        <EditarPeriodo
                          mes={e.ls[0].janela.de.slice(0, 7)}
                          l={l}
                          aj={aj}
                          fechar={() => setEditando(null)}
                          salvar={async (v, o, p) => {
                            try {
                              await salvarAjuste(l, v, o, p);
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
              <td className="pt-2 pr-3 text-right font-mono text-[15px] font-bold">{formatarReais(totalLoc + totalFrete)}</td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>

      {edita && (
        <div className="flex flex-wrap justify-end gap-2">
          {ok ? (
            <button type="button" className="btn-secondary" onClick={() => marcarOk(false)}>
              Desfazer ok
            </button>
          ) : (
            <button type="button" className="btn bg-ok px-5 text-white hover:opacity-90" onClick={() => marcarOk(true)}>
              ✓ Ok, próxima
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function EditarPeriodo({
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
  // limites: o período de cobrança do cliente neste mês (mês fechado ou ciclo)
  const ini = l.janela.de;
  const fim = l.janela.ate;
  void mes;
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

/** Período de cobrança da empresa, salvo no cadastro: mês fechado ou ciclo a partir de um dia (vale para todos os meses). */
export function CicloCobranca({ cliente, janela }: { cliente: Cliente | undefined; janela: { de: string; ate: string; ciclo: number } }) {
  const { salvarCliente, pode, avisar } = useEstado();
  const [editando, setEditando] = useState(false);
  const [ciclo, setCiclo] = useState(janela.ciclo > 1);
  const [dia, setDia] = useState(janela.ciclo > 1 ? String(janela.ciclo) : '');
  const [salvando, setSalvando] = useState(false);
  const texto = janela.ciclo > 1 ? `Ciclo do dia ${janela.ciclo}: ${br(janela.de)} a ${br(janela.ate)}` : `Mês fechado: ${br(janela.de)} a ${br(janela.ate)}`;
  const n = Number(dia);
  const valido = !ciclo || (Number.isInteger(n) && n >= 2 && n <= 28);

  const salvar = async () => {
    if (!cliente || !valido) return;
    setSalvando(true);
    try {
      const cadastro = { ...(cliente.cadastro ?? {}) };
      if (ciclo) cadastro.cicloDia = String(n);
      else delete cadastro.cicloDia;
      await salvarCliente({ ...cliente, cadastro });
      avisar(ciclo ? `${cliente.nome}: cobrança do dia ${n} ao dia ${n - 1}, salvo no cadastro.` : `${cliente.nome}: cobrança por mês fechado, salvo no cadastro.`);
      setEditando(false);
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'Não foi possível salvar.', 'bad');
    } finally {
      setSalvando(false);
    }
  };

  if (!editando)
    return (
      <div className="flex flex-wrap items-center gap-2 text-[13px]">
        <span className="text-ink-3">Período de cobrança:</span>
        <div className="flex flex-wrap items-center gap-2">
          <span className={janela.ciclo > 1 ? 'font-semibold' : ''}>{texto}</span>
          {cliente && pode('clientes', 2) && (
            <button type="button" className="text-[12px] font-semibold text-info underline" onClick={() => setEditando(true)}>
              ✎ alterar
            </button>
          )}
        </div>
      </div>
    );
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-ink px-3 py-2.5 text-[13px]">
      <div className="text-[10.5px] font-bold uppercase tracking-wide text-ink-3">Período de cobrança de {cliente?.nome}</div>
      <label className="flex items-center gap-2">
        <input type="radio" className="accent-ink" checked={!ciclo} onChange={() => setCiclo(false)} /> Mês fechado (do dia 1 ao último dia do mês)
      </label>
      <label className="flex flex-wrap items-center gap-2">
        <input type="radio" className="accent-ink" checked={ciclo} onChange={() => setCiclo(true)} /> Ciclo a partir do dia
        <input
          className="input h-8 w-16 text-center"
          inputMode="numeric"
          value={dia}
          onChange={(e) => {
            setDia(e.target.value.replace(/\D/g, '').slice(0, 2));
            setCiclo(true);
          }}
          aria-label="Dia de início do ciclo"
        />
        {ciclo && valido && dia && (
          <span className="text-ink-3">
            (cobra do dia {n} ao dia {n - 1} do mês seguinte; no mês de referência entra o ciclo que termina nele)
          </span>
        )}
      </label>
      {!valido && <span className="text-xs text-bad">O dia vai de 2 a 28.</span>}
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-secondary btn-sm" onClick={() => setEditando(false)}>
          Cancelar
        </button>
        <button type="button" className="btn-primary btn-sm" disabled={!valido || salvando || (ciclo && !dia)} onClick={() => void salvar()}>
          Salvar no cadastro
        </button>
      </div>
    </div>
  );
}
