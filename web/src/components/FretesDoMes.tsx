import { textoFrete, type FreteMes } from '../lib/relacaoFaturamento';

/** Fretes de entrega/retirada/troca que aconteceram no mês (o que é do cliente fica em destaque, para entrar na fatura). */
export function FretesDoMes({ fretes }: { fretes: FreteMes[] }) {
  if (!fretes.length) return null;
  return (
    <>
      {fretes.map((f) => (
        <span key={f.tipo + f.data} className={`text-xs ${f.quem === 'cliente' ? 'font-semibold text-ink' : 'text-ink-3'}`}>
          🚚 {textoFrete(f)}
        </span>
      ))}
    </>
  );
}
