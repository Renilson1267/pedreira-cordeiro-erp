// Salva a configuração da integração fiscal (por empresa).
// POST /backend/v1/fiscal/config/salvar   body: { empresa_id, provedor, ambiente, cnpj_consulta, ativo, sincronizar_diario }
// SOMENTE ADMIN. O token NÃO é gravado aqui — vive em $secrets (FISCAL_TOKEN).
routerAdd(
  'POST',
  '/backend/v1/fiscal/config/salvar',
  (e) => {
    const authRecord = e.auth
    if (!authRecord) return e.json(401, { error: 'Não autorizado' })

    let body = {}
    try {
      body = e.requestInfo().body || {}
    } catch (_) {
      body = {}
    }

    const empresaId = String(body.empresa_id || '')
    if (!empresaId) return e.json(400, { error: 'Informe empresa_id' })

    // Somente admin
    let isAdmin = false
    try {
      const adm = $app.findRecordsByFilter(
        'empresa_membros',
        `usuario_id = '${authRecord.id}' && role = 'admin'`,
        '',
        1,
        0,
      )
      isAdmin = !!(adm && adm.length > 0)
    } catch (_) {
      isAdmin = false
    }
    if (!isAdmin)
      return e.json(403, { error: 'Apenas administradores configuram a integração fiscal' })

    const cnpj = String(body.cnpj_consulta || '').replace(/[^0-9]/g, '')
    if (cnpj.length !== 14) return e.json(400, { error: 'CNPJ deve ter 14 dígitos.' })

    const provedor = String(body.provedor || 'focus_nfe')
    if (provedor !== 'focus_nfe' && provedor !== 'nuvem_fiscal' && provedor !== 'outro') {
      return e.json(400, { error: 'Provedor inválido.' })
    }
    const ambiente = String(body.ambiente || 'producao')
    if (ambiente !== 'producao' && ambiente !== 'homologacao') {
      return e.json(400, { error: 'Ambiente inválido.' })
    }

    try {
      let rec = null
      const lista = $app.findRecordsByFilter(
        'config_api_fiscal',
        `empresa_id = '${empresaId}'`,
        '',
        1,
        0,
      )
      if (lista && lista.length > 0) {
        rec = lista[0]
      } else {
        const col = $app.findCollectionByNameOrId('config_api_fiscal')
        rec = new Record(col)
        rec.set('empresa_id', empresaId)
        rec.set('ultima_versao', 0)
        rec.set('total_importadas', 0)
      }

      rec.set('provedor', provedor)
      rec.set('ambiente', ambiente)
      rec.set('cnpj_consulta', cnpj)
      rec.set('ativo', body.ativo !== false)
      rec.set('sincronizar_diario', body.sincronizar_diario === true)
      $app.save(rec)

      return e.json(200, {
        success: true,
        config: {
          id: rec.id,
          provedor: provedor,
          ambiente: ambiente,
          cnpj_consulta: cnpj,
          ativo: rec.getBool('ativo'),
          sincronizar_diario: rec.getBool('sincronizar_diario'),
          ultima_versao: rec.getInt('ultima_versao') || 0,
          ultima_sync: rec.getString('ultima_sync') || '',
          ultimo_erro: rec.getString('ultimo_erro') || '',
          total_importadas: rec.getInt('total_importadas') || 0,
        },
        token_configurado: !!($secrets.get('FISCAL_TOKEN') || ''),
      })
    } catch (err) {
      return e.json(500, { error: 'Falha ao salvar: ' + (err?.message || err) })
    }
  },
  $apis.requireAuth(),
)
