import { useState, useEffect, useMemo } from 'react'
import { useCompany } from '@/contexts/CompanyContext'
import { useAuth } from '@/contexts/AuthContext'
import pb from '@/lib/pocketbase/client'
import { useRealtime } from '@/hooks/use-realtime'
import { formatCurrency } from '@/lib/formatters'
import { UNIDADES_GC } from '@/data/institucional'
import type { Funcionario } from '@/types/erp'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ComboboxPesquisavel } from '@/components/ui/ComboboxPesquisavel'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  RelatorioListagemImpressaoModal,
  type ColunaRelatorioImpressao,
  type TotalizadorRelatorioImpressao,
} from '@/components/financeiro/RelatorioListagemImpressaoModal'
import { toast } from '@/hooks/use-toast'
import { Gift, Printer, DollarSign, Users, UserCheck, X, Landmark } from 'lucide-react'

const MES_REFERENCIA_PADRAO = `${new Date().getFullYear()}-12`
const MESES_LABELS = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
]

interface ItemDecimo {
  funcionario: Funcionario
  valor: number
  incluir: boolean
}

export default function DecimoSalario() {
  const { currentEmpresa, canEdit } = useCompany()
  const { user } = useAuth()

  const [funcionarios, setFuncionarios] = useState<Funcionario[]>([])
  const [loading, setLoading] = useState(false)

  const [unidadeFiltro, setUnidadeFiltro] = useState('todos')
  const [mesReferencia, setMesReferencia] = useState(MES_REFERENCIA_PADRAO)
  const [excluirTerceiros, setExcluirTerceiros] = useState(false)

  const [itensDecimo, setItensDecimo] = useState<Record<string, ItemDecimo>>({})
  const [gerandoFolhaPara, setGerandoFolhaPara] = useState<ItemDecimo | null>(null)
  const [vencimento, setVencimento] = useState(() => {
    const d = new Date()
    d.setMonth(11)
    d.setDate(20)
    return d.toISOString().slice(0, 10)
  })
  const [gerando, setGerando] = useState(false)
  const [relatorioImpressaoOpen, setRelatorioImpressaoOpen] = useState(false)
  const [selectedIds, setSelectedIds] = useState<string[]>([])

  useRealtime('funcionarios', () => loadFuncionarios())

  const loadFuncionarios = async () => {
    if (!currentEmpresa) return
    try {
      setLoading(true)
      const fList = await pb.collection('funcionarios').getFullList<Funcionario>({
        filter: `empresa_id = '${currentEmpresa.id}'`,
        sort: 'nome',
      })
      setFuncionarios(fList)
    } catch (err) {
      console.error('Erro ao carregar funcionários:', err)
      toast({
        title: 'Erro ao carregar colaboradores',
        description: 'Tente recarregar a página.',
        variant: 'destructive',
      })
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadFuncionarios()
  }, [currentEmpresa])

  // Inicializa itens do 13º a partir da lista de funcionários (inclui Terceiros por padrão)
  useEffect(() => {
    setItensDecimo((prev) => {
      const novo: Record<string, ItemDecimo> = {}
      for (const f of funcionarios) {
        novo[f.id] = prev[f.id] || {
          funcionario: f,
          valor: f.salario || 0,
          incluir: true,
        }
      }
      return novo
    })
  }, [funcionarios])

  const itensLista = useMemo<ItemDecimo[]>(
    () =>
      Object.values(itensDecimo).sort((a, b) =>
        (a.funcionario.nome || '').localeCompare(b.funcionario.nome || '', 'pt-BR'),
      ),
    [itensDecimo],
  )

  const itensFiltrados = useMemo(() => {
    return itensLista.filter((item) => {
      if (unidadeFiltro !== 'todos') {
        const unidadeFunc = item.funcionario.unidade || item.funcionario.setor
        if ((unidadeFunc || '') !== unidadeFiltro) return false
      }
      if (excluirTerceiros && item.funcionario.tipo_colaborador === 'Terceiro') return false
      return true
    })
  }, [itensLista, unidadeFiltro, excluirTerceiros])

  const selecionados = useMemo(
    () => itensFiltrados.filter((item) => item.incluir),
    [itensFiltrados],
  )

  const totalValor = useMemo(
    () => selecionados.reduce((acc, i) => acc + (i.valor || 0), 0),
    [selecionados],
  )
  const totalCLT = useMemo(
    () => selecionados.filter((i) => i.funcionario.tipo_colaborador !== 'Terceiro').length,
    [selecionados],
  )
  const totalTerceiros = useMemo(
    () => selecionados.filter((i) => i.funcionario.tipo_colaborador === 'Terceiro').length,
    [selecionados],
  )

  // Lista única de unidades encontradas nos colaboradores
  const listaUnidades = useMemo(() => {
    const set = new Set<string>()
    funcionarios.forEach((f) => {
      const un = f.unidade || f.setor
      if (un) set.add(un)
    })
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'))
  }, [funcionarios])

  const handleToggleIncluir = (id: string) => {
    setItensDecimo((prev) => ({
      ...prev,
      [id]: { ...prev[id], incluir: !prev[id].incluir },
    }))
  }

  const handleAlterarValor = (id: string, valor: number) => {
    setItensDecimo((prev) => ({
      ...prev,
      [id]: { ...prev[id], valor },
    }))
  }

  const handleToggleSelectAll = () => {
    if (selectedIds.length === itensFiltrados.length && itensFiltrados.length > 0) {
      setSelectedIds([])
    } else {
      setSelectedIds(itensFiltrados.map((i) => i.funcionario.id))
    }
  }

  const handleToggleSelectOne = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  const handleSelectAllIncluir = () => {
    setItensDecimo((prev) => {
      const novo = { ...prev }
      for (const item of itensFiltrados) {
        novo[item.funcionario.id] = { ...novo[item.funcionario.id], incluir: true }
      }
      return novo
    })
  }

  const itensParaImpressao = useMemo<(ItemDecimo & { id?: string | number })[]>(() => {
    if (selectedIds.length > 0) {
      const set = new Set(selectedIds)
      return itensFiltrados.filter((i) => set.has(i.funcionario.id))
    }
    return itensFiltrados
  }, [itensFiltrados, selectedIds])

  const descricaoFiltros = useMemo(() => {
    const partes: string[] = []
    partes.push(unidadeFiltro === 'todos' ? 'Unidade: Todas' : `Unidade: ${unidadeFiltro}`)
    partes.push(
      `Referência: ${MESES_LABELS[parseInt(mesReferencia.slice(5), 10) - 1]}/${mesReferencia.slice(0, 4)}`,
    )
    if (excluirTerceiros) partes.push('Excluídos terceirizados')
    if (selectedIds.length > 0) partes.push(`Seleção ativa: ${selectedIds.length} colaborador(es)`)
    return partes.join(' · ')
  }, [unidadeFiltro, mesReferencia, excluirTerceiros, selectedIds.length])

  const colunas = useMemo<ColunaRelatorioImpressao<ItemDecimo & { id?: string | number }>[]>(
    () => [
      {
        key: 'nome',
        header: 'Nome do Colaborador',
        render: (item) => (
          <div>
            <div className="font-bold text-gray-900">{item.funcionario.nome}</div>
            {item.funcionario.chave_pix && (
              <div className="text-[10px] text-gray-500 font-mono">
                PIX: {item.funcionario.chave_pix}
              </div>
            )}
          </div>
        ),
      },
      {
        key: 'tipo',
        header: 'Vínculo',
        align: 'center',
        render: (item) => (
          <span
            className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold border ${
              item.funcionario.tipo_colaborador === 'Terceiro'
                ? 'bg-purple-50 text-purple-800 border-purple-300'
                : 'bg-teal-50 text-teal-800 border-teal-300'
            }`}
          >
            {item.funcionario.tipo_colaborador === 'Terceiro' ? 'Terceiro' : 'CLT'}
          </span>
        ),
      },
      {
        key: 'cargo',
        header: 'Cargo / Função',
        render: (item) => (
          <span className="font-medium text-gray-800">{item.funcionario.cargo || '—'}</span>
        ),
      },
      {
        key: 'unidade',
        header: 'Unidade',
        align: 'center',
        render: (item) => (
          <span className="text-gray-700">
            {item.funcionario.unidade || item.funcionario.setor}
          </span>
        ),
      },
      {
        key: 'valor',
        header: 'Valor do 13º (R$)',
        align: 'right',
        className: 'font-mono font-bold whitespace-nowrap text-gray-900',
        render: (item) => formatCurrency(item.valor || 0),
      },
    ],
    [],
  )

  const totalizadores = useMemo<TotalizadorRelatorioImpressao[]>(
    () => [
      {
        label: 'TOTAL DE COLABORADORES:',
        value: `${itensParaImpressao.length} registro(s)`,
        colSpan: 2,
        align: 'left',
      },
      {
        label: 'CLT:',
        value: `${itensParaImpressao.filter((i) => i.funcionario.tipo_colaborador !== 'Terceiro').length}`,
        colSpan: 1,
        align: 'center',
      },
      {
        label: 'TERCEIROS:',
        value: `${itensParaImpressao.filter((i) => i.funcionario.tipo_colaborador === 'Terceiro').length}`,
        colSpan: 1,
        align: 'center',
      },
      {
        label: 'TOTAL 13º:',
        value: formatCurrency(itensParaImpressao.reduce((acc, i) => acc + (i.valor || 0), 0)),
        colSpan: 1,
        align: 'right',
        className: 'text-teal-950 font-extrabold',
      },
    ],
    [itensParaImpressao],
  )

  const gerarContaPagar = async (item: ItemDecimo, valorGerar: number) => {
    if (!currentEmpresa) return
    try {
      setGerando(true)

      // Categoria de folha no plano de contas
      const todasContas = await pb.collection('plano_contas').getFullList({
        filter: `empresa_id = '${currentEmpresa.id}'`,
      })
      const catFolha =
        todasContas.find((pc) => pc.nome?.toLowerCase().includes('13')) ||
        todasContas.find((pc) => pc.nome?.toLowerCase().includes('salário')) ||
        todasContas.find((pc) => pc.nome?.toLowerCase().includes('pessoal')) ||
        todasContas[0] ||
        null

      const nomeColaborador = item.funcionario.nome
      const isTerceiro = item.funcionario.tipo_colaborador === 'Terceiro'

      const partesObs: string[] = [
        `Colaborador: ${nomeColaborador}`,
        `Vínculo: ${isTerceiro ? 'Terceiro (prestador, folha à parte)' : 'CLT'}`,
        `Cargo: ${item.funcionario.cargo || '—'}`,
        `Unidade: ${item.funcionario.unidade || item.funcionario.setor}`,
        `Valor cheio 13º: ${formatCurrency(valorGerar)}`,
        `Chave PIX: ${item.funcionario.chave_pix || 'Não cadastrada'}`,
      ]

      await pb.collection('contas_pagar').create({
        empresa_id: currentEmpresa.id,
        descricao: `13º Salário ${isTerceiro ? '(Terceiro)' : ''}: ${nomeColaborador} (${mesReferencia})`,
        categoria_id: catFolha?.id || null,
        valor: valorGerar,
        vencimento: new Date(vencimento).toISOString(),
        parcelas: 1,
        status: 'Aberta',
        observacoes: partesObs.join(' | '),
      })

      toast({
        title: 'Conta a Pagar do 13º gerada!',
        description: `Lançado no financeiro ${formatCurrency(valorGerar)} para ${nomeColaborador}.`,
      })
      setGerandoFolhaPara(null)
    } catch (err: any) {
      toast({
        title: 'Erro ao gerar conta do 13º',
        description: err.message,
        variant: 'destructive',
      })
    } finally {
      setGerando(false)
    }
  }

  const confirmarLote = async () => {
    if (selecionados.length === 0) {
      toast({ title: 'Nenhum colaborador marcado para inclusão', variant: 'destructive' })
      return
    }
    if (!confirm(`Gerar Conta a Pagar do 13º para ${selecionados.length} colaborador(es)?`)) return
    for (const item of selecionados) {
      await gerarContaPagar(item, item.valor)
    }
  }

  const atualizarTodosValores = () => {
    setItensDecimo((prev) => {
      const novo = { ...prev }
      for (const f of funcionarios) {
        if (novo[f.id]) {
          novo[f.id] = { ...novo[f.id], valor: f.salario || 0 }
        }
      }
      return novo
    })
    toast({ title: 'Valores restaurados para o salário cheio de cada colaborador.' })
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-gray-900">
              13º Salário (Décimo)
            </h1>
            <Badge className="bg-teal-100 text-teal-900 border-teal-300">Folha Anual</Badge>
          </div>
          <p className="text-xs text-gray-500 mt-1">
            Listagem do 13º por unidade — funcionários CLT e terceirizados (valor cheio do contrato,
            sem encargos CLT para Terceiros)
          </p>
        </div>

        {canEdit && (
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              onClick={() => setRelatorioImpressaoOpen(true)}
              className="border-teal-300 text-teal-800 bg-teal-50/60 hover:bg-teal-100/80 rounded-xl shadow-xs text-xs"
            >
              <Printer className="w-4 h-4 mr-1.5 text-teal-700" />
              Imprimir
            </Button>
            <Button
              onClick={confirmarLote}
              disabled={gerando || selecionados.length === 0}
              className="bg-teal-700 hover:bg-teal-800 text-white rounded-xl shadow-xs text-xs"
            >
              <Gift className="w-4 h-4 mr-1.5" />
              {gerando ? 'Gerando...' : `Gerar Contas a Pagar (${selecionados.length})`}
            </Button>
            <Button
              variant="ghost"
              onClick={atualizarTodosValores}
              className="h-9 text-xs text-gray-500 hover:text-gray-900"
              title="Restaurar todos os valores para o salário cheio de cada colaborador"
            >
              <X className="w-3.5 h-3.5 mr-1" />
              Restaurar Valores
            </Button>
          </div>
        )}
      </div>

      {/* Filtros */}
      <Card className="rounded-2xl border-[#ECEAE4] bg-white shadow-xs p-4">
        <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <ComboboxPesquisavel
              value={unidadeFiltro}
              onChange={setUnidadeFiltro}
              placeholder="Unidade: Todas"
              searchPlaceholder="Pesquisar unidade..."
              emptyText="Nenhuma unidade encontrada."
              className="w-[210px]"
              triggerClassName="bg-[#FAF9F7] border-[#ECEAE4] h-9 rounded-xl text-xs"
              aria-label="Filtrar por unidade"
              options={[
                { id: 'todos', label: 'Todas as Unidades' },
                ...listaUnidades.map((u) => ({ id: u, label: u, keywords: [u] })),
              ]}
            />

            <div className="flex items-center gap-2">
              <Label className="text-xs font-semibold text-gray-700">Mês Referência</Label>
              <Input
                type="month"
                value={mesReferencia}
                onChange={(e) => setMesReferencia(e.target.value)}
                className="bg-[#FAF9F7] border-[#ECEAE4] text-xs h-9 rounded-xl w-[150px]"
                aria-label="Mês de referência do 13º"
              />
            </div>

            <label className="flex items-center gap-2 text-xs text-gray-700 cursor-pointer select-none">
              <Checkbox
                checked={excluirTerceiros}
                onCheckedChange={(v) => setExcluirTerceiros(v === true)}
                aria-label="Excluir colaboradores terceirizados da listagem"
                className="border-gray-300"
              />
              Excluir Terceiros
            </label>
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={handleSelectAllIncluir}
              className="h-9 px-3 text-xs rounded-xl border-teal-200 text-teal-800 hover:bg-teal-50"
            >
              <UserCheck className="w-3.5 h-3.5 mr-1.5" />
              Marcar Todos
            </Button>
          </div>
        </div>
      </Card>

      {/* KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <Card className="rounded-2xl border-[#ECEAE4] bg-white shadow-xs p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-gray-500 uppercase">Colaboradores</span>
            <div className="w-7 h-7 rounded-lg bg-teal-50 text-teal-700 flex items-center justify-center">
              <Users className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-bold text-gray-900 mt-2 font-mono">
            {selecionados.length}
          </div>
          <p className="text-[11px] text-gray-400 mt-0.5">Incluídos no 13º (filtro atual)</p>
        </Card>

        <Card className="rounded-2xl border-[#ECEAE4] bg-white shadow-xs p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-gray-500 uppercase">CLT</span>
            <div className="w-7 h-7 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center">
              <UserCheck className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-bold text-gray-900 mt-2 font-mono">{totalCLT}</div>
          <p className="text-[11px] text-gray-400 mt-0.5">Funcionários com vínculo CLT</p>
        </Card>

        <Card className="rounded-2xl border-[#ECEAE4] bg-white shadow-xs p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-gray-500 uppercase">Terceiros</span>
            <div className="w-7 h-7 rounded-lg bg-purple-50 text-purple-700 flex items-center justify-center">
              <Users className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-bold text-gray-900 mt-2 font-mono">{totalTerceiros}</div>
          <p className="text-[11px] text-purple-600 mt-0.5">
            Folha à parte — valor cheio, sem encargos CLT
          </p>
        </Card>

        <Card className="rounded-2xl border-[#ECEAE4] bg-white shadow-xs p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-gray-500 uppercase">Total do 13º</span>
            <div className="w-7 h-7 rounded-lg bg-amber-50 text-amber-700 flex items-center justify-center">
              <DollarSign className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-bold text-teal-900 mt-2 font-mono tabular-nums">
            {formatCurrency(totalValor)}
          </div>
          <p className="text-[11px] text-gray-400 mt-0.5">Soma dos selecionados</p>
        </Card>
      </div>

      {/* Tabela */}
      <Card className="rounded-2xl border-[#ECEAE4] bg-white shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-[#FAF9F7] border-b border-[#ECEAE4] text-gray-500 uppercase font-semibold">
                <th className="py-3 px-3 text-center w-8">
                  <Checkbox
                    checked={
                      itensFiltrados.length > 0 && selectedIds.length === itensFiltrados.length
                    }
                    onCheckedChange={handleToggleSelectAll}
                    aria-label="Selecionar todos os colaboradores visíveis"
                    className="border-gray-300"
                  />
                </th>
                <th className="py-3 px-4">Colaborador</th>
                <th className="py-3 px-4 text-center">Vínculo</th>
                <th className="py-3 px-4">Cargo / Função</th>
                <th className="py-3 px-4">Unidade</th>
                <th className="py-3 px-4 text-center">Incluir</th>
                <th className="py-3 px-4 text-right">Valor do 13º</th>
                <th className="py-3 px-4 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#ECEAE4]">
              {loading ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-gray-400">
                    Carregando colaboradores...
                  </td>
                </tr>
              ) : itensFiltrados.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-gray-400">
                    Nenhum colaborador encontrado para os filtros aplicados.
                  </td>
                </tr>
              ) : (
                itensFiltrados.map((item) => {
                  const f = item.funcionario
                  const isTerceiro = f.tipo_colaborador === 'Terceiro'
                  const isSelected = selectedIds.includes(f.id)
                  return (
                    <tr
                      key={f.id}
                      className={`transition-colors ${
                        isSelected ? 'bg-teal-50/60 hover:bg-teal-50/80' : 'hover:bg-teal-50/20'
                      }`}
                    >
                      <td className="py-3.5 px-3 text-center">
                        <Checkbox
                          checked={isSelected}
                          onCheckedChange={() => handleToggleSelectOne(f.id)}
                          aria-label={`Selecionar ${f.nome}`}
                          className="border-gray-300"
                        />
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-gray-900">{f.nome}</div>
                        {f.chave_pix && (
                          <div className="text-[10px] text-gray-400 font-mono truncate max-w-[200px]">
                            PIX: {f.chave_pix}
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-center">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium border ${
                            isTerceiro
                              ? 'bg-purple-50 text-purple-800 border-purple-200'
                              : 'bg-teal-50 text-teal-800 border-teal-200'
                          }`}
                        >
                          {isTerceiro ? 'Terceiro' : 'CLT'}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 font-medium text-gray-700">{f.cargo || '—'}</td>
                      <td className="py-3.5 px-4 text-gray-700">{f.unidade || f.setor || '—'}</td>
                      <td className="py-3.5 px-4 text-center">
                        <Checkbox
                          checked={item.incluir}
                          onCheckedChange={() => handleToggleIncluir(f.id)}
                          aria-label={`Incluir ${f.nome} no 13º`}
                          className="border-gray-300"
                        />
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono font-bold text-gray-900 tabular-nums">
                        {formatCurrency(item.valor || 0)}
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={!canEdit || gerando}
                          onClick={() => setGerandoFolhaPara(item)}
                          className="h-7 px-2 text-[11px] text-teal-800 border-teal-200 hover:bg-teal-50"
                          title={`Gerar Conta a Pagar do 13º de ${f.nome}`}
                        >
                          <Landmark className="w-3 h-3 mr-1" />
                          13º
                        </Button>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
            <tfoot>
              <tr className="bg-[#FAF9F7] border-t border-[#ECEAE4] font-semibold text-gray-700">
                <td colSpan={5} className="py-3 px-4 text-xs">
                  {selecionados.length} de {itensFiltrados.length} colaboradores incluídos no 13º
                </td>
                <td
                  colSpan={2}
                  className="py-3 px-4 text-right text-teal-900 font-bold tabular-nums"
                >
                  {formatCurrency(totalValor)}
                </td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      </Card>

      {/* Modal confirmação individual */}
      <Dialog open={!!gerandoFolhaPara} onOpenChange={(o) => !o && setGerandoFolhaPara(null)}>
        <DialogContent className="sm:max-w-[460px]">
          <DialogHeader>
            <DialogTitle className="text-lg font-bold text-gray-900">
              Gerar 13º de {gerandoFolhaPara?.funcionario.nome}
            </DialogTitle>
            <DialogDescription className="text-xs text-gray-500">
              Será criada uma Conta a Pagar no valor cheio, sem descontos.
            </DialogDescription>
          </DialogHeader>
          {gerandoFolhaPara && (
            <div className="space-y-4 text-xs">
              <div className="p-3 bg-gray-50 rounded-xl border border-[#ECEAE4]">
                <div className="font-semibold text-gray-900 text-sm">
                  {gerandoFolhaPara.funcionario.nome}
                </div>
                <div className="text-gray-500 mt-0.5">
                  {gerandoFolhaPara.funcionario.cargo} •{' '}
                  {gerandoFolhaPara.funcionario.unidade || gerandoFolhaPara.funcionario.setor}
                </div>
                <div className="text-[11px] text-teal-700 font-mono mt-1">
                  PIX: {gerandoFolhaPara.funcionario.chave_pix || 'Não cadastrada'}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label className="text-xs font-semibold text-gray-700">Vencimento *</Label>
                  <Input
                    type="date"
                    value={vencimento}
                    onChange={(e) => setVencimento(e.target.value)}
                    className="mt-1 font-mono"
                  />
                </div>
                <div>
                  <Label className="text-xs font-semibold text-gray-700">Valor do 13º *</Label>
                  <Input
                    type="number"
                    step="0.01"
                    value={gerandoFolhaPara.valor || ''}
                    onChange={(e) =>
                      setGerandoFolhaPara({
                        ...gerandoFolhaPara,
                        valor: parseFloat(e.target.value) || 0,
                      })
                    }
                    className="mt-1 font-mono font-bold text-gray-900"
                  />
                </div>
              </div>

              <div className="p-3 bg-amber-50/60 border border-amber-200 rounded-xl text-[11px] text-amber-900">
                Terceiros entram pelo valor cheio do contrato (sem encargos CLT, sem desconto). O
                pagamento é feito por fora, na folha do prestador.
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setGerandoFolhaPara(null)}>
              Cancelar
            </Button>
            <Button
              disabled={gerando || !gerandoFolhaPara?.valor}
              onClick={() =>
                gerandoFolhaPara && gerarContaPagar(gerandoFolhaPara, gerandoFolhaPara.valor)
              }
              className="bg-teal-700 hover:bg-teal-800 text-white"
            >
              {gerando ? 'Gerando...' : 'Confirmar'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Relatório A4 de impressão */}
      <RelatorioListagemImpressaoModal
        open={relatorioImpressaoOpen}
        onOpenChange={setRelatorioImpressaoOpen}
        titulo="13º Salário (Décimo) — Listagem por Unidade"
        subtitulo="Folha anual do décimo — funcionários CLT e terceirizados (terceiro pelo valor cheio, sem encargos CLT)"
        badgeDestaque="Recursos Humanos"
        empresa={currentEmpresa}
        usuarioNome={user?.name || user?.email || 'Administrador'}
        filtrosDescricao={descricaoFiltros}
        itens={itensParaImpressao}
        colunas={colunas}
        totais={totalizadores}
        mensagemVazio="Nenhum colaborador no 13º para os filtros ou seleção atual."
        orientacao="landscape"
      />
    </div>
  )
}
