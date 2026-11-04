import pb from '@/lib/pocketbase/client'
import { formatCurrency, formatDate } from '@/lib/formatters'
import { apenasDigitos, formatarCnpj, validarCnpj, buscarCnpj } from '@/lib/brasilApi'

export type ModeloDocumentoFiscal = 'nfe' | 'nfce' | 'cte' | 'nfse' | 'outro'
export type StatusNotaFornecedor = 'pendente' | 'conferida' | 'divergente' | 'devolvida'

export const MODELO_LABELS: Record<ModeloDocumentoFiscal, string> = {
  nfe: 'NF-e (produto)',
  nfce: 'NFC-e (consumidor)',
  cte: 'CT-e (frete)',
  nfse: 'NFS-e (serviço)',
  outro: 'Outro',
}

export const STATUS_LABELS: Record<StatusNotaFornecedor, string> = {
  pendente: 'Pendente',
  conferida: 'Conferida',
  divergente: 'Divergente',
  devolvida: 'Devolvida',
}

export interface ItemNotaFornecedor {
  codigo?: string
  descricao: string
  unidade?: string
  quantidade: number
  valor_unitario: number
  valor_total: number
  ncm?: string
  cfop?: string
}

export interface NotaFornecedor {
  id: string
  empresa_id: string
  fornecedor_id?: string
  fornecedor_nome?: string
  fornecedor_cnpj?: string
  numero?: string
  serie?: string
  chave_acesso?: string
  modelo?: ModeloDocumentoFiscal
  data_emissao?: string
  valor_total: number
  valor_produtos?: number
  valor_frete?: number
  valor_desconto?: number
  itens?: ItemNotaFornecedor[]
  status: StatusNotaFornecedor
  data_conferencia?: string
  conferido_por?: string
  conta_pagar_id?: string
  observacoes?: string
  xml_nome?: string
  created: string
  updated: string
  expand?: {
    fornecedor_id?: { id: string; nome: string; cnpj_cpf?: string }
    conta_pagar_id?: {
      id: string
      descricao: string
      valor: number
      vencimento: string
      status: string
    }
  }
}

export interface CreateNotaFornecedorPayload {
  empresa_id: string
  fornecedor_id?: string | null
  fornecedor_nome?: string
  fornecedor_cnpj?: string
  numero?: string
  serie?: string
  chave_acesso?: string
  modelo?: ModeloDocumentoFiscal
  data_emissao?: string
  valor_total: number
  valor_produtos?: number
  valor_frete?: number
  valor_desconto?: number
  itens?: ItemNotaFornecedor[]
  status?: StatusNotaFornecedor
  data_conferencia?: string
  conferido_por?: string
  conta_pagar_id?: string | null
  observacoes?: string
  xml_nome?: string
}

export type UpdateNotaFornecedorPayload = Partial<CreateNotaFornecedorPayload>

/* ------------------------------------------------------------------ */
/* Chave de acesso                                                     */
/* ------------------------------------------------------------------ */

/**
 * Valida uma chave de acesso de DF-e (44 dígitos) pelo dígito verificador (módulo 11).
 * Composição: UF(2) AAMM(4) CNPJ(14) MOD(2) SERIE(3) NNF(9) TPEMIS(1) CNF(8) DV(1)
 */
export function validarChaveAcesso(chave: string): { valida: boolean; motivo?: string } {
  const limpa = apenasDigitos(chave)
  if (!limpa) return { valida: false, motivo: 'Chave vazia.' }
  if (limpa.length !== 44) {
    return { valida: false, motivo: `A chave deve ter 44 dígitos (informados: ${limpa.length}).` }
  }

  let soma = 0
  let peso = 2
  for (let i = 42; i >= 0; i--) {
    soma += Number(limpa.charAt(i)) * peso
    peso = peso === 9 ? 2 : peso + 1
  }
  const resto = soma % 11
  const dv = resto === 0 || resto === 1 ? 0 : 11 - resto
  const dvInformado = Number(limpa.charAt(43))

  if (dv !== dvInformado) {
    return {
      valida: false,
      motivo: `Dígito verificador não confere (esperado ${dv}, informado ${dvInformado}).`,
    }
  }

  return { valida: true }
}

/** Extrai UF, ano/mês, CNPJ do emitente, modelo, série e número a partir da chave. */
export function decomporChaveAcesso(chave: string) {
  const c = apenasDigitos(chave)
  if (c.length !== 44) return null
  return {
    uf: c.slice(0, 2),
    anoMes: c.slice(2, 6),
    cnpjEmitente: c.slice(6, 20),
    modelo: c.slice(20, 22),
    serie: c.slice(22, 25),
    numero: c.slice(25, 34),
    tipoEmissao: c.slice(34, 35),
    codigoNumerico: c.slice(35, 43),
    digitoVerificador: c.slice(43, 44),
  }
}

/** Formata a chave em grupos de 4 dígitos para leitura humana. */
export function formatarChaveAcesso(chave?: string | null): string {
  const c = apenasDigitos(chave || '')
  if (!c) return ''
  return c.replace(/(\d{4})(?=\d)/g, '$1 ')
}

/* ------------------------------------------------------------------ */
/* Leitura do XML                                                      */
/* ------------------------------------------------------------------ */

export interface DadosXmlFiscal {
  chave_acesso?: string
  numero?: string
  serie?: string
  modelo?: ModeloDocumentoFiscal
  data_emissao?: string
  fornecedor_cnpj?: string
  fornecedor_nome?: string
  valor_total: number
  valor_produtos?: number
  valor_frete?: number
  valor_desconto?: number
  itens: ItemNotaFornecedor[]
  avisos: string[]
}

function apenasTexto(valor?: string | null): string {
  return (valor || '').replace(/\s+/g, ' ').trim()
}

/** Converte "1.234,56" ou "1234.56" em número. */
export function converterNumero(valor: string | number | null | undefined): number {
  if (typeof valor === 'number') return isNaN(valor) ? 0 : valor
  const s = (valor || '')
    .toString()
    .replace(/[^\d,.-]/g, '')
    .trim()
  if (!s) return 0
  const temVirgula = s.includes(',')
  const temPonto = s.includes('.')
  let normalizado = s
  if (temVirgula && temPonto) {
    normalizado = s.replace(/\./g, '').replace(',', '.')
  } else if (temVirgula) {
    normalizado = s.replace(',', '.')
  }
  const n = Number(normalizado)
  return isNaN(n) ? 0 : n
}

/** Busca o texto do primeiro elemento com o nome informado, ignorando namespace/prefixo. */
function textoTag(raiz: Element | Document, nomes: string | string[]): string {
  const lista = Array.isArray(nomes) ? nomes : [nomes]
  const elementos = raiz.getElementsByTagName('*')
  for (const nome of lista) {
    for (let i = 0; i < elementos.length; i++) {
      const el = elementos[i]
      const local = el.localName || el.nodeName.split(':').pop() || ''
      if (local === nome) return apenasTexto(el.textContent)
    }
  }
  return ''
}

/**
 * Lê um valor SOMENTE dentro de um bloco (ex.: ICMSTot, total, vPrest).
 * vProd/vFrete também existem por item — pegar o primeiro do documento
 * devolveria o valor do primeiro produto, não o total da nota.
 */
function numeroNoBloco(doc: Document, blocos: string[], campos: string[]): number {
  const elementos = doc.getElementsByTagName('*')
  for (let i = 0; i < elementos.length; i++) {
    const el = elementos[i]
    const local = el.localName || el.nodeName.split(':').pop() || ''
    if (!blocos.includes(local)) continue
    const filhos = el.getElementsByTagName('*')
    for (let j = 0; j < filhos.length; j++) {
      const filho = filhos[j]
      const nomeFilho = filho.localName || filho.nodeName.split(':').pop() || ''
      if (campos.includes(nomeFilho)) {
        const n = converterNumero(apenasTexto(filho.textContent))
        if (n) return n
      }
    }
  }
  return 0
}

/** Converte dhEmi (2026-11-04T10:00:00-03:00) em YYYY-MM-DD. */
function normalizarData(iso?: string): string {
  const valor = (iso || '').trim()
  if (!valor) return ''
  if (/^\d{4}-\d{2}-\d{2}/.test(valor)) return valor.slice(0, 10)
  const br = valor.match(/^(\d{2})\/(\d{2})\/(\d{4})/)
  if (br) return `${br[3]}-${br[2]}-${br[1]}`
  return ''
}

/**
 * Lê um XML de NF-e / nfeProc / CT-e e devolve os campos já preenchidos.
 * Usa DOMParser do navegador — sem dependências externas.
 */
export function lerXmlNotaFiscal(xml: string): DadosXmlFiscal {
  const avisos: string[] = []
  const resultado: DadosXmlFiscal = { valor_total: 0, itens: [], avisos }

  if (!xml || !xml.trim()) {
    avisos.push('XML vazio.')
    return resultado
  }

  let doc: Document
  try {
    doc = new DOMParser().parseFromString(xml, 'text/xml')
  } catch {
    avisos.push('Não foi possível interpretar o arquivo como XML.')
    return resultado
  }

  if (doc.getElementsByTagName('parsererror').length > 0) {
    avisos.push('Arquivo XML inválido (erro de formatação).')
    return resultado
  }

  // Chave de acesso: atributo Id de infNFe ("NFe44digitos") ou campo chNFe (protocolo)
  let chave = ''
  const todos = doc.getElementsByTagName('*')
  for (let i = 0; i < todos.length; i++) {
    const el = todos[i]
    const local = el.localName || ''
    if (local === 'infNFe' || local === 'infCte') {
      const digitos = apenasDigitos(el.getAttribute('Id') || '')
      if (digitos.length === 44) {
        chave = digitos
        break
      }
    }
  }
  if (!chave) {
    const chNFe = apenasDigitos(textoTag(doc, ['chNFe', 'chCte']))
    if (chNFe.length === 44) chave = chNFe
  }
  if (chave) resultado.chave_acesso = chave
  else avisos.push('Chave de acesso não encontrada no XML.')

  // Identificação
  const numero = textoTag(doc, 'nNF') || textoTag(doc, 'nCT')
  if (numero) resultado.numero = numero.replace(/^0+/, '') || '0'
  const serie = textoTag(doc, 'serie')
  if (serie) resultado.serie = serie

  const mod = textoTag(doc, 'mod')
  if (mod === '55') resultado.modelo = 'nfe'
  else if (mod === '65') resultado.modelo = 'nfce'
  else if (mod === '57') resultado.modelo = 'cte'
  else if (chave) {
    const modeloChave = decomporChaveAcesso(chave)?.modelo
    resultado.modelo =
      modeloChave === '55'
        ? 'nfe'
        : modeloChave === '65'
          ? 'nfce'
          : modeloChave === '57'
            ? 'cte'
            : 'outro'
  }

  const dataEmissao = normalizarData(textoTag(doc, ['dhEmi', 'dEmi', 'dhEvento']))
  if (dataEmissao) resultado.data_emissao = dataEmissao

  // Emitente
  const cnpjEmitente =
    apenasDigitos(textoTag(doc, 'CNPJ')) ||
    (chave ? decomporChaveAcesso(chave)?.cnpjEmitente || '' : '')
  if (cnpjEmitente.length === 14) resultado.fornecedor_cnpj = formatarCnpj(cnpjEmitente)
  const nomeEmitente = textoTag(doc, 'xNome')
  if (nomeEmitente) resultado.fornecedor_nome = nomeEmitente

  // Totais — lidos do bloco de totais, senão cairia no primeiro item
  resultado.valor_produtos = numeroNoBloco(doc, ['ICMSTot', 'total'], ['vProd']) || undefined
  resultado.valor_frete = numeroNoBloco(doc, ['ICMSTot', 'total'], ['vFrete']) || undefined
  resultado.valor_desconto = numeroNoBloco(doc, ['ICMSTot', 'total'], ['vDesc']) || undefined
  const vNF =
    numeroNoBloco(doc, ['ICMSTot', 'total'], ['vNF']) ||
    numeroNoBloco(doc, ['vPrest'], ['vTPrest', 'vTotal'])
  resultado.valor_total =
    vNF ||
    (resultado.valor_produtos || 0) + (resultado.valor_frete || 0) - (resultado.valor_desconto || 0)

  // Itens (det/prod)
  for (let i = 0; i < todos.length; i++) {
    const det = todos[i]
    const local = det.localName || ''
    if (local !== 'det') continue
    const item: ItemNotaFornecedor = {
      descricao: '',
      quantidade: 0,
      valor_unitario: 0,
      valor_total: 0,
    }
    const campos = det.getElementsByTagName('*')
    for (let j = 0; j < campos.length; j++) {
      const campo = campos[j]
      const nome = campo.localName || ''
      const texto = apenasTexto(campo.textContent)
      if (nome === 'cProd') item.codigo = texto
      else if (nome === 'xProd') item.descricao = texto
      else if ((nome === 'uCom' || nome === 'uTrib') && !item.unidade) item.unidade = texto
      else if ((nome === 'qCom' || nome === 'qTrib') && !item.quantidade)
        item.quantidade = converterNumero(texto)
      else if ((nome === 'vUnCom' || nome === 'vUnTrib') && !item.valor_unitario)
        item.valor_unitario = converterNumero(texto)
      else if (nome === 'vProd' && !item.valor_total) item.valor_total = converterNumero(texto)
      else if (nome === 'NCM') item.ncm = texto
      else if (nome === 'CFOP') item.cfop = texto
    }
    if (item.descricao || item.valor_total > 0) {
      if (!item.valor_total && item.quantidade && item.valor_unitario) {
        item.valor_total = Number((item.quantidade * item.valor_unitario).toFixed(2))
      }
      resultado.itens.push(item)
    }
  }

  if (!resultado.itens.length) {
    avisos.push('Nenhum item (det/prod) encontrado — confira os valores manualmente.')
  }
  if (!resultado.valor_total) avisos.push('Valor total não encontrado no XML.')

  return resultado
}

/* ------------------------------------------------------------------ */
/* Conferência                                                         */
/* ------------------------------------------------------------------ */

export type NivelConferencia = 'ok' | 'alerta' | 'erro'

export interface ChecagemConferencia {
  chave: string
  titulo: string
  detalhe: string
  nivel: NivelConferencia
}

export interface ResultadoConferencia {
  checagens: ChecagemConferencia[]
  erros: number
  alertas: number
  statusSugerido: StatusNotaFornecedor
}

const TOLERANCIA_VALOR = 0.05 // 5 centavos

/**
 * Confere a nota contra: chave de acesso, CNPJ do emitente (e situação na
 * Receita), soma dos itens e o título a pagar vinculado.
 */
export function conferirNota(
  nota: Pick<
    NotaFornecedor,
    | 'chave_acesso'
    | 'fornecedor_cnpj'
    | 'valor_total'
    | 'valor_frete'
    | 'valor_desconto'
    | 'itens'
    | 'data_emissao'
  >,
  contexto?: {
    fornecedorCadastradoCnpj?: string
    fornecedorCadastradoNome?: string
    contaPagar?: { valor: number; vencimento: string; descricao: string } | null
    situacaoCadastralCnpj?: string | null
  },
): ResultadoConferencia {
  const checagens: ChecagemConferencia[] = []
  let erros = 0
  let alertas = 0

  // 1. Chave de acesso
  if (!nota.chave_acesso) {
    checagens.push({
      chave: 'chave',
      titulo: 'Chave de acesso',
      detalhe: 'Nota sem chave de acesso (comum em NFS-e antiga ou lançamento manual).',
      nivel: 'alerta',
    })
    alertas++
  } else {
    const v = validarChaveAcesso(nota.chave_acesso)
    if (v.valida) {
      checagens.push({
        chave: 'chave',
        titulo: 'Chave de acesso',
        detalhe: `44 dígitos e dígito verificador conferem (${formatarChaveAcesso(nota.chave_acesso)}).`,
        nivel: 'ok',
      })
    } else {
      checagens.push({
        chave: 'chave',
        titulo: 'Chave de acesso inválida',
        detalhe: v.motivo || 'Chave não confere.',
        nivel: 'erro',
      })
      erros++
    }
  }

  // 2. CNPJ do emitente x cadastro
  const cnpjNota = apenasDigitos(nota.fornecedor_cnpj || '')
  if (cnpjNota.length === 14) {
    if (!validarCnpj(cnpjNota)) {
      checagens.push({
        chave: 'cnpj',
        titulo: 'CNPJ do emitente',
        detalhe: `CNPJ ${formatarCnpj(cnpjNota)} não passa na validação dos dígitos verificadores.`,
        nivel: 'erro',
      })
      erros++
    } else if (contexto?.fornecedorCadastradoCnpj) {
      const cnpjCadastro = apenasDigitos(contexto.fornecedorCadastradoCnpj)
      if (cnpjCadastro && cnpjCadastro !== cnpjNota) {
        checagens.push({
          chave: 'cnpj',
          titulo: 'CNPJ divergente do cadastro',
          detalhe: `Nota emitida por ${formatarCnpj(cnpjNota)}; fornecedor cadastrado é ${formatarCnpj(cnpjCadastro)} (${contexto.fornecedorCadastradoNome || 'sem nome'}).`,
          nivel: 'erro',
        })
        erros++
      } else {
        checagens.push({
          chave: 'cnpj',
          titulo: 'CNPJ do emitente',
          detalhe: `${formatarCnpj(cnpjNota)} confere com o fornecedor cadastrado.`,
          nivel: 'ok',
        })
      }
    } else {
      checagens.push({
        chave: 'cnpj',
        titulo: 'CNPJ do emitente',
        detalhe: `${formatarCnpj(cnpjNota)} válido — fornecedor ainda não vinculado no cadastro.`,
        nivel: 'alerta',
      })
      alertas++
    }

    if (contexto?.situacaoCadastralCnpj) {
      const situacao = contexto.situacaoCadastralCnpj.toUpperCase()
      if (situacao.includes('ATIVA')) {
        checagens.push({
          chave: 'situacao',
          titulo: 'Situação na Receita',
          detalhe: `Situação cadastral: ${contexto.situacaoCadastralCnpj}.`,
          nivel: 'ok',
        })
      } else {
        checagens.push({
          chave: 'situacao',
          titulo: 'Situação cadastral irregular',
          detalhe: `Emitente com situação "${contexto.situacaoCadastralCnpj}" na Receita Federal — não aceite a nota sem regularização.`,
          nivel: 'erro',
        })
        erros++
      }
    }
  } else {
    checagens.push({
      chave: 'cnpj',
      titulo: 'CNPJ do emitente',
      detalhe: 'CNPJ não informado — impossível comparar com o cadastro.',
      nivel: 'alerta',
    })
    alertas++
  }

  // 3. Soma dos itens x total
  const itens = nota.itens || []
  if (itens.length > 0) {
    const somaItens = itens.reduce((acc, it) => acc + (Number(it.valor_total) || 0), 0)
    const totalCalculado =
      somaItens + (Number(nota.valor_frete) || 0) - (Number(nota.valor_desconto) || 0)
    const diferenca = Math.abs(totalCalculado - (Number(nota.valor_total) || 0))

    if (diferenca <= TOLERANCIA_VALOR) {
      checagens.push({
        chave: 'itens',
        titulo: 'Soma dos itens',
        detalhe: `${itens.length} item(ns) somam ${formatCurrency(totalCalculado)} e fecham com o total da nota.`,
        nivel: 'ok',
      })
    } else {
      checagens.push({
        chave: 'itens',
        titulo: 'Soma dos itens divergente',
        detalhe: `Itens + frete − desconto = ${formatCurrency(totalCalculado)}, mas o total declarado é ${formatCurrency(nota.valor_total)} (diferença de ${formatCurrency(diferenca)}).`,
        nivel: 'erro',
      })
      erros++
    }
  } else {
    checagens.push({
      chave: 'itens',
      titulo: 'Itens da nota',
      detalhe: 'Nota sem itens detalhados — confira o valor contra o XML ou o DANFE.',
      nivel: 'alerta',
    })
    alertas++
  }

  // 4. Título a pagar vinculado
  if (contexto?.contaPagar) {
    const titulo = contexto.contaPagar
    const diferenca = Math.abs(Number(titulo.valor || 0) - (Number(nota.valor_total) || 0))
    if (diferenca <= TOLERANCIA_VALOR) {
      checagens.push({
        chave: 'titulo',
        titulo: 'Título a pagar',
        detalhe: `"${titulo.descricao}" com vencimento em ${formatDate(titulo.vencimento)} bate com o valor da nota.`,
        nivel: 'ok',
      })
    } else {
      checagens.push({
        chave: 'titulo',
        titulo: 'Valor diferente do título',
        detalhe: `Título "${titulo.descricao}" está em ${formatCurrency(titulo.valor)} e a nota em ${formatCurrency(nota.valor_total)} (diferença de ${formatCurrency(diferenca)}).`,
        nivel: 'erro',
      })
      erros++
    }
  } else {
    checagens.push({
      chave: 'titulo',
      titulo: 'Título a pagar',
      detalhe: 'Nota ainda não vinculada a uma conta a pagar.',
      nivel: 'alerta',
    })
    alertas++
  }

  // 5. Emissão futura
  if (nota.data_emissao) {
    const hoje = new Date().toISOString().slice(0, 10)
    if (nota.data_emissao.slice(0, 10) > hoje) {
      checagens.push({
        chave: 'emissao',
        titulo: 'Data de emissão futura',
        detalhe: `A nota está datada em ${formatDate(nota.data_emissao)}, depois de hoje.`,
        nivel: 'erro',
      })
      erros++
    }
  }

  return {
    checagens,
    erros,
    alertas,
    statusSugerido: erros > 0 ? 'divergente' : 'conferida',
  }
}

/* ------------------------------------------------------------------ */
/* Serviço                                                             */
/* ------------------------------------------------------------------ */

export const notasFornecedorService = {
  async listar(empresaId: string): Promise<NotaFornecedor[]> {
    return pb.collection('notas_fornecedor').getFullList<NotaFornecedor>({
      filter: `empresa_id = '${empresaId}'`,
      sort: '-data_emissao,-created',
      expand: 'fornecedor_id,conta_pagar_id',
    })
  },

  async criar(payload: CreateNotaFornecedorPayload): Promise<NotaFornecedor> {
    return pb
      .collection('notas_fornecedor')
      .create<NotaFornecedor>(
        { status: 'pendente', ...payload },
        { expand: 'fornecedor_id,conta_pagar_id' },
      )
  },

  async atualizar(id: string, payload: UpdateNotaFornecedorPayload): Promise<NotaFornecedor> {
    return pb.collection('notas_fornecedor').update<NotaFornecedor>(id, payload, {
      expand: 'fornecedor_id,conta_pagar_id',
    })
  },

  async excluir(id: string): Promise<boolean> {
    return pb.collection('notas_fornecedor').delete(id)
  },

  /** Verifica se a chave já foi lançada nesta empresa (evita nota duplicada). */
  async buscarPorChave(empresaId: string, chave: string): Promise<NotaFornecedor | null> {
    const limpa = apenasDigitos(chave)
    if (limpa.length !== 44) return null
    try {
      const lista = await pb.collection('notas_fornecedor').getFullList<NotaFornecedor>({
        filter: `empresa_id = '${empresaId}' && chave_acesso = '${limpa}'`,
        limit: 1,
      })
      return lista[0] || null
    } catch {
      return null
    }
  },

  /** Consulta a situação cadastral do emitente na Receita (via BrasilAPI). */
  async consultarEmitente(cnpj: string): Promise<{ razaoSocial: string; situacao: string } | null> {
    try {
      const dados = await buscarCnpj(cnpj)
      return {
        razaoSocial: dados.razaoSocial || dados.nomeFantasia || '',
        situacao: dados.situacaoCadastral || 'Não informada',
      }
    } catch {
      return null
    }
  },
}
