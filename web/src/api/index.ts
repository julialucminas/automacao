/*
 * Ponto único de acesso a dados.
 *   VITE_API=http  → servidor real (faturas.lucminas.com.br)
 *   sem a variável → demonstração com dados no navegador (prévia do GitHub Pages)
 */
import { mockApi } from './mock';
import { httpApi } from './http';
import type {
  Ordem,
  NovaOrdem,
  TecnicoOS,
  ExecucaoOS,
  LocalOS,
  ResultadoRelatorio,
  CadastroCliente,
  Cliente,
  ClienteInput,
  ConfigEmail,
  Conferencia,
  FrotaOficina,
  Envio,
  AjusteFaturamento,
  Faturamento,
  ItemLog,
  FotoMensal,
  ArquivoContrato,
  DocumentoCliente,
  PastaCliente,
  RegistroContrato,
  StatusContrato,
  EtapaRenovacao,
  EtapaReajuste,
  TipoDocContrato,
  EnvioContrato,
  FotoEquipamento,
  Entrega,
  ItemEntrega,
  IntegracaoAutentique,
  Movimentacao,
  NovaMovimentacao,
  NovaSolicitacao,
  PerfilAcesso,
  Pessoa,
  Proposta,
  Solicitacao,
  Usuario,
  UsuarioAdmin,
  DadosEquipamento,
  Equipamento,
  NovaPeca,
  NovaPendencia,
  PecaHistorico,
  Pendencia,
  Visita,
  ModeloOS,
  AvisoOk,
  EmailRecebido,
  DadosExterno,
  EtapaExterno,
  ServicoExterno,
} from '../types';

export type EnvioPedido = {
  referencia: string;
  numero: string;
  clienteId: string;
  assunto: string;
  corpo: string;
  anexos: { nome: string; blob: Blob }[];
  pediuLeitura: boolean;
  observacao: string;
  /** dia do Calendário a marcar como faturado quando o envio der certo */
  dataFaturamento?: string | null;
};

export type OkFaturamento = { clienteId: string; em: string; por: string };
export type ItemCompletarCadastro = { id: string; cadastro: CadastroCliente; cnpj?: string; contato?: string; telefone?: string };
export type ResultadoCompletarCadastro = { atualizados: number; cnpjDiferente: { id: string; nome: string; atual: string; planilha: string }[] };
export type ResultadoTeste = { ok: boolean; para: string; copiaEmEnviados: boolean; detalhe: string };
export type SituacaoEnvio = { configurado: boolean; conta: string | null; ultimaVerificacao?: string | null };

export interface Api {
  login(email: string, senha: string): Promise<Usuario>;
  logout(): Promise<void>;
  usuarioAtual(): Promise<Usuario | null>;
  trocarSenha(atual: string, nova: string): Promise<void>;

  listarClientes(): Promise<Cliente[]>;
  salvarCliente(input: ClienteInput): Promise<Cliente>;
  definirAtivo(id: string, ativo: boolean): Promise<void>;
  adicionarApelido(id: string, apelido: string): Promise<Cliente>;
  /** Completa o cadastro (só o que está vazio; nunca mexe em e-mails). */
  completarCadastros(itens: ItemCompletarCadastro[]): Promise<ResultadoCompletarCadastro>;

  listarFaturamentos(de: string, ate: string): Promise<Faturamento[]>;
  /** correções do valor a cobrar na relação de faturamento */
  listarAjustesFaturamento(mes: string): Promise<AjusteFaturamento[]>;
  /** modo faturamento: empresas com ok no mês */
  listarOkFaturamento(mes: string): Promise<OkFaturamento[]>;
  marcarOkFaturamento(mes: string, clienteId: string, ok: boolean): Promise<OkFaturamento[]>;
  salvarAjusteFaturamento(mes: string, chave: string, valor: number | null, obs: string, periodo?: { de: string | null; ate: string | null }): Promise<{ ajuste: AjusteFaturamento | null }>;
  marcarFaturado(clienteId: string, data: string): Promise<void>;
  desmarcarFaturado(clienteId: string, data: string): Promise<void>;

  listarUsuarios(): Promise<Pessoa[]>;
  listarSolicitacoes(): Promise<Solicitacao[]>;
  abrirSolicitacao(id: string): Promise<Solicitacao>;
  criarSolicitacao(s: NovaSolicitacao): Promise<Solicitacao>;
  responderSolicitacao(id: string, texto: string): Promise<Solicitacao>;
  alterarSolicitacao(id: string, mudanca: { status?: 'aberta' | 'concluida'; data?: string; nota?: string }): Promise<Solicitacao>;

  listarMovimentacoes(): Promise<Movimentacao[]>;
  /** "ciente": marca como vistas (sem ids, todas) */
  marcarMovVistas(ids?: string[]): Promise<void>;
  listarAvisosOk(): Promise<AvisoOk[]>;
  darOk(chave: string, obs?: string): Promise<void>;
  desfazerOk(chave: string): Promise<void>;
  registrarMovimentacao(m: NovaMovimentacao): Promise<Movimentacao>;
  /** corrige uma movimentação (e o que ela mudou no cadastro/ficha); avisos = o que não deu para atualizar */
  editarMovimentacao(id: string, m: NovaMovimentacao): Promise<{ movimentacao: Movimentacao; avisos: string[] }>;
  /** exclui (se já aplicada, desfaz o que ela mudou) */
  excluirMovimentacao(id: string): Promise<void>;
  decidirMovimentacao(id: string, aprovar: boolean, motivo?: string): Promise<Movimentacao>;
  /** venda/compra: anexa o PDF (DANFE) ou o XML da NF-e; arquivo em base64 */
  anexarNfe(id: string, arquivo: string, nome: string): Promise<Movimentacao>;
  tirarNfe(id: string): Promise<Movimentacao>;
  /** contrato do cliente: grava número, início, vencimento e obs nas fichas das máquinas marcadas */
  salvarContrato(d: { clienteId: string; frotas: string[]; tirar: string[]; numero: string; inicio: string | null; vencimento: string; obs: string; renovacao?: boolean; assinado?: boolean; assinadoEm?: string | null }): Promise<{ ok: boolean }>;
  listarArquivosContrato(): Promise<ArquivoContrato[]>;
  listarEntregas(frota?: string): Promise<Entrega[]>;
  salvarChecklistEntrega(movId: string, d: { itens: ItemEntrega[]; horimetro: number | null; observacoes: string }): Promise<Entrega>;
  /** vídeo vai inteiro (sem base64); progresso de 0 a 1 */
  enviarVideoEntrega(movId: string, arquivo: File, progresso?: (p: number) => void): Promise<Entrega>;
  listarFotosEquip(frota: string): Promise<FotoEquipamento[]>;
  /** foto em JPEG base64 (já reduzida) */
  enviarFotoEquip(frota: string, arquivo: string, legenda: string): Promise<FotoEquipamento>;
  apagarFotoEquip(id: string): Promise<{ ok: boolean }>;
  lerAutentique(): Promise<IntegracaoAutentique>;
  salvarAutentique(d: Partial<Omit<IntegracaoAutentique, 'configurado' | 'final' | 'conta'>> & { token?: string; apagarToken?: boolean }): Promise<IntegracaoAutentique>;
  testarAutentique(): Promise<IntegracaoAutentique>;
  mandarParaAssinar(d: {
    clienteId: string;
    frotas: string[];
    arquivo: string;
    nome: string;
    cliente: { nome: string; email: string };
    testemunhaCliente: { nome: string; email: string };
    testemunhaLucminas: { nome: string; email: string };
    mensagem: string;
  }): Promise<EnvioContrato>;
  listarEnviosContrato(): Promise<EnvioContrato[]>;
  atualizarEnviosContrato(): Promise<EnvioContrato[]>;
  linkAssinatura(envioId: string, publicId: string): Promise<{ link: string }>;
  reenviarAssinatura(envioId: string): Promise<{ ok: boolean; reenviados: number }>;
  cancelarAssinatura(envioId: string): Promise<EnvioContrato>;
  /** anexa o contrato assinado (PDF/JPG/PNG em base64) às máquinas; já marca como assinado */
  anexarContrato(d: { clienteId: string; frotas: string[]; arquivo: string; nome: string; tipo?: TipoDocContrato; descricao?: string; movId?: string }): Promise<ArquivoContrato>;
  pastaCliente(clienteId: string): Promise<PastaCliente>;
  acompanhamentoContratos(): Promise<{ registros: RegistroContrato[]; status: StatusContrato[] }>;
  alertasContratos(): Promise<{ pendencias: number; retornos: number }>;
  registrarNoContrato(d: { clienteId: string; chave: string; assunto: RegistroContrato['assunto']; tipo: 'contato' | 'pendencia'; texto: string; canal?: string; contato?: string; proximaData?: string | null }): Promise<RegistroContrato>;
  resolverPendenciaContrato(id: string, resolucao: string, desfazer?: boolean): Promise<RegistroContrato>;
  mudarStatusContrato(d: { clienteId: string; chave: string; renovacao?: EtapaRenovacao; reajuste?: EtapaReajuste; reajustePercentual?: number | null }): Promise<StatusContrato>;
  enviarDocumentoCliente(clienteId: string, arquivo: string, nome: string, descricao: string): Promise<DocumentoCliente>;
  apagarDocumentoCliente(id: string): Promise<{ ok: boolean }>;
  /** fatura enviada por fora do sistema: fica no histórico e conta como faturada */
  lancarFaturaManual(d: { clienteId: string; referencia: string; data: string; numero: string; observacao: string }): Promise<Envio>;
  /** mais uma observação numa movimentação já lançada */
  adicionarNotaMov(id: string, texto: string, urgente: boolean): Promise<Movimentacao>;
  /** app do dono: evolução mês a mês */
  fotosMensais(): Promise<FotoMensal[]>;
  listarPropostas(): Promise<Proposta[]>;
  proporAlteracao(input: ClienteInput): Promise<void>;
  decidirProposta(id: string, aprovar: boolean, motivo?: string): Promise<void>;
  lerConfig(): Promise<ConfigEmail>;
  salvarConfig(c: Partial<ConfigEmail>): Promise<ConfigEmail>;
  listarRegistro(): Promise<ItemLog[]>;
  listarOficina(): Promise<FrotaOficina[]>;
  colocarNaOficina(frota: string, observacao: string): Promise<FrotaOficina[]>;
  tirarDaOficina(frota: string): Promise<FrotaOficina[]>;
  listarConferencia(referencia: string): Promise<Conferencia[]>;
  marcarConferencia(referencia: string, c: { clienteId: string; frota: string; status: 'ok' | 'alterado'; observacao?: string }): Promise<Conferencia>;
  desmarcarConferencia(referencia: string, clienteId: string, frota: string): Promise<void>;

  // equipamentos e histórico de peças
  listarEquipamentos(): Promise<Equipamento[]>;
  salvarEquipamento(frota: string, dados: DadosEquipamento): Promise<Equipamento>;
  importarEquipamentos(lista: { frota: string; dados: DadosEquipamento }[]): Promise<{ novos: number; atualizados: number; iguais: number }>;
  historicoDaFrota(frota: string): Promise<PecaHistorico[]>;
  buscarHistorico(q: string, frota?: string): Promise<PecaHistorico[]>;
  gastosPorFrota(desde: string): Promise<{ frota: string; total: number; lancamentos: number; visitas: number; ultima: string }[]>;
  resumoHistorico(): Promise<{ origem: string; linhas: number; de: string; ate: string }[]>;
  importarHistorico(linhas: NovaPeca[]): Promise<{ linhas: number }>;

  // painel de manutenção
  listarPendencias(todas?: boolean): Promise<Pendencia[]>;
  criarPendencia(p: NovaPendencia): Promise<Pendencia>;
  resolverPendencia(id: number, resolver: boolean, resolucao?: string): Promise<Pendencia>;
  importarPendencias(lista: NovaPendencia[]): Promise<{ abertas: number; jaResolvidas: number }>;
  registrarVisita(frota: string, v: Visita): Promise<Equipamento>;

  // ordens de serviço
  listarOrdens(abertas?: boolean): Promise<Ordem[]>;
  buscarOrdem(id: string): Promise<Ordem>;
  tecnicosOS(): Promise<TecnicoOS[]>;
  criarOrdem(o: NovaOrdem): Promise<Ordem>;
  alterarOrdem(id: string, m: { tecnicoId?: number | null; agendadaPara?: string | null; descricao?: string; tipoVisita?: string }): Promise<Ordem>;
  checkinOrdem(id: string, local: Partial<LocalOS>): Promise<Ordem>;
  salvarExecucao(id: string, d: Partial<ExecucaoOS> & { aguardandoPeca?: boolean }): Promise<Ordem>;
  fotoOrdem(id: string, imagemBase64: string, campoId?: string): Promise<Ordem>;
  listarModelosOS(): Promise<ModeloOS[]>;
  listarExternos(): Promise<ServicoExterno[]>;
  criarExterno(d: DadosExterno): Promise<ServicoExterno>;
  alterarExterno(id: number, d: DadosExterno): Promise<ServicoExterno>;
  etapaExterno(id: number, etapa: EtapaExterno, obs: string): Promise<ServicoExterno>;
  criarModeloOS(m: Partial<ModeloOS>): Promise<ModeloOS>;
  salvarModeloOS(id: string, m: Partial<ModeloOS>): Promise<ModeloOS>;
  tirarFotoOrdem(id: string, nome: string): Promise<Ordem>;
  assinarOrdem(id: string, imagemBase64: string, nome: string): Promise<Ordem>;
  concluirOrdem(id: string, local: Partial<LocalOS>): Promise<Ordem>;
  devolverOrdem(id: string): Promise<Ordem>;
  cancelarOrdem(id: string, motivo: string): Promise<Ordem>;
  encerrarOrdem(id: string, d: { proximaPreventiva: number | null; enviar: boolean; pdf?: string; para?: string[] }): Promise<ResultadoRelatorio>;
  enviarRelatorioOrdem(id: string, pdf: string, para?: string[]): Promise<ResultadoRelatorio>;

  // usuários e permissões (administração)
  listarPerfis(): Promise<PerfilAcesso[]>;
  criarPerfil(p: Omit<PerfilAcesso, 'id' | 'padrao'>): Promise<PerfilAcesso>;
  salvarPerfil(p: PerfilAcesso): Promise<PerfilAcesso>;
  apagarPerfil(id: string): Promise<void>;
  listarUsuariosAdmin(): Promise<UsuarioAdmin[]>;
  listarCopias(): Promise<{ arquivo: string; bytes: number }[]>;
  criarUsuario(u: { email: string; nome: string; chamar: string; perfil: string; senha: string }): Promise<UsuarioAdmin>;
  alterarUsuario(id: number, mudanca: { nome?: string; chamar?: string; perfil?: string; ativo?: boolean; senha?: string }): Promise<UsuarioAdmin>;

  listarEnvios(): Promise<Envio[]>;
  /** Envia um e-mail (SMTP) e salva a cópia em Enviados (IMAP). */
  enviar(pedido: EnvioPedido): Promise<Envio>;
  reenviar(envioId: string): Promise<Envio>;
  /** tenta de novo gravar a cópia de um envio na pasta Enviados */
  copiarEnviados(envioId: string): Promise<Envio>;
  /** manda a fatura só para quem está logado, para conferir como chega */
  testarEnvio(pedido: EnvioPedido): Promise<ResultadoTeste>;
  situacaoEnvio(): Promise<SituacaoEnvio>;
  /** olha a caixa de entrada agora (devoluções e confirmações de leitura) */
  verificarCaixa(): Promise<{ lidas: number; atualizados: number; ultimaVerificacao: string | null }>;
  /** e-mails que chegaram na caixa das faturas */
  caixaEntrada(): Promise<{ emails: EmailRecebido[]; ultimaVerificacao: string | null }>;
  okEmails(ids: string[], desfazer?: boolean): Promise<{ alterados: number }>;
}

export const MODO_DEMO = import.meta.env.VITE_API !== 'http';

export const api: Api = MODO_DEMO ? mockApi : httpApi;
