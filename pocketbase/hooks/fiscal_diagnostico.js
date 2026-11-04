// Diagnóstico da integração fiscal: consulta a conta no provedor e devolve o que
// realmente está habilitado (empresa encontrada, certificado A1, NF-e Recebidas/MDe).
// GET /backend/v1/fiscal/diagnostico?empresa_id=...
routerAdd(
  'GET',
  '/backend/v1/fiscal/diagnostico',
  (e) => {
    function soDigitos(v) {
      return String(v == null ? '' : v).replace(/[^0-9]/g, '')
    }
    function b64(input) {
      const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
      let out = ''
      let i = 0
      while (i < input.length) {
        const c1 = input.charCodeAt(i++) & 0xff
        const c2 = i < input.length ? input.charCodeAt(i++) & 0xff : NaN
        const c3 = i < input.length ? input.charCodeAt(i++) & 0xff : NaN
        const e1 = c1 >> 2
        const e2 = ((c1 & 3) << 4) | (isNaN(c2) ? 0 : c2 >> 4)
        const e3 = isNaN(c2) ? 64 : ((c2 & 15) << 2) | (isNaN(c3) ? 0 : c3 >> 6)
        const e4 = isNaN(c3) ? 64 : c3 & 63
        out +=
          chars.charAt(e1) +
          chars.charAt(e2) +
          (e3 === 64 ? '=' : chars.charAt(e3)) +
          (e4 === 64 ? '=' : chars.charAt(e4))
      }
      return out
    }

    const authRecord = e.auth
    if (!authRecord) return e.json(401, { error: 'Não autorizado' })

    const empresaId = e.request.url.query().get('empresa_id') || ''
    if (!empresaId) return e.json(400, { error: 'Informe empresa_id' })

    let papel = ''
    try {
      const membros = $app.findRecordsByFilter(
        'empresa_membros',
        `usuario_id = '${authRecord.id}' && empresa_id = '${empresaId}'`,
        '',
        1,
        0,
      )
      if (membros && membros.length > 0) papel = membros[0].getString('role')
    } catch (_) {}
    if (papel !== 'admin' && papel !== 'financeiro') {
      return e.json(403, { error: 'Sem permissão' })
    }

    const token = $secrets.get('FISCAL_TOKEN') || ''
    if (!token) {
      return e.json(200, {
        success: true,
        token_configurado: false,
        mensagem: 'Token da API fiscal não configurado no servidor.',
      })
    }

    let cnpjAlvo = ''
    let ambiente = 'producao'
    try {
      const cfg = $app.findRecordsByFilter(
        'config_api_fiscal',
        `empresa_id = '${empresaId}'`,
        '',
        1,
        0,
      )
      if (cfg && cfg.length > 0) {
        cnpjAlvo = soDigitos(cfg[0].getString('cnpj_consulta'))
        ambiente = cfg[0].getString('ambiente') || 'producao'
      }
    } catch (_) {}
    if (!cnpjAlvo) {
      try {
        const emp = $app.findRecordById('empresas', empresaId)
        cnpjAlvo = soDigitos(emp.getString('cnpj'))
      } catch (_) {}
    }

    const baseUrl =
      ambiente === 'homologacao'
        ? 'https://homologacao.focusnfe.com.br/v2'
        : 'https://api.focusnfe.com.br/v2'

    let empresas = []
    try {
      const res = $http.send({
        url: baseUrl + '/empresas',
        method: 'GET',
        headers: { Authorization: 'Basic ' + b64(token + ':'), Accept: 'application/json' },
        timeout: 25,
      })
      if (res.statusCode === 401) {
        return e.json(200, {
          success: false,
          token_configurado: true,
          token_valido: false,
          mensagem:
            'O token foi recusado pelo provedor. Confira se é o token master da conta e se o ambiente (produção/homologação) confere.',
        })
      }
      if (res.statusCode !== 200) {
        return e.json(200, {
          success: false,
          token_configurado: true,
          token_valido: false,
          mensagem: 'O provedor respondeu HTTP ' + res.statusCode + ' ao listar as empresas.',
        })
      }
      empresas = res.json
      if (!empresas) {
        try {
          empresas = JSON.parse(new TextDecoder().decode(res.body || new Uint8Array()) || '[]')
        } catch (_) {
          empresas = []
        }
      }
    } catch (err) {
      return e.json(200, {
        success: false,
        token_configurado: true,
        token_valido: false,
        mensagem: 'Falha de conexão com o provedor: ' + (err?.message || err),
      })
    }

    if (!Array.isArray(empresas)) empresas = []
    let empresa = null
    for (const emp of empresas) {
      if (soDigitos(emp.cnpj) === cnpjAlvo) {
        empresa = emp
        break
      }
    }

    if (!empresa) {
      return e.json(200, {
        success: true,
        token_configurado: true,
        token_valido: true,
        empresa_encontrada: false,
        cnpj_consultado: cnpjAlvo,
        empresas_na_conta: empresas.map((x) => soDigitos(x.cnpj)),
        certificado_ok: false,
        mde_habilitado: false,
        mensagem:
          'O CNPJ ' +
          cnpjAlvo +
          ' não está cadastrado na conta do provedor. Cadastre a empresa com o certificado A1 antes de sincronizar.',
      })
    }

    let certOk = false
    let certAte = ''
    try {
      certAte = String(empresa.certificado_valido_ate || '')
      if (certAte) {
        const exp = new Date(certAte).getTime()
        certOk = !isNaN(exp) && exp > Date.now()
      }
    } catch (_) {}

    const mde = empresa.habilita_manifestacao === true
    const mensagem = mde
      ? 'Tudo pronto: empresa encontrada, certificado válido e NF-e Recebidas (MDe) habilitado.'
      : 'A empresa existe e o certificado está lá, mas o recurso de NF-e Recebidas (Manifestação do Destinatário / MDe) está DESABILITADO nesta conta. É esse recurso que permite listar e manifestar as notas recebidas — sem ele a consulta é recusada com "CNPJ do emitente não autorizado".'

    return e.json(200, {
      success: true,
      token_configurado: true,
      token_valido: true,
      empresa_encontrada: true,
      empresa_id_provedor: empresa.id,
      empresa_nome: empresa.nome,
      cnpj_consultado: cnpjAlvo,
      certificado_ok: certOk,
      certificado_valido_ate: certAte,
      mde_habilitado: mde,
      ambiente: ambiente,
      mensagem: mensagem,
    })
  },
  $apis.requireAuth(),
)
