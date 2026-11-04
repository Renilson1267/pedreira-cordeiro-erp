import React, { useCallback, useEffect, useState } from 'react'
import { useCompany } from '@/contexts/CompanyContext'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { toast } from '@/hooks/use-toast'
import { formatarCnpj, apenasDigitos, validarCnpj } from '@/lib/brasilApi'
import { formatDateTime } from '@/lib/formatters'
import {
  fiscalService,
  PROVEDOR_LABELS,
  type ConfigApiFiscal,
  type ProvedorFiscal,
  type AmbienteFiscal,
  type DiagnosticoFiscal,
} from '@/services/fiscal'
import {
  Cloud,
  RefreshCw,
  Loader2,
  ShieldCheck,
  ShieldAlert,
  Save,
  KeyRound,
  Info,
  CheckCircle2,
  AlertTriangle,
  Receipt,
  Stethoscope,
  XCircle,
} from 'lucide-react'

/**
 * Configuração da integração com a API fiscal (NF-e recebidas).
 * O token é cadastrado no SERVIDOR como segredo FISCAL_TOKEN — não existe campo
 * de token aqui, e ele nunca é devolvido pela API.
 */
export default function ConfigFiscal() {
  const { currentEmpresa, isAdmin } = useCompany()

  const [loading, setLoading] = useState(true)
  const [salvando, setSalvando] = useState(false)
  const [sincronizando, setSincronizando] = useState(false)

  const [config, setConfig] = useState<ConfigApiFiscal | null>(null)
  const [tokenConfigurado, setTokenConfigurado] = useState(false)
  const [diag, setDiag] = useState<DiagnosticoFiscal | null>(null)
  const [diagnosticando, setDiagnosticando] = useState(false)

  const [provedor, setProvedor] = useState<ProvedorFiscal>('focus_nfe')
  const [ambiente, setAmbiente] = useState<AmbienteFiscal>('producao')
  const [cnpjConsulta, setCnpjConsulta] = useState('')
  const [ativo, setAtivo] = useState(true)
  const [sincronizarDiario, setSincronizarDiario] = useState(false)

  const carregar = useCallback(async () => {
    if (!currentEmpresa) return
    setLoading(true)
    try {
      const res = await fiscalService.obterConfig(currentEmpresa.id)
      const cfg = res.config
      setConfig(cfg)
      setTokenConfigurado(Boolean(res.token_configurado))
      if (cfg) {
        setProvedor(cfg.provedor)
        setAmbiente(cfg.ambiente)
        setCnpjConsulta(cfg.cnpj_consulta ? formatarCnpj(cfg.cnpj_consulta) : '')
        setAtivo(cfg.ativo)
        setSincronizarDiario(cfg.sincronizar_diario)
      } else if (currentEmpresa.cnpj) {
        setCnpjConsulta(formatarCnpj(currentEmpresa.cnpj))
      }
    } catch (err: any) {
      toast({
        title: 'Não foi possível carregar a configuração',
        description: err?.message || 'Verifique a conexão.',
        variant: 'destructive',
      })
    } finally {
      setLoading(false)
    }
  }, [currentEmpresa])

  useEffect(() => {
    carregar()
  }, [carregar])

  const handleDiagnosticar = async () => {
    if (!currentEmpresa) return
    try {
      setDiagnosticando(true)
      const res = await fiscalService.diagnosticar(currentEmpresa.id)
      setDiag(res)
      if (!res.mde_habilitado && res.empresa_encontrada) {
        toast({
          title: 'NF-e Recebidas desabilitado',
          description: 'Ative o recurso MDe no painel do Focus NFe para sincronizar.',
          variant: 'destructive',
        })
      } else if (res.mde_habilitado) {
        toast({ title: 'Tudo pronto', description: 'Pode sincronizar as notas.' })
      }
    } catch (err: any) {
      toast({
        title: 'Falha no diagnóstico',
        description: err?.message || 'Tente novamente.',
        variant: 'destructive',
      })
    } finally {
      setDiagnosticando(false)
    }
  }

  const handleSalvar = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!currentEmpresa) return
    const digitos = apenasDigitos(cnpjConsulta)
    if (!validarCnpj(digitos)) {
      toast({
        title: 'CNPJ inválido',
        description: 'Confira os 14 dígitos.',
        variant: 'destructive',
      })
      return
    }
    try {
      setSalvando(true)
      const res = await fiscalService.salvarConfig({
        empresa_id: currentEmpresa.id,
        provedor,
        ambiente,
        cnpj_consulta: digitos,
        ativo,
        sincronizar_diario: sincronizarDiario,
      })
      setConfig(res.config)
      setTokenConfigurado(Boolean(res.token_configurado))
      toast({ title: 'Configuração salva', description: 'A integração fiscal foi atualizada.' })
    } catch (err: any) {
      toast({
        title: 'Erro ao salvar',
        description: err?.message || 'Tente novamente.',
        variant: 'destructive',
      })
    } finally {
      setSalvando(false)
    }
  }

  const handleSincronizar = async () => {
    if (!currentEmpresa) return
    try {
      setSincronizando(true)
      const res = await fiscalService.sincronizar(currentEmpresa.id)
      toast({
        title: `${res.importadas} nota(s) nova(s)`,
        description: `${res.atualizadas} atualizada(s) • ${res.ignoradas} sem alteração. Veja em Conferência de NF.`,
      })
      await carregar()
    } catch (err: any) {
      const msg = String(err?.message || err)
      toast({
        title: 'Falha na sincronização',
        description: msg.includes('FISCAL_TOKEN')
          ? 'O token da API fiscal ainda não foi cadastrado no servidor.'
          : msg,
        variant: 'destructive',
      })
    } finally {
      setSincronizando(false)
    }
  }

  if (!currentEmpresa) return null

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-gray-900">
            Integração Fiscal — NF-e Recebidas
          </h1>
          <p className="text-xs text-gray-500">
            Busca automática das notas emitidas contra o CNPJ da empresa, direto da SEFAZ
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            onClick={handleDiagnosticar}
            disabled={diagnosticando}
            className="border-[#ECEAE4] hover:bg-teal-50 text-teal-800 rounded-xl text-xs h-9"
            title="Verificar conta, certificado e habilitação do recurso no provedor"
          >
            {diagnosticando ? (
              <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
            ) : (
              <Stethoscope className="w-4 h-4 mr-1.5" />
            )}
            Diagnóstico
          </Button>
          <Button
            variant="outline"
            onClick={handleSincronizar}
            disabled={sincronizando || !tokenConfigurado}
            className="border-[#ECEAE4] hover:bg-teal-50 text-teal-800 rounded-xl text-xs h-9"
            title={!tokenConfigurado ? 'Cadastre o token no servidor primeiro' : undefined}
          >
            {sincronizando ? (
              <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
            ) : (
              <RefreshCw className="w-4 h-4 mr-1.5" />
            )}
            Sincronizar agora
          </Button>
          <Button
            onClick={() => {
              window.location.href = '/financeiro/notas-fiscais'
            }}
            className="bg-teal-700 hover:bg-teal-800 text-white rounded-xl text-xs h-9"
          >
            <Receipt className="w-4 h-4 mr-1.5" />
            Ver notas
          </Button>
        </div>
      </div>

      <Card
        className={`rounded-2xl p-4 shadow-xs border ${
          tokenConfigurado
            ? 'border-emerald-200 bg-emerald-50/40'
            : 'border-amber-200 bg-amber-50/40'
        }`}
      >
        <div className="flex items-start gap-3">
          {tokenConfigurado ? (
            <ShieldCheck className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
          ) : (
            <ShieldAlert className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
          )}
          <div className="min-w-0">
            <div
              className={`text-sm font-bold ${
                tokenConfigurado ? 'text-emerald-900' : 'text-amber-900'
              }`}
            >
              {tokenConfigurado
                ? 'Token da API fiscal cadastrado no servidor'
                : 'Token da API fiscal ainda não cadastrado'}
            </div>
            <p className="text-[11px] text-gray-600 mt-0.5">
              {tokenConfigurado
                ? 'O token fica guardado como segredo no servidor (FISCAL_TOKEN) e não é exposto ao navegador.'
                : 'Por segurança o token não é digitado nesta tela: ele é gravado como segredo FISCAL_TOKEN no servidor, então nenhum operador consegue lê-lo pelo navegador.'}
            </p>
          </div>
        </div>
      </Card>

      {diag && (
        <Card
          className={`rounded-2xl p-4 shadow-xs border ${
            diag.mde_habilitado
              ? 'border-emerald-200 bg-emerald-50/40'
              : 'border-red-200 bg-red-50/40'
          }`}
        >
          <div className="flex items-start gap-3">
            {diag.mde_habilitado ? (
              <ShieldCheck className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
            ) : (
              <ShieldAlert className="w-5 h-5 text-red-700 shrink-0 mt-0.5" />
            )}
            <div className="min-w-0 flex-1">
              <div
                className={`text-sm font-bold ${
                  diag.mde_habilitado ? 'text-emerald-900' : 'text-red-900'
                }`}
              >
                {diag.mde_habilitado
                  ? 'Integração pronta no provedor'
                  : 'Recurso de NF-e Recebidas desabilitado no provedor'}
              </div>
              <p className="text-[11px] text-gray-700 mt-1 whitespace-pre-line">{diag.mensagem}</p>

              <dl className="mt-2.5 grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10px]">
                <div>
                  <dt className="text-gray-500">Token</dt>
                  <dd className="flex items-center gap-1 font-semibold">
                    {diag.token_valido ? (
                      <>
                        <CheckCircle2 className="w-3 h-3 text-emerald-600" /> válido
                      </>
                    ) : (
                      <>
                        <XCircle className="w-3 h-3 text-red-600" /> recusado
                      </>
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="text-gray-500">Empresa na conta</dt>
                  <dd className="flex items-center gap-1 font-semibold">
                    {diag.empresa_encontrada ? (
                      <>
                        <CheckCircle2 className="w-3 h-3 text-emerald-600" /> encontrada
                      </>
                    ) : (
                      <>
                        <XCircle className="w-3 h-3 text-red-600" /> ausente
                      </>
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="text-gray-500">Certificado A1</dt>
                  <dd className="flex items-center gap-1 font-semibold">
                    {diag.certificado_ok ? (
                      <>
                        <CheckCircle2 className="w-3 h-3 text-emerald-600" /> válido
                      </>
                    ) : (
                      <>
                        <XCircle className="w-3 h-3 text-red-600" /> ausente/vencido
                      </>
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="text-gray-500">NF-e Recebidas (MDe)</dt>
                  <dd className="flex items-center gap-1 font-semibold">
                    {diag.mde_habilitado ? (
                      <>
                        <CheckCircle2 className="w-3 h-3 text-emerald-600" /> habilitado
                      </>
                    ) : (
                      <>
                        <XCircle className="w-3 h-3 text-red-600" /> desabilitado
                      </>
                    )}
                  </dd>
                </div>
              </dl>

              {diag.certificado_valido_ate && (
                <p className="text-[10px] text-gray-500 mt-2">
                  Certificado válido até{' '}
                  {new Date(diag.certificado_valido_ate).toLocaleDateString('pt-BR')}
                  {diag.empresa_nome ? ` • ${diag.empresa_nome}` : ''}
                </p>
              )}
            </div>
          </div>
        </Card>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card className="lg:col-span-2 rounded-2xl border-[#ECEAE4] bg-white shadow-xs p-5">
          <form onSubmit={handleSalvar} className="space-y-4 text-xs">
            <div className="flex items-center gap-2 pb-2 border-b border-[#ECEAE4]">
              <Cloud className="w-4 h-4 text-teal-700" />
              <span className="font-bold text-sm text-gray-900">Dados da integração</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label className="text-xs font-semibold text-gray-700">Provedor</Label>
                <Select value={provedor} onValueChange={(v) => setProvedor(v as ProvedorFiscal)}>
                  <SelectTrigger className="mt-1">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="focus_nfe">{PROVEDOR_LABELS.focus_nfe}</SelectItem>
                    <SelectItem value="nuvem_fiscal">{PROVEDOR_LABELS.nuvem_fiscal}</SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-[10px] text-gray-500 mt-1">
                  Somente o Focus NFe está implementado nesta versão.
                </p>
              </div>

              <div>
                <Label className="text-xs font-semibold text-gray-700">Ambiente</Label>
                <Select value={ambiente} onValueChange={(v) => setAmbiente(v as AmbienteFiscal)}>
                  <SelectTrigger className="mt-1">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="producao">Produção</SelectItem>
                    <SelectItem value="homologacao">Homologação (testes)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div>
              <Label className="text-xs font-semibold text-gray-700">
                CNPJ consultado (destinatário das notas) *
              </Label>
              <Input
                value={cnpjConsulta}
                onChange={(e) => setCnpjConsulta(formatarCnpj(e.target.value))}
                placeholder="00.000.000/0000-00"
                className="mt-1 font-mono"
              />
              <p className="text-[10px] text-gray-500 mt-1">
                É o CNPJ que aparece como destinatário na nota — normalmente a matriz. Cada filial
                com CNPJ próprio precisa da sua própria configuração.
              </p>
            </div>

            <div className="space-y-2 pt-1">
              <label className="flex items-start gap-2 text-[11px] text-gray-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={ativo}
                  onChange={(e) => setAtivo(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  <strong>Integração ativa</strong> — permite sincronizar notas sob demanda.
                </span>
              </label>
              <label className="flex items-start gap-2 text-[11px] text-gray-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={sincronizarDiario}
                  onChange={(e) => setSincronizarDiario(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  <strong>Sincronizar automaticamente</strong> — a rotina diária busca as notas
                  novas sem ninguém clicar.
                </span>
              </label>
            </div>

            <div className="pt-2 flex justify-end">
              <Button
                type="submit"
                disabled={salvando || !isAdmin}
                className="bg-teal-700 hover:bg-teal-800 text-white rounded-xl"
                title={!isAdmin ? 'Apenas administradores podem alterar' : undefined}
              >
                {salvando ? (
                  <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                ) : (
                  <Save className="w-3.5 h-3.5 mr-1.5" />
                )}
                Salvar configuração
              </Button>
            </div>
          </form>
        </Card>

        <div className="space-y-4">
          <Card className="rounded-2xl border-[#ECEAE4] bg-white shadow-xs p-4">
            <div className="flex items-center gap-2 mb-3">
              <CheckCircle2 className="w-4 h-4 text-teal-700" />
              <span className="font-bold text-sm text-gray-900">Situação</span>
            </div>

            {loading ? (
              <div className="text-[11px] text-gray-400 flex items-center gap-1.5">
                <Loader2 className="w-3.5 h-3.5 animate-spin" /> Carregando...
              </div>
            ) : (
              <dl className="space-y-2 text-[11px]">
                <div className="flex justify-between gap-2">
                  <dt className="text-gray-500">Configurada</dt>
                  <dd>
                    <Badge
                      variant="outline"
                      className={
                        config
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          : 'bg-gray-100 text-gray-700 border-gray-300'
                      }
                    >
                      {config ? 'Sim' : 'Não'}
                    </Badge>
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-gray-500">Última sincronização</dt>
                  <dd className="font-mono text-gray-800">
                    {config?.ultima_sync ? formatDateTime(config.ultima_sync) : '—'}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-gray-500">Versão SEFAZ</dt>
                  <dd className="font-mono text-gray-800">{config?.ultima_versao ?? 0}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-gray-500">Total importadas</dt>
                  <dd className="font-mono font-bold text-gray-900">
                    {config?.total_importadas ?? 0}
                  </dd>
                </div>
              </dl>
            )}

            {config?.ultimo_erro && (
              <div className="mt-3 p-2 rounded-lg bg-red-50 border border-red-200 text-[10px] text-red-800 flex gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span className="break-words">{config.ultimo_erro}</span>
              </div>
            )}
          </Card>

          <Card className="rounded-2xl border-[#ECEAE4] bg-[#FAF9F7] shadow-xs p-4">
            <div className="flex items-center gap-2 mb-2">
              <Info className="w-4 h-4 text-teal-700" />
              <span className="font-bold text-sm text-gray-900">Como funciona</span>
            </div>
            <ol className="text-[11px] text-gray-600 space-y-1.5 list-decimal list-inside">
              <li>O certificado A1 é cadastrado no painel do provedor, não no ERP.</li>
              <li>O provedor devolve um token — ele vira o segredo FISCAL_TOKEN no servidor.</li>
              <li>
                A sincronização lista por <em>versão</em>: traz só o que o ERP ainda não conhece e
                mantém cancelamento e manifestação atualizados.
              </li>
              <li>As notas entram como Pendentes na conferência, para revisão.</li>
            </ol>
            <div className="mt-3 pt-2 border-t border-[#ECEAE4] text-[10px] text-gray-500 flex items-start gap-1.5">
              <KeyRound className="w-3.5 h-3.5 shrink-0 mt-0.5 text-teal-700" />
              <span>
                A SEFAZ libera primeiro só o <strong>resumo</strong> da nota. O XML completo, com os
                itens, exige manifestar a nota (Ciência da Operação) — o módulo de conferência
                mostra quando for o caso.
              </span>
            </div>
          </Card>
        </div>
      </div>
    </div>
  )
}
