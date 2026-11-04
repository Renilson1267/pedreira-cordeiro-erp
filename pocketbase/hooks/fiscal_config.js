// Leitura da configuração da integração fiscal (API de NF-e recebidas)
// GET /backend/v1/fiscal/config?empresa_id=...
// O TOKEN nunca sai do servidor: mora em $secrets e aqui só informamos se existe.
routerAdd(
  'GET',
  '/backend/v1/fiscal/config',
  (e) => {
    const authRecord = e.auth
    if (!authRecord) return e.json(401, { error: 'Não autorizado' })

    const empresaId = e.request.url.query().get('empresa_id') || ''
    if (!empresaId) return e.json(400, { error: 'Informe empresa_id' })

    // Permissão: admin ou financeiro na empresa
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
    } catch (_) {
      papel = ''
    }
    if (papel !== 'admin' && papel !== 'financeiro') {
      // Admin em qualquer empresa também pode (mesma regra do restante do ERP)
      let adminGeral = false
      try {
        const adm = $app.findRecordsByFilter(
          'empresa_membros',
          `usuario_id = '${authRecord.id}' && role = 'admin'`,
          '',
          1,
          0,
        )
        adminGeral = !!(adm && adm.length > 0)
      } catch (_) {
        adminGeral = false
      }
      if (!adminGeral) return e.json(403, { error: 'Sem permissão para a integração fiscal' })
    }

    let config = null
    try {
      const lista = $app.findRecordsByFilter(
        'config_api_fiscal',
        `empresa_id = '${empresaId}'`,
        '',
        1,
        0,
      )
      if (lista && lista.length > 0) {
        const c = lista[0]
        config = {
          id: c.id,
          provedor: c.getString('provedor') || 'focus_nfe',
          ambiente: c.getString('ambiente') || 'producao',
          cnpj_consulta: c.getString('cnpj_consulta'),
          ativo: c.getBool('ativo'),
          sincronizar_diario: c.getBool('sincronizar_diario'),
          ultima_versao: c.getInt('ultima_versao') || 0,
          ultima_sync: c.getString('ultima_sync') || '',
          ultimo_erro: c.getString('ultimo_erro') || '',
          total_importadas: c.getInt('total_importadas') || 0,
        }
      }
    } catch (err) {
      return e.json(500, { error: 'Falha ao ler configuração: ' + (err?.message || err) })
    }

    const token = $secrets.get('FISCAL_TOKEN') || ''

    return e.json(200, {
      success: true,
      config: config,
      token_configurado: !!token,
      provedores_suportados: ['focus_nfe', 'nuvem_fiscal'],
    })
  },
  $apis.requireAuth(),
)
