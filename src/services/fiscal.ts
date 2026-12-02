import pb from '@/lib/pocketbase/client'

export type ProvedorFiscal = 'focus_nfe' | 'nuvem_fiscal' | 'outro'
export type AmbienteFiscal = 'producao' | 'homologacao'

export const PROVEDOR_LABELS: Record<ProvedorFiscal, string> = {
  focus_nfe: 'Focus NFe',
  nuvem_fiscal: 'Nuvem Fiscal',
  outro: 'Outro provedor',
}

export interface ConfigApiFiscal {
  id: string
  provedor: ProvedorFiscal
  ambiente: AmbienteFiscal
  cnpj_consulta: string
  ativo: boolean
  sincronizar_diario: boolean
  ultima_versao: number
  ultima_sync: string
  ultimo_erro: string
  total_importadas: number
}

export interface ConfigFiscalResposta {
  success: boolean
  config: ConfigApiFiscal | null
  token_configurado: boolean
  provedores_suportados: string[]
}

export interface DiagnosticoFiscal {
  success: boolean
  token_configurado: boolean
  token_valido?: boolean
  empresa_encontrada?: boolean
  empresa_id_provedor?: number
  empresa_nome?: string
  cnpj_consultado?: string
  certificado_ok?: boolean
  certificado_valido_ate?: string
  mde_habilitado?: boolean
  ambiente?: string
  empresas_na_conta?: string[]
  mensagem?: string
}

export interface SincronizacaoResultado {
  success: boolean
  provedor: string
  ambiente: string
  paginas: number
  versao_inicial: number
  versao_final: number
  importadas: number
  atualizadas: number
  ignoradas: number
  erros: string[]
}

export interface SalvarConfigPayload {
  empresa_id: string
  provedor: ProvedorFiscal
  ambiente: AmbienteFiscal
  cnpj_consulta: string
  ativo: boolean
  sincronizar_diario: boolean
}

/**
 * Integração com API fiscal para buscar as NF-e RECEBIDAS (emitidas contra o CNPJ).
 * O token vive em $secrets no servidor (FISCAL_TOKEN) — nunca trafega para o navegador.
 */
export const fiscalService = {
  async obterConfig(empresaId: string): Promise<ConfigFiscalResposta> {
    return pb.send<ConfigFiscalResposta>(
      `/backend/v1/fiscal/config?empresa_id=${encodeURIComponent(empresaId)}`,
      { method: 'GET' },
    )
  },

  async salvarConfig(payload: SalvarConfigPayload): Promise<{
    success: boolean
    config: ConfigApiFiscal
    token_configurado: boolean
  }> {
    return pb.send('/backend/v1/fiscal/config/salvar', {
      method: 'POST',
      body: payload,
    })
  },

  async diagnosticar(empresaId: string): Promise<DiagnosticoFiscal> {
    return pb.send<DiagnosticoFiscal>(
      `/backend/v1/fiscal/diagnostico?empresa_id=${encodeURIComponent(empresaId)}`,
      { method: 'GET' },
    )
  },

  async sincronizar(empresaId: string): Promise<SincronizacaoResultado> {
    return pb.send<SincronizacaoResultado>('/backend/v1/fiscal/sincronizar', {
      method: 'POST',
      body: { empresa_id: empresaId },
    })
  },

  async importarXml(
    empresaId: string,
    notaId: string,
  ): Promise<{ itens: number; valor_total: number }> {
    return pb.send('/backend/v1/fiscal/importar-xml', {
      method: 'POST',
      body: { empresa_id: empresaId, nota_id: notaId },
    })
  },
}

export default fiscalService
