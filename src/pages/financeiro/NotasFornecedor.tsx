import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useCompany } from '@/contexts/CompanyContext'
import { useAuth } from '@/contexts/AuthContext'
import pb from '@/lib/pocketbase/client'
import { useRealtime } from '@/hooks/use-realtime'
import { formatCurrency, formatDate } from '@/lib/formatters'
import { apenasDigitos, formatarCnpj, formatarCpfCnpj, buscarCnpj } from '@/lib/brasilApi'
import { FiltroPeriodoBar } from '@/components/financeiro/FiltroPeriodoBar'
import { ComboboxPesquisavel } from '@/components/ui/ComboboxPesquisavel'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Textarea } from '@/components/ui/textarea'
import { Checkbox } from '@/components/ui/checkbox'
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetFooter } from '@/components/ui/sheet'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { toast } from '@/hooks/use-toast'
import { estaDentroDoPeriodo, calcularDatasPeriodoRapido } from '@/lib/periodo'
import { fiscalService } from '@/services/fiscal'
import { useDebounce } from '@/hooks/useDebounce'
import type { Fornecedor, PlanoConta, CentroCusto, ContaPagar } from '@/types/erp'
import {
  notasFornecedorService,
  lerXmlNotaFiscal,
  conferirNota,
  validarChaveAcesso,
  decomporChaveAcesso,
  formatarChaveAcesso,
  converterNumero,
  MODELO_LABELS,
  STATUS_LABELS,
  type NotaFornecedor,
  type ItemNotaFornecedor,
  type ModeloDocumentoFiscal,
  type StatusNotaFornecedor,
  type DadosXmlFiscal,
} from '@/services/notasFornecedor'
import {
  FileCheck2,
  FileWarning,
  Upload,
  Search,
  Plus,
  Trash2,
  Edit2,
  Link2,
  ShieldCheck,
  ShieldAlert,
  ShieldX,
  Loader2,
  X,
  Receipt,
  ExternalLink,
  RefreshCw,
  Info,
  CloudDownload,
} from 'lucide-react'

const ITEM_VAZIO: ItemNotaFornecedor = {
  descricao: '',
  unidade: 'un',
  quantidade: 0,
  valor_unitario: 0,
  valor_total: 0,
}

const STATUS_BADGE: Record<StatusNotaFornecedor, string> = {
  pendente: 'bg-amber-50 text-amber-800 border-amber-200',
  conferida: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  divergente: 'bg-red-50 text-red-800 border-red-200',
  devolvida: 'bg-gray-100 text-gray-700 border-gray-300',
}

function hojeInput(): string {
  return new Date().toISOString().slice(0, 10)
}

function isoDeData(valor: string): string {
  const base = valor || hojeInput()
  return new Date(`${base}T12:00:00Z`).toISOString()
}

export default function NotasFornecedor() {
  const { currentEmpresa, canEdit, isReadOnly } = useCompany()
  const { user } = useAuth()

  const [notas, setNotas] = useState<NotaFornecedor[]>([])
  const [fornecedores, setFornecedores] = useState<Fornecedor[]>([])
  const [categorias, setCategorias] = useState<PlanoConta[]>([])
  const [centrosCusto, setCentrosCusto] = useState<CentroCusto[]>([])
  const [contasPagar, setContasPagar] = useState<ContaPagar[]>([])
  const [loading, setLoading] = useState(false)

  // Filtros
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebounce(search, 250)
  const [sincronizandoSefaz, setSincronizandoSefaz] = useState(false)
  const [statusFiltro, setStatusFiltro] = useState<'todas' | StatusNotaFornecedor>('todas')
  const [opcaoPeriodo, setOpcaoPeriodo] = useState('este_mes')
  const [dataInicio, setDataInicio] = useState('')
  const [dataFim, setDataFim] = useState('')

  // Drawer
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const [fornecedorId, setFornecedorId] = useState('')
  const [fornecedorNome, setFornecedorNome] = useState('')
  const [fornecedorCnpj, setFornecedorCnpj] = useState('')
  const [numero, setNumero] = useState('')
  const [serie, setSerie] = useState('')
  const [chaveAcesso, setChaveAcesso] = useState('')
  const [modelo, setModelo] = useState<ModeloDocumentoFiscal>('nfe')
  const [dataEmissao, setDataEmissao] = useState(hojeInput())
  const [valorTotal, setValorTotal] = useState('')
  const [valorFrete, setValorFrete] = useState('')
  const [valorDesconto, setValorDesconto] = useState('')
  const [itens, setItens] = useState<ItemNotaFornecedor[]>([])
  const [statusNota, setStatusNota] = useState<StatusNotaFornecedor>('pendente')
  const [observacoes, setObservacoes] = useState('')
  const [xmlNome, setXmlNome] = useState('')

  // Título a pagar
  const [contaPagarId, setContaPagarId] = useState('')
  const [criarTitulo, setCriarTitulo] = useState(true)
  const [vencimentoTitulo, setVencimentoTitulo] = useState(hojeInput())
  const [categoriaTitulo, setCategoriaTitulo] = useState('')
  const [centroTitulo, setCentroTitulo] = useState('')

  // CNPJ
  const [situacaoCnpj, setSituacaoCnpj] = useState<string | null>(null)
  const [consultandoCnpj, setConsultandoCnpj] = useState(false)

  // Importação em lote
  const [importOpen, setImportOpen] = useState(false)
  const [importando, setImportando] = useState(false)
  const [importPreview, setImportPreview] = useState<
    { nome: string; erro?: string; dados?: DadosXmlFiscal }[]
  >([])
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const loadData = useCallback(async () => {
    if (!currentEmpresa) return
    try {
      setLoading(true)
      const [ns, fs, cats, ccs, cps] = await Promise.all([
        notasFornecedorService.listar(currentEmpresa.id),
        pb.collection('fornecedores').getFullList<Fornecedor>({
          filter: `empresa_id = '${currentEmpresa.id}'`,
          sort: 'nome',
        }),
        pb
          .collection('plano_contas')
          .getFullList<PlanoConta>({
            filter: `empresa_id = '${currentEmpresa.id}' && ativa = true`,
            sort: 'codigo',
          })
          .catch(() => [] as PlanoConta[]),
        pb
          .collection('centros_custos')
          .getFullList<CentroCusto>({
            filter: `empresa_id = '${currentEmpresa.id}' && ativo = true`,
            sort: 'nome',
          })
          .catch(() => [] as CentroCusto[]),
        pb
          .collection('contas_pagar')
          .getList<ContaPagar>(1, 200, {
            filter: `empresa_id = '${currentEmpresa.id}' && status != 'Paga'`,
            sort: '-vencimento',
          })
          .then((r) => r.items)
          .catch(() => [] as ContaPagar[]),
      ])
      setNotas(ns)
      setFornecedores(fs)
      setCategorias(cats)
      setCentrosCusto(ccs)
      setContasPagar(cps)
    } catch (err) {
      console.error('Erro ao carregar notas de fornecedor:', err)
      toast({
        title: 'Não foi possível carregar as notas',
        description: 'Verifique a conexão e tente novamente.',
        variant: 'destructive',
      })
    } finally {
      setLoading(false)
    }
  }, [currentEmpresa])

  useRealtime('notas_fornecedor', () => loadData())

  useEffect(() => {
    loadData()
  }, [loadData])

  useEffect(() => {
    const { inicio, fim } = calcularDatasPeriodoRapido('este_mes')
    setDataInicio(inicio)
    setDataFim(fim)
  }, [])

  const notasFiltradas = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase()
    return notas.filter((n) => {
      if (statusFiltro !== 'todas' && n.status !== statusFiltro) return false
      if (!estaDentroDoPeriodo(n.data_emissao || n.created, dataInicio, dataFim)) return false
      if (!q) return true
      const alvo = [
        n.fornecedor_nome,
        n.fornecedor_cnpj,
        n.numero,
        n.serie,
        n.chave_acesso,
        n.observacoes,
        n.expand?.fornecedor_id?.nome,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      return alvo.includes(q)
    })
  }, [notas, statusFiltro, debouncedSearch, dataInicio, dataFim])

  const kpis = useMemo(() => {
    const soma = (lista: NotaFornecedor[]) =>
      lista.reduce((a, n) => a + (Number(n.valor_total) || 0), 0)
    const pendentes = notasFiltradas.filter((n) => n.status === 'pendente')
    const divergentes = notasFiltradas.filter((n) => n.status === 'divergente')
    const conferidas = notasFiltradas.filter((n) => n.status === 'conferida')
    return {
      pendentes: pendentes.length,
      valorPendente: soma(pendentes),
      divergentes: divergentes.length,
      valorDivergente: soma(divergentes),
      conferidas: conferidas.length,
      valorConferido: soma(conferidas),
      total: notasFiltradas.length,
      valorTotal: soma(notasFiltradas),
    }
  }, [notasFiltradas])

  const fornecedoresOptions = useMemo(
    () =>
      fornecedores.map((f) => ({
        id: f.id,
        label: f.nome,
        sublabel: f.cnpj_cpf || undefined,
        keywords: [f.email || '', f.cidade || ''],
      })),
    [fornecedores],
  )

  const contasPagarOptions = useMemo(
    () =>
      contasPagar.map((cp) => ({
        id: cp.id,
        label: `${cp.descricao} — ${formatCurrency(cp.valor)}`,
        sublabel: `Venc. ${formatDate(cp.vencimento)} • ${cp.status}`,
      })),
    [contasPagar],
  )

  const resetForm = () => {
    setEditingId(null)
    setFornecedorId('')
    setFornecedorNome('')
    setFornecedorCnpj('')
    setNumero('')
    setSerie('')
    setChaveAcesso('')
    setModelo('nfe')
    setDataEmissao(hojeInput())
    setValorTotal('')
    setValorFrete('')
    setValorDesconto('')
    setItens([])
    setStatusNota('pendente')
    setObservacoes('')
    setXmlNome('')
    setContaPagarId('')
    setCriarTitulo(true)
    setVencimentoTitulo(hojeInput())
    setCategoriaTitulo('')
    setCentroTitulo('')
    setSituacaoCnpj(null)
  }

  const openNova = () => {
    resetForm()
    setDrawerOpen(true)
  }

  const openEditar = (n: NotaFornecedor) => {
    setEditingId(n.id)
    setFornecedorId(n.fornecedor_id || '')
    setFornecedorNome(n.fornecedor_nome || n.expand?.fornecedor_id?.nome || '')
    setFornecedorCnpj(n.fornecedor_cnpj ? formatarCpfCnpj(n.fornecedor_cnpj) : '')
    setNumero(n.numero || '')
    setSerie(n.serie || '')
    setChaveAcesso(n.chave_acesso || '')
    setModelo(n.modelo || 'nfe')
    setDataEmissao(n.data_emissao ? n.data_emissao.slice(0, 10) : hojeInput())
    setValorTotal(n.valor_total ? String(n.valor_total) : '')
    setValorFrete(n.valor_frete ? String(n.valor_frete) : '')
    setValorDesconto(n.valor_desconto ? String(n.valor_desconto) : '')
    setItens(n.itens || [])
    setStatusNota(n.status)
    setObservacoes(n.observacoes || '')
    setXmlNome(n.xml_nome || '')
    setContaPagarId(n.conta_pagar_id || '')
    setCriarTitulo(!n.conta_pagar_id)
    setVencimentoTitulo(
      n.expand?.conta_pagar_id?.vencimento
        ? n.expand.conta_pagar_id.vencimento.slice(0, 10)
        : n.data_emissao
          ? n.data_emissao.slice(0, 10)
          : hojeInput(),
    )
    setCategoriaTitulo('')
    setCentroTitulo('')
    setSituacaoCnpj(null)
    setDrawerOpen(true)
  }

  const aplicarXml = (xml: string, nomeArquivo?: string) => {
    const dados = lerXmlNotaFiscal(xml)
    setXmlNome(nomeArquivo || xmlNome)
    if (dados.chave_acesso) setChaveAcesso(dados.chave_acesso)
    if (dados.numero) setNumero(dados.numero)
    if (dados.serie) setSerie(dados.serie)
    if (dados.modelo) setModelo(dados.modelo)
    if (dados.data_emissao) setDataEmissao(dados.data_emissao)
    if (dados.fornecedor_cnpj) {
      setFornecedorCnpj(formatarCnpj(dados.fornecedor_cnpj))
      const achado = fornecedores.find(
        (f) => apenasDigitos(f.cnpj_cpf || '') === apenasDigitos(dados.fornecedor_cnpj || ''),
      )
      if (achado) {
        setFornecedorId(achado.id)
        setFornecedorNome(achado.nome)
      } else if (dados.fornecedor_nome) {
        setFornecedorId('')
        setFornecedorNome(dados.fornecedor_nome)
      }
    }
    if (dados.valor_total) setValorTotal(String(dados.valor_total))
    if (dados.valor_frete) setValorFrete(String(dados.valor_frete))
    if (dados.valor_desconto) setValorDesconto(String(dados.valor_desconto))
    if (dados.itens.length) setItens(dados.itens)
    if (dados.avisos.length) {
      toast({
        title: 'XML lido com avisos',
        description: dados.avisos.join(' '),
        variant: 'destructive',
      })
    }
    return dados
  }

  const handleXmlFile = async (file: File) => {
    const texto = await file.text()
    aplicarXml(texto, file.name)
    toast({ title: 'XML importado para o formulário', description: file.name })
  }

  const analisarArquivos = async () => {
    const input = fileInputRef.current
    if (!input?.files?.length) {
      toast({ title: 'Selecione ao menos um XML', variant: 'destructive' })
      return
    }
    if (!currentEmpresa) return

    setImportando(true)
    const resultados: { nome: string; erro?: string; dados?: DadosXmlFiscal }[] = []

    for (const arquivo of Array.from(input.files)) {
      const texto = await arquivo.text()
      const dados = lerXmlNotaFiscal(texto)
      if (!dados.chave_acesso && !dados.valor_total) {
        resultados.push({ nome: arquivo.name, erro: dados.avisos[0] || 'XML sem dados fiscais.' })
        continue
      }
      const duplicada = dados.chave_acesso
        ? await notasFornecedorService.buscarPorChave(currentEmpresa.id, dados.chave_acesso)
        : null
      if (duplicada) {
        resultados.push({ nome: arquivo.name, erro: 'Nota já lançada (chave duplicada).', dados })
        continue
      }
      resultados.push({ nome: arquivo.name, dados })
    }

    setImportPreview(resultados)
    setImportando(false)
  }

  const confirmarImportacao = async () => {
    if (!currentEmpresa) return
    const validos = importPreview.filter((r) => r.dados && !r.erro)
    if (!validos.length) {
      toast({ title: 'Nenhum XML válido para importar', variant: 'destructive' })
      return
    }

    setImportando(true)
    let criadas = 0
    try {
      for (const r of validos) {
        const d = r.dados!
        if (d.chave_acesso) {
          const existe = await notasFornecedorService.buscarPorChave(
            currentEmpresa.id,
            d.chave_acesso,
          )
          if (existe) continue
        }
        const forn = d.fornecedor_cnpj
          ? fornecedores.find(
              (f) => apenasDigitos(f.cnpj_cpf || '') === apenasDigitos(d.fornecedor_cnpj || ''),
            )
          : undefined
        await notasFornecedorService.criar({
          empresa_id: currentEmpresa.id,
          fornecedor_id: forn?.id || null,
          fornecedor_nome: forn?.nome || d.fornecedor_nome,
          fornecedor_cnpj: d.fornecedor_cnpj,
          numero: d.numero,
          serie: d.serie,
          chave_acesso: d.chave_acesso,
          modelo: d.modelo,
          data_emissao: d.data_emissao ? isoDeData(d.data_emissao) : undefined,
          valor_total: d.valor_total,
          valor_produtos: d.valor_produtos,
          valor_frete: d.valor_frete,
          valor_desconto: d.valor_desconto,
          itens: d.itens,
          status: 'pendente',
          xml_nome: r.nome,
        })
        criadas++
      }

      toast({
        title: `${criadas} nota(s) importada(s)`,
        description:
          criadas > 0
            ? 'Entraram como PENDENTES. Use "Conferir" na lista para validar cada uma.'
            : 'Todas já estavam lançadas.',
      })
      setImportOpen(false)
      setImportPreview([])
      if (fileInputRef.current) fileInputRef.current.value = ''
      await loadData()
    } catch (err: any) {
      toast({
        title: 'Erro na importação',
        description: err?.message || 'Falha ao gravar as notas.',
        variant: 'destructive',
      })
    } finally {
      setImportando(false)
    }
  }

  const handleSalvar = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!currentEmpresa) return

    const total = converterNumero(valorTotal)
    if (!total || total <= 0) {
      toast({ title: 'Informe o valor total da nota', variant: 'destructive' })
      return
    }
    if (!fornecedorId && !fornecedorNome.trim()) {
      toast({ title: 'Informe o fornecedor (nome ou seleção)', variant: 'destructive' })
      return
    }

    try {
      setSaving(true)

      let finalFornecedorId = fornecedorId
      if (!finalFornecedorId) {
        const digitos = apenasDigitos(fornecedorCnpj)
        const existente = digitos
          ? fornecedores.find((f) => apenasDigitos(f.cnpj_cpf || '') === digitos)
          : undefined
        if (existente) {
          finalFornecedorId = existente.id
        } else if (fornecedorNome.trim()) {
          const criado = await pb.collection('fornecedores').create<Fornecedor>({
            empresa_id: currentEmpresa.id,
            nome: fornecedorNome.trim(),
            cnpj_cpf: fornecedorCnpj.trim() || undefined,
          })
          finalFornecedorId = criado.id
          toast({
            title: 'Fornecedor cadastrado',
            description: `${criado.nome} foi criado automaticamente no cadastro.`,
          })
        }
      }

      const payload = {
        empresa_id: currentEmpresa.id,
        fornecedor_id: finalFornecedorId || null,
        fornecedor_nome:
          fornecedores.find((f) => f.id === finalFornecedorId)?.nome || fornecedorNome.trim(),
        fornecedor_cnpj: apenasDigitos(fornecedorCnpj) ? formatarCnpj(fornecedorCnpj) : '',
        numero: numero.trim(),
        serie: serie.trim(),
        chave_acesso: apenasDigitos(chaveAcesso),
        modelo,
        data_emissao: dataEmissao ? isoDeData(dataEmissao) : undefined,
        valor_total: total,
        valor_frete: converterNumero(valorFrete) || 0,
        valor_desconto: converterNumero(valorDesconto) || 0,
        itens,
        status: statusNota,
        observacoes: observacoes.trim(),
        xml_nome: xmlNome || undefined,
        conta_pagar_id: contaPagarId || null,
        ...(statusNota === 'conferida' || statusNota === 'divergente'
          ? {
              data_conferencia: new Date().toISOString(),
              conferido_por: user?.name || user?.email || 'Usuário',
            }
          : {}),
      }

      let notaId = editingId
      if (editingId) {
        await notasFornecedorService.atualizar(editingId, payload)
      } else {
        const criada = await notasFornecedorService.criar(payload)
        notaId = criada.id
      }

      if (!contaPagarId && criarTitulo && total > 0) {
        const titulo = await pb.collection('contas_pagar').create<ContaPagar>({
          empresa_id: currentEmpresa.id,
          fornecedor_id: finalFornecedorId || undefined,
          descricao: `NF ${numero.trim() || 's/n'} — ${payload.fornecedor_nome || 'Fornecedor'}`,
          categoria_id: categoriaTitulo || undefined,
          centro_custo_id: centroTitulo || undefined,
          valor: total,
          vencimento: isoDeData(vencimentoTitulo),
          data_emissao: dataEmissao ? isoDeData(dataEmissao) : undefined,
          status: 'Aberta',
        })
        if (notaId) {
          await notasFornecedorService.atualizar(notaId, { conta_pagar_id: titulo.id })
        }
        toast({
          title: 'Título a pagar criado',
          description: `${formatCurrency(total)} com vencimento em ${formatDate(titulo.vencimento)}.`,
        })
      }

      toast({ title: editingId ? 'Nota atualizada' : 'Nota lançada' })
      setDrawerOpen(false)
      await loadData()
    } catch (err: any) {
      toast({
        title: 'Erro ao salvar a nota',
        description: err?.message || 'Verifique os campos e tente novamente.',
        variant: 'destructive',
      })
    } finally {
      setSaving(false)
    }
  }

  const handleConferir = async (n: NotaFornecedor) => {
    const fornecedorCad = fornecedores.find((f) => f.id === n.fornecedor_id)
    const titulo = n.expand?.conta_pagar_id
      ? {
          valor: n.expand.conta_pagar_id.valor,
          vencimento: n.expand.conta_pagar_id.vencimento,
          descricao: n.expand.conta_pagar_id.descricao,
        }
      : null

    let situacao: string | null = null
    if (n.fornecedor_cnpj && apenasDigitos(n.fornecedor_cnpj).length === 14) {
      setConsultandoCnpj(true)
      const emitente = await notasFornecedorService.consultarEmitente(n.fornecedor_cnpj)
      situacao = emitente?.situacao || null
      setConsultandoCnpj(false)
    }
    setSituacaoCnpj(situacao)

    const resultado = conferirNota(n, {
      fornecedorCadastradoCnpj: fornecedorCad?.cnpj_cpf,
      fornecedorCadastradoNome: fornecedorCad?.nome,
      contaPagar: titulo,
      situacaoCadastralCnpj: situacao,
    })

    const novoStatus: StatusNotaFornecedor = resultado.statusSugerido
    await notasFornecedorService.atualizar(n.id, {
      status: novoStatus,
      data_conferencia: new Date().toISOString(),
      conferido_por: user?.name || user?.email || 'Usuário',
    })

    toast({
      title:
        novoStatus === 'conferida'
          ? 'Nota conferida sem erros'
          : `${resultado.erros} divergência(s) encontrada(s)`,
      description:
        novoStatus === 'conferida'
          ? `${resultado.alertas} ponto(s) de atenção registrados.`
          : 'A nota foi marcada como DIVERGENTE. Abra os detalhes para ver as checagens.',
      variant: novoStatus === 'conferida' ? undefined : 'destructive',
    })

    await loadData()
    openEditar({ ...n, status: novoStatus })
  }

  const handleExcluir = async (n: NotaFornecedor, e: React.MouseEvent) => {
    e.stopPropagation()
    if (!confirm(`Excluir a nota ${n.numero || ''} de ${n.fornecedor_nome || 'fornecedor'}?`))
      return
    try {
      await notasFornecedorService.excluir(n.id)
      toast({ title: 'Nota excluída' })
      await loadData()
    } catch (err: any) {
      toast({ title: 'Erro ao excluir', description: err?.message, variant: 'destructive' })
    }
  }

  const conferenciaFormulario = useMemo(() => {
    const fornCad = fornecedores.find((f) => f.id === fornecedorId)
    const titulo = contasPagar.find((cp) => cp.id === contaPagarId)
    return conferirNota(
      {
        chave_acesso: apenasDigitos(chaveAcesso),
        fornecedor_cnpj: fornecedorCnpj,
        valor_total: converterNumero(valorTotal),
        valor_frete: converterNumero(valorFrete),
        valor_desconto: converterNumero(valorDesconto),
        itens,
        data_emissao: dataEmissao,
      },
      {
        fornecedorCadastradoCnpj: fornCad?.cnpj_cpf,
        fornecedorCadastradoNome: fornCad?.nome,
        contaPagar: titulo
          ? { valor: titulo.valor, vencimento: titulo.vencimento, descricao: titulo.descricao }
          : null,
        situacaoCadastralCnpj: situacaoCnpj,
      },
    )
  }, [
    chaveAcesso,
    fornecedorCnpj,
    valorTotal,
    valorFrete,
    valorDesconto,
    itens,
    dataEmissao,
    fornecedorId,
    fornecedores,
    contaPagarId,
    contasPagar,
    situacaoCnpj,
  ])

  const chaveInfo = useMemo(() => {
    const limpa = apenasDigitos(chaveAcesso)
    if (limpa.length !== 44) return null
    return { ...validarChaveAcesso(limpa), dec: decomporChaveAcesso(limpa) }
  }, [chaveAcesso])

  const atualizarItem = (idx: number, campo: keyof ItemNotaFornecedor, valor: string) => {
    setItens((prev) =>
      prev.map((it, i) => {
        if (i !== idx) return it
        const novo = { ...it, [campo]: valor } as ItemNotaFornecedor
        if (campo === 'quantidade' || campo === 'valor_unitario') {
          const qtd = campo === 'quantidade' ? converterNumero(valor) : Number(it.quantidade) || 0
          const unit =
            campo === 'valor_unitario' ? converterNumero(valor) : Number(it.valor_unitario) || 0
          novo.valor_total = Number((qtd * unit).toFixed(2))
        }
        return novo
      }),
    )
  }

  const removerItem = (idx: number) => setItens((prev) => prev.filter((_, i) => i !== idx))
  const adicionarItem = () => setItens((prev) => [...prev, { ...ITEM_VAZIO }])

  const iconeNivel = (nivel: 'ok' | 'alerta' | 'erro') => {
    if (nivel === 'ok') return <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
    if (nivel === 'alerta') return <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0" />
    return <ShieldX className="w-4 h-4 text-red-600 shrink-0" />
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-gray-900">
            Conferência de NF de Fornecedor
          </h1>
          <p className="text-xs text-gray-500">
            Confira chave de acesso, CNPJ do emitente, itens e valor antes de liberar o pagamento
          </p>
        </div>

        {canEdit && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              onClick={async () => {
                if (!currentEmpresa) return
                try {
                  setSincronizandoSefaz(true)
                  const res = await fiscalService.sincronizar(currentEmpresa.id)
                  toast({
                    title: `${res.importadas} nota(s) recebida(s) da SEFAZ`,
                    description: `${res.atualizadas} atualizada(s) • ${res.ignoradas} sem alteração.`,
                  })
                  await loadData()
                } catch (err: any) {
                  const msg = String(err?.message || err)
                  toast({
                    title: 'Sincronização indisponível',
                    description: msg.includes('FISCAL_TOKEN')
                      ? 'Cadastre o token da API fiscal em Cadastros → Integração Fiscal.'
                      : msg,
                    variant: 'destructive',
                  })
                } finally {
                  setSincronizandoSefaz(false)
                }
              }}
              disabled={sincronizandoSefaz}
              className="border-[#ECEAE4] hover:bg-teal-50 text-teal-800 rounded-xl text-xs h-9"
              title="Buscar as notas emitidas contra o CNPJ da empresa na SEFAZ"
            >
              {sincronizandoSefaz ? (
                <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
              ) : (
                <CloudDownload className="w-4 h-4 mr-1.5" />
              )}
              Buscar na SEFAZ
            </Button>
            <Button
              variant="outline"
              onClick={() => setImportOpen(true)}
              className="border-[#ECEAE4] hover:bg-teal-50 text-teal-800 rounded-xl text-xs h-9"
            >
              <Upload className="w-4 h-4 mr-1.5" />
              Importar XML
            </Button>
            <Button
              onClick={openNova}
              className="bg-teal-700 hover:bg-teal-800 text-white rounded-xl shadow-xs text-xs h-9"
            >
              <Plus className="w-4 h-4 mr-1.5" />
              Nova nota
            </Button>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card
          onClick={() => setStatusFiltro('pendente')}
          className="rounded-2xl border-amber-200 bg-amber-50/40 hover:bg-amber-50/70 p-4 shadow-xs cursor-pointer transition-colors"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-amber-800 uppercase tracking-wider">
              Pendentes
            </span>
            <div className="w-8 h-8 rounded-lg bg-amber-100 text-amber-800 flex items-center justify-center">
              <FileWarning className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-bold text-amber-900 mt-2 font-mono tabular-nums">
            {kpis.pendentes}
          </div>
          <p className="text-[11px] text-amber-700 mt-0.5">{formatCurrency(kpis.valorPendente)}</p>
        </Card>

        <Card
          onClick={() => setStatusFiltro('divergente')}
          className="rounded-2xl border-red-200 bg-red-50/40 hover:bg-red-50/70 p-4 shadow-xs cursor-pointer transition-colors"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-red-700 uppercase tracking-wider">
              Divergentes
            </span>
            <div className="w-8 h-8 rounded-lg bg-red-100 text-red-700 flex items-center justify-center">
              <ShieldX className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-bold text-red-700 mt-2 font-mono tabular-nums">
            {kpis.divergentes}
          </div>
          <p className="text-[11px] text-red-600 mt-0.5">{formatCurrency(kpis.valorDivergente)}</p>
        </Card>

        <Card
          onClick={() => setStatusFiltro('conferida')}
          className="rounded-2xl border-emerald-200 bg-emerald-50/40 hover:bg-emerald-50/70 p-4 shadow-xs cursor-pointer transition-colors"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-emerald-800 uppercase tracking-wider">
              Conferidas
            </span>
            <div className="w-8 h-8 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center">
              <FileCheck2 className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-bold text-emerald-900 mt-2 font-mono tabular-nums">
            {kpis.conferidas}
          </div>
          <p className="text-[11px] text-emerald-700 mt-0.5">
            {formatCurrency(kpis.valorConferido)}
          </p>
        </Card>

        <Card className="rounded-2xl border-[#ECEAE4] bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider">
              Total no período
            </span>
            <div className="w-8 h-8 rounded-lg bg-teal-50 text-teal-700 flex items-center justify-center">
              <Receipt className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-bold text-gray-900 mt-2 font-mono tabular-nums">
            {kpis.total}
          </div>
          <p className="text-[11px] text-gray-500 mt-0.5">{formatCurrency(kpis.valorTotal)}</p>
        </Card>
      </div>

      <Card className="rounded-2xl border-[#ECEAE4] bg-white shadow-xs p-4 space-y-3">
        <div className="flex flex-col lg:flex-row items-stretch lg:items-center gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 absolute left-3 top-3 text-gray-400" />
            <Input
              placeholder="Buscar por fornecedor, nº da nota, chave de acesso..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9 bg-white border-[#ECEAE4] text-xs h-10 rounded-xl"
            />
          </div>

          <div className="flex items-center gap-1 bg-[#FAF9F7] p-0.5 rounded-lg border border-[#ECEAE4] overflow-x-auto">
            {(['todas', 'pendente', 'divergente', 'conferida', 'devolvida'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFiltro(st)}
                className={`px-2.5 py-1.5 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors ${
                  statusFiltro === st
                    ? 'bg-teal-700 text-white shadow-xs'
                    : 'text-gray-600 hover:text-gray-900 hover:bg-gray-200/60'
                }`}
              >
                {st === 'todas' ? 'Todas' : STATUS_LABELS[st]}
              </button>
            ))}
          </div>
        </div>

        <FiltroPeriodoBar
          opcaoPeriodo={opcaoPeriodo}
          onOpcaoChange={setOpcaoPeriodo}
          dataInicio={dataInicio}
          onDataInicioChange={setDataInicio}
          dataFim={dataFim}
          onDataFimChange={setDataFim}
          rotulo="Emissão da nota:"
          onLimpar={() => {
            setOpcaoPeriodo('todos')
            setDataInicio('')
            setDataFim('')
            setStatusFiltro('todas')
            setSearch('')
          }}
        />
      </Card>

      <Card className="rounded-2xl border-[#ECEAE4] bg-white shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-[#FAF9F7] border-b border-[#ECEAE4] text-gray-500 uppercase font-semibold">
                <th className="py-3 px-4">Emissão</th>
                <th className="py-3 px-4">Fornecedor</th>
                <th className="py-3 px-4">Nota</th>
                <th className="py-3 px-4">Chave</th>
                <th className="py-3 px-4 text-right">Valor</th>
                <th className="py-3 px-4 text-center">Título</th>
                <th className="py-3 px-4 text-center">Status</th>
                <th className="py-3 px-4 text-center w-28">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#ECEAE4]">
              {loading ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-gray-400">
                    <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2" />
                    Carregando notas...
                  </td>
                </tr>
              ) : notasFiltradas.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-14 text-center text-gray-400">
                    <Receipt className="w-7 h-7 mx-auto mb-2 text-gray-300" />
                    Nenhuma nota encontrada neste período.
                    <div className="text-[11px] mt-1">
                      Importe o XML da NF-e ou lance manualmente para começar.
                    </div>
                  </td>
                </tr>
              ) : (
                notasFiltradas.map((n) => (
                  <tr
                    key={n.id}
                    onClick={() => openEditar(n)}
                    className="hover:bg-teal-50/20 cursor-pointer transition-colors"
                  >
                    <td className="py-3 px-4 font-mono text-gray-700 whitespace-nowrap">
                      {formatDate(n.data_emissao)}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-gray-900">
                        {n.fornecedor_nome || n.expand?.fornecedor_id?.nome || '—'}
                      </div>
                      <div className="text-[10px] text-gray-400 font-mono">
                        {n.fornecedor_cnpj || n.expand?.fornecedor_id?.cnpj_cpf || ''}
                      </div>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span className="font-mono font-semibold text-gray-800">
                        {n.numero || 's/n'}
                      </span>
                      {n.serie && <span className="text-gray-400"> / {n.serie}</span>}
                      <div className="text-[10px] text-gray-400">
                        {n.modelo ? MODELO_LABELS[n.modelo] : '—'}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      {n.chave_acesso ? (
                        <span
                          className="font-mono text-[10px] text-gray-500"
                          title={formatarChaveAcesso(n.chave_acesso)}
                        >
                          …{apenasDigitos(n.chave_acesso).slice(-12)}
                        </span>
                      ) : (
                        <span className="text-gray-300">—</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-bold tabular-nums text-gray-900 whitespace-nowrap">
                      {formatCurrency(n.valor_total)}
                    </td>
                    <td className="py-3 px-4 text-center">
                      {n.conta_pagar_id ? (
                        <Badge
                          variant="outline"
                          className="bg-teal-50 text-teal-800 border-teal-200"
                        >
                          <Link2 className="w-3 h-3 mr-1" />
                          Vinculado
                        </Badge>
                      ) : (
                        <span className="text-[10px] text-amber-700">sem título</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-center">
                      <Badge variant="outline" className={STATUS_BADGE[n.status]}>
                        {STATUS_LABELS[n.status]}
                      </Badge>
                    </td>
                    <td className="py-3 px-4" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center justify-center gap-1">
                        <Button
                          size="sm"
                          variant="ghost"
                          title="Conferir nota"
                          onClick={() => handleConferir(n)}
                          className="h-7 w-7 p-0 text-teal-700 hover:bg-teal-50"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          title="Editar"
                          onClick={() => openEditar(n)}
                          className="h-7 w-7 p-0 text-gray-600 hover:bg-gray-100"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </Button>
                        {canEdit && (
                          <Button
                            size="sm"
                            variant="ghost"
                            title="Excluir"
                            onClick={(e) => handleExcluir(n, e)}
                            className="h-7 w-7 p-0 text-red-600 hover:bg-red-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
        <SheetContent className="sm:max-w-[640px] w-full bg-white border-l border-[#ECEAE4] p-6 overflow-y-auto">
          <SheetHeader>
            <SheetTitle className="text-lg font-bold text-gray-900 flex items-center gap-2">
              <FileCheck2 className="w-5 h-5 text-teal-700" />
              {editingId ? 'Conferir / Editar nota' : 'Lançar nota de fornecedor'}
            </SheetTitle>
          </SheetHeader>

          <form onSubmit={handleSalvar} className="space-y-4 py-4 text-xs">
            <div className="p-3 rounded-xl bg-[#FAF9F7] border border-[#ECEAE4] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-gray-700 flex items-center gap-1.5">
                  <Upload className="w-3.5 h-3.5 text-teal-700" />
                  XML da nota (opcional)
                </span>
                {xmlNome && (
                  <span className="text-[10px] text-gray-500 font-mono truncate max-w-[200px]">
                    {xmlNome}
                  </span>
                )}
              </div>
              <input
                type="file"
                accept=".xml,text/xml,application/xml"
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  if (f) handleXmlFile(f)
                }}
                className="block w-full text-[11px] text-gray-600 file:mr-2 file:rounded-lg file:border-0 file:bg-teal-700 file:px-3 file:py-1.5 file:text-white file:text-[11px] file:font-semibold hover:file:bg-teal-800"
              />
              <p className="text-[10px] text-gray-500">
                Ao subir o XML, o sistema preenche chave, número, emitente, valores e itens — e
                valida o dígito verificador da chave automaticamente.
              </p>
            </div>

            <div>
              <Label className="text-xs font-semibold text-gray-700">Fornecedor *</Label>
              <ComboboxPesquisavel
                value={fornecedorId}
                onChange={(val) => {
                  setFornecedorId(val)
                  const f = fornecedores.find((x) => x.id === val)
                  if (f) {
                    setFornecedorNome(f.nome)
                    setFornecedorCnpj(f.cnpj_cpf ? formatarCpfCnpj(f.cnpj_cpf) : '')
                  }
                }}
                options={fornecedoresOptions}
                placeholder="Pesquisar fornecedor cadastrado..."
                searchPlaceholder="Digitar nome ou CNPJ..."
                emptyText="Não encontrado — digite o nome abaixo para cadastrar."
                className="mt-1"
              />
              {!fornecedorId && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-2">
                  <Input
                    placeholder="Nome / razão social do emitente"
                    value={fornecedorNome}
                    onChange={(e) => setFornecedorNome(e.target.value)}
                  />
                  <div className="relative">
                    <Input
                      placeholder="CNPJ do emitente"
                      value={fornecedorCnpj}
                      onChange={(e) => setFornecedorCnpj(formatarCpfCnpj(e.target.value))}
                      className="pr-9"
                    />
                    <button
                      type="button"
                      title="Consultar situação na Receita Federal"
                      disabled={consultandoCnpj || apenasDigitos(fornecedorCnpj).length !== 14}
                      onClick={async () => {
                        setConsultandoCnpj(true)
                        try {
                          const dados = await buscarCnpj(fornecedorCnpj)
                          setFornecedorNome(
                            dados.razaoSocial || dados.nomeFantasia || fornecedorNome,
                          )
                          setSituacaoCnpj(dados.situacaoCadastral || null)
                          toast({
                            title: 'Emitente consultado',
                            description: `${dados.razaoSocial} • Situação: ${dados.situacaoCadastral || 'n/d'}`,
                          })
                        } catch (err: any) {
                          toast({
                            title: 'Consulta indisponível',
                            description: err?.message,
                            variant: 'destructive',
                          })
                        } finally {
                          setConsultandoCnpj(false)
                        }
                      }}
                      className="absolute right-1 top-1 h-7 w-7 rounded-md text-teal-700 hover:bg-teal-50 disabled:text-gray-300 flex items-center justify-center"
                    >
                      {consultandoCnpj ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <ExternalLink className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div>
                <Label className="text-xs font-semibold text-gray-700">Número</Label>
                <Input
                  value={numero}
                  onChange={(e) => setNumero(e.target.value)}
                  className="mt-1"
                />
              </div>
              <div>
                <Label className="text-xs font-semibold text-gray-700">Série</Label>
                <Input value={serie} onChange={(e) => setSerie(e.target.value)} className="mt-1" />
              </div>
              <div>
                <Label className="text-xs font-semibold text-gray-700">Emissão</Label>
                <Input
                  type="date"
                  value={dataEmissao}
                  onChange={(e) => setDataEmissao(e.target.value)}
                  className="mt-1 font-mono"
                />
              </div>
              <div>
                <Label className="text-xs font-semibold text-gray-700">Modelo</Label>
                <Select value={modelo} onValueChange={(v) => setModelo(v as ModeloDocumentoFiscal)}>
                  <SelectTrigger className="mt-1">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(Object.keys(MODELO_LABELS) as ModeloDocumentoFiscal[]).map((k) => (
                      <SelectItem key={k} value={k}>
                        {MODELO_LABELS[k]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div>
              <Label className="text-xs font-semibold text-gray-700">
                Chave de acesso (44 dígitos)
              </Label>
              <Input
                value={formatarChaveAcesso(chaveAcesso)}
                onChange={(e) => setChaveAcesso(apenasDigitos(e.target.value).slice(0, 44))}
                placeholder="0000 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000"
                className="mt-1 font-mono text-[11px]"
              />
              {chaveInfo && (
                <div
                  className={`mt-1.5 p-2 rounded-lg text-[10px] ${
                    chaveInfo.valida
                      ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                      : 'bg-red-50 text-red-800 border border-red-200'
                  }`}
                >
                  {chaveInfo.valida ? (
                    <span>
                      Chave válida • CNPJ emitente{' '}
                      <strong className="font-mono">
                        {formatarCnpj(chaveInfo.dec?.cnpjEmitente || '')}
                      </strong>{' '}
                      • Modelo {chaveInfo.dec?.modelo} • Série {chaveInfo.dec?.serie} • Nº{' '}
                      {Number(chaveInfo.dec?.numero || 0)}
                    </span>
                  ) : (
                    <span>{chaveInfo.motivo}</span>
                  )}
                </div>
              )}
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <Label className="text-xs font-semibold text-gray-700">Total *</Label>
                <Input
                  value={valorTotal}
                  onChange={(e) => setValorTotal(e.target.value)}
                  placeholder="0,00"
                  className="mt-1 font-mono text-right"
                />
              </div>
              <div>
                <Label className="text-xs font-semibold text-gray-700">Frete</Label>
                <Input
                  value={valorFrete}
                  onChange={(e) => setValorFrete(e.target.value)}
                  placeholder="0,00"
                  className="mt-1 font-mono text-right"
                />
              </div>
              <div>
                <Label className="text-xs font-semibold text-gray-700">Desconto</Label>
                <Input
                  value={valorDesconto}
                  onChange={(e) => setValorDesconto(e.target.value)}
                  placeholder="0,00"
                  className="mt-1 font-mono text-right"
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label className="text-xs font-semibold text-gray-700">
                  Itens da nota ({itens.length})
                </Label>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={adicionarItem}
                  className="h-7 text-[11px] border-[#ECEAE4]"
                >
                  <Plus className="w-3 h-3 mr-1" />
                  Item
                </Button>
              </div>

              {itens.length === 0 ? (
                <p className="text-[11px] text-gray-400">
                  Sem itens detalhados — a conferência vai comparar apenas o valor total.
                </p>
              ) : (
                <div className="border border-[#ECEAE4] rounded-xl overflow-hidden">
                  <table className="w-full text-[11px]">
                    <thead className="bg-[#FAF9F7] text-gray-500 uppercase text-[10px]">
                      <tr>
                        <th className="py-1.5 px-2 text-left">Descrição</th>
                        <th className="py-1.5 px-2 w-12">Un</th>
                        <th className="py-1.5 px-2 w-16 text-right">Qtd</th>
                        <th className="py-1.5 px-2 w-20 text-right">Unit.</th>
                        <th className="py-1.5 px-2 w-24 text-right">Total</th>
                        <th className="py-1.5 px-1 w-8"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#ECEAE4]">
                      {itens.map((it, idx) => (
                        <tr key={idx}>
                          <td className="py-1 px-2">
                            <Input
                              value={it.descricao}
                              onChange={(e) => atualizarItem(idx, 'descricao', e.target.value)}
                              className="h-7 text-[11px] border-0 bg-transparent px-1 focus-visible:ring-1"
                            />
                          </td>
                          <td className="py-1 px-1">
                            <Input
                              value={it.unidade || ''}
                              onChange={(e) => atualizarItem(idx, 'unidade', e.target.value)}
                              className="h-7 text-[11px] border-0 bg-transparent px-1 text-center focus-visible:ring-1"
                            />
                          </td>
                          <td className="py-1 px-1">
                            <Input
                              value={String(it.quantidade ?? '')}
                              onChange={(e) => atualizarItem(idx, 'quantidade', e.target.value)}
                              className="h-7 text-[11px] border-0 bg-transparent px-1 text-right font-mono focus-visible:ring-1"
                            />
                          </td>
                          <td className="py-1 px-1">
                            <Input
                              value={String(it.valor_unitario ?? '')}
                              onChange={(e) => atualizarItem(idx, 'valor_unitario', e.target.value)}
                              className="h-7 text-[11px] border-0 bg-transparent px-1 text-right font-mono focus-visible:ring-1"
                            />
                          </td>
                          <td className="py-1 px-2 text-right font-mono font-semibold text-gray-800">
                            {formatCurrency(Number(it.valor_total) || 0)}
                          </td>
                          <td className="py-1 px-1">
                            <button
                              type="button"
                              onClick={() => removerItem(idx)}
                              className="text-red-500 hover:text-red-700 p-1"
                              title="Remover item"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot className="bg-[#FAF9F7] font-semibold">
                      <tr>
                        <td colSpan={4} className="py-1.5 px-2 text-right text-gray-600">
                          Soma dos itens
                        </td>
                        <td className="py-1.5 px-2 text-right font-mono text-gray-900">
                          {formatCurrency(
                            itens.reduce((a, i) => a + (Number(i.valor_total) || 0), 0),
                          )}
                        </td>
                        <td></td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
            </div>

            <div className="p-3 rounded-xl border border-[#ECEAE4] space-y-2">
              <span className="font-semibold text-gray-700 flex items-center gap-1.5">
                <Link2 className="w-3.5 h-3.5 text-teal-700" />
                Título a pagar
              </span>

              <ComboboxPesquisavel
                value={contaPagarId}
                onChange={(v) => {
                  setContaPagarId(v)
                  if (v) setCriarTitulo(false)
                }}
                options={contasPagarOptions}
                placeholder="Vincular a um título existente..."
                searchPlaceholder="Buscar título em aberto..."
                emptyText="Nenhum título em aberto encontrado."
              />

              {!contaPagarId && (
                <>
                  <label className="flex items-center gap-2 text-[11px] text-gray-700 cursor-pointer pt-1">
                    <Checkbox
                      checked={criarTitulo}
                      onCheckedChange={(v) => setCriarTitulo(Boolean(v))}
                    />
                    Criar conta a pagar automaticamente ao salvar
                  </label>

                  {criarTitulo && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                      <div>
                        <Label className="text-[11px] text-gray-600">Vencimento</Label>
                        <Input
                          type="date"
                          value={vencimentoTitulo}
                          onChange={(e) => setVencimentoTitulo(e.target.value)}
                          className="mt-0.5 h-8 font-mono"
                        />
                      </div>
                      <div>
                        <Label className="text-[11px] text-gray-600">Categoria</Label>
                        <Select value={categoriaTitulo} onValueChange={setCategoriaTitulo}>
                          <SelectTrigger className="mt-0.5 h-8">
                            <SelectValue placeholder="Opcional" />
                          </SelectTrigger>
                          <SelectContent>
                            {categorias.map((c) => (
                              <SelectItem key={c.id} value={c.id}>
                                {c.codigo} — {c.nome}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div>
                        <Label className="text-[11px] text-gray-600">Centro de custo</Label>
                        <Select value={centroTitulo} onValueChange={setCentroTitulo}>
                          <SelectTrigger className="mt-0.5 h-8">
                            <SelectValue placeholder="Opcional" />
                          </SelectTrigger>
                          <SelectContent>
                            {centrosCusto.map((c) => (
                              <SelectItem key={c.id} value={c.id}>
                                {c.nome}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="p-3 rounded-xl border border-[#ECEAE4] bg-[#FAF9F7]/60 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-gray-700 flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-teal-700" />
                  Conferência automática
                </span>
                <span className="text-[10px] font-medium">
                  {conferenciaFormulario.erros > 0 ? (
                    <span className="text-red-700">{conferenciaFormulario.erros} erro(s)</span>
                  ) : conferenciaFormulario.alertas > 0 ? (
                    <span className="text-amber-700">
                      {conferenciaFormulario.alertas} alerta(s)
                    </span>
                  ) : (
                    <span className="text-emerald-700">tudo certo</span>
                  )}
                </span>
              </div>

              <ul className="space-y-1.5">
                {conferenciaFormulario.checagens.map((c) => (
                  <li key={c.chave} className="flex items-start gap-1.5">
                    {iconeNivel(c.nivel)}
                    <div className="min-w-0">
                      <div className="font-semibold text-gray-800 text-[11px]">{c.titulo}</div>
                      <div className="text-[10px] text-gray-500 leading-snug">{c.detalhe}</div>
                    </div>
                  </li>
                ))}
              </ul>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div>
                <Label className="text-xs font-semibold text-gray-700">Status</Label>
                <Select
                  value={statusNota}
                  onValueChange={(v) => setStatusNota(v as StatusNotaFornecedor)}
                >
                  <SelectTrigger className="mt-1">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(Object.keys(STATUS_LABELS) as StatusNotaFornecedor[]).map((s) => (
                      <SelectItem key={s} value={s}>
                        {STATUS_LABELS[s]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="sm:col-span-2">
                <Label className="text-xs font-semibold text-gray-700">Observações</Label>
                <Textarea
                  value={observacoes}
                  onChange={(e) => setObservacoes(e.target.value)}
                  rows={2}
                  placeholder="Ex: divergência de peso na brita, frete cobrado a mais..."
                  className="mt-1"
                />
              </div>
            </div>

            <SheetFooter className="pt-2 flex justify-between gap-2">
              <Button type="button" variant="ghost" onClick={() => setDrawerOpen(false)}>
                Cancelar
              </Button>
              {!isReadOnly && (
                <Button
                  type="submit"
                  disabled={saving}
                  className="bg-teal-700 hover:bg-teal-800 text-white rounded-xl"
                >
                  {saving && <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />}
                  {editingId ? 'Salvar alterações' : 'Lançar nota'}
                </Button>
              )}
            </SheetFooter>
          </form>
        </SheetContent>
      </Sheet>

      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent className="sm:max-w-[620px] bg-white rounded-2xl border-[#ECEAE4]">
          <DialogHeader>
            <DialogTitle className="text-lg font-bold text-gray-900 flex items-center gap-2">
              <Upload className="w-5 h-5 text-teal-700" />
              Importar XMLs de NF-e
            </DialogTitle>
            <DialogDescription className="text-xs text-gray-500">
              Selecione um ou vários arquivos XML. O sistema lê chave, emitente, valores e itens, e
              bloqueia notas já lançadas pela chave de acesso.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-2 text-xs">
            <input
              ref={fileInputRef}
              type="file"
              accept=".xml,text/xml,application/xml"
              multiple
              className="block w-full text-[11px] text-gray-600 file:mr-2 file:rounded-lg file:border-0 file:bg-teal-700 file:px-3 file:py-2 file:text-white file:text-[11px] file:font-semibold hover:file:bg-teal-800"
            />

            <Button
              type="button"
              variant="outline"
              onClick={analisarArquivos}
              disabled={importando}
              className="w-full border-[#ECEAE4] text-xs"
            >
              {importando ? (
                <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
              )}
              Analisar arquivos selecionados
            </Button>

            {importPreview.length > 0 && (
              <div className="max-h-64 overflow-y-auto border border-[#ECEAE4] rounded-xl divide-y divide-[#ECEAE4]">
                {importPreview.map((r, i) => (
                  <div key={i} className="p-2.5 flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-gray-800 truncate">{r.nome}</div>
                      {r.dados && !r.erro ? (
                        <div className="text-[10px] text-gray-500">
                          {r.dados.fornecedor_nome || 'Emitente n/d'} • NF {r.dados.numero || 's/n'}{' '}
                          • {formatCurrency(r.dados.valor_total)} • {r.dados.itens.length} item(ns)
                        </div>
                      ) : (
                        <div className="text-[10px] text-red-600">{r.erro}</div>
                      )}
                    </div>
                    <Badge
                      variant="outline"
                      className={
                        r.erro
                          ? 'bg-red-50 text-red-700 border-red-200 shrink-0'
                          : 'bg-emerald-50 text-emerald-700 border-emerald-200 shrink-0'
                      }
                    >
                      {r.erro ? 'Ignorar' : 'OK'}
                    </Badge>
                  </div>
                ))}
              </div>
            )}

            <div className="flex items-start gap-1.5 text-[10px] text-gray-500 bg-[#FAF9F7] p-2 rounded-lg border border-[#ECEAE4]">
              <Info className="w-3.5 h-3.5 text-teal-700 shrink-0 mt-0.5" />
              <span>
                As notas entram como <strong>Pendentes</strong>. Depois use “Conferir” na lista para
                validar chave, CNPJ, itens e vínculo com o título a pagar.
              </span>
            </div>
          </div>

          <DialogFooter className="flex justify-between gap-2">
            <Button variant="ghost" onClick={() => setImportOpen(false)}>
              Fechar
            </Button>
            <Button
              onClick={confirmarImportacao}
              disabled={importando || importPreview.filter((r) => r.dados && !r.erro).length === 0}
              className="bg-teal-700 hover:bg-teal-800 text-white rounded-xl"
            >
              {importando && <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />}
              Importar {importPreview.filter((r) => r.dados && !r.erro).length || ''}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
