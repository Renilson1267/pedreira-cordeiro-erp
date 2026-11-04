// Importa o XML completo de uma NF-e recebida (baixa na API fiscal e preenche itens/valores).
// POST /backend/v1/fiscal/importar-xml   body: { empresa_id, nota_id }
// Mantém funcionando mesmo quando a API fiscal só tem o RESUMO da nota.
routerAdd(
  'POST',
  '/backend/v1/fiscal/importar-xml',
  (e) => {
    const authRecord = e.auth
    if (!authRecord) return e.json(401, { error: 'Não autorizado' })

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
    function num(v) {
      if (typeof v === 'number') return isNaN(v) ? 0 : v
      const s = String(v == null ? '' : v)
        .replace(/[^0-9,.-]/g, '')
        .trim()
      if (!s) return 0
      const tv = s.indexOf(',') >= 0
      const tp = s.indexOf('.') >= 0
      let n = s
      if (tv && tp) n = s.replace(/\./g, '').replace(',', '.')
      else if (tv) n = s.replace(',', '.')
      const r = Number(n)
      return isNaN(r) ? 0 : r
    }
    function textoTag(xml, nomes) {
      for (let i = 0; i < nomes.length; i++) {
        const re = new RegExp('<' + nomes[i] + '(?:\\s[^>]*)?>([\\s\\S]*?)<\\/' + nomes[i] + '>')
        const m = xml.match(re)
        if (m && m[1] != null)
          return String(m[1])
            .replace(/<!\[CDATA\[|\]\]>/g, '')
            .trim()
      }
      return ''
    }

    let body = {}
    try {
      body = e.requestInfo().body || {}
    } catch (_) {
      body = {}
    }
    const empresaId = String(body.empresa_id || '')
    const notaId = String(body.nota_id || '')
    if (!empresaId || !notaId) return e.json(400, { error: 'Informe empresa_id e nota_id' })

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

    let nota = null
    try {
      nota = $app.findRecordById('notas_fornecedor', notaId)
    } catch (_) {
      nota = null
    }
    if (!nota) return e.json(404, { error: 'Nota não encontrada' })
    if (nota.getString('empresa_id') !== empresaId) {
      return e.json(403, { error: 'Nota de outra empresa' })
    }

    const chave = soDigitos(nota.getString('chave_acesso'))
    if (chave.length !== 44) return e.json(400, { error: 'Nota sem chave de acesso válida' })

    const token = $secrets.get('FISCAL_TOKEN') || ''
    if (!token) return e.json(400, { error: 'Token da API fiscal não configurado (FISCAL_TOKEN).' })

    let ambiente = 'producao'
    try {
      const cfg = $app.findRecordsByFilter(
        'config_api_fiscal',
        `empresa_id = '${empresaId}'`,
        '',
        1,
        0,
      )
      if (cfg && cfg.length > 0) ambiente = cfg[0].getString('ambiente') || 'producao'
    } catch (_) {}

    const baseUrl =
      ambiente === 'homologacao'
        ? 'https://homologacao.focusnfe.com.br/v2'
        : 'https://api.focusnfe.com.br/v2'

    let xml = ''
    try {
      const res = $http.send({
        url: baseUrl + '/nfes_recebidas/' + chave + '.xml',
        method: 'GET',
        headers: { Authorization: 'Basic ' + b64(token + ':') },
        timeout: 30,
      })
      if (res.statusCode === 200 && res.body) {
        try {
          xml = new TextDecoder().decode(res.body)
        } catch (_) {
          xml = ''
        }
      } else if (res.statusCode === 404) {
        return e.json(404, {
          error:
            'A API fiscal ainda não tem o XML completo desta nota. Manifeste a nota (Ciência da Operação ou Confirmação) para liberar o XML completo.',
          precisa_manifestar: true,
        })
      } else {
        let detalhe = ''
        try {
          detalhe = new TextDecoder().decode(res.body || new Uint8Array()).slice(0, 300)
        } catch (_) {}
        return e.json(502, {
          error: 'API fiscal respondeu HTTP ' + res.statusCode,
          detalhe: detalhe,
        })
      }
    } catch (errHttp) {
      return e.json(502, {
        error: 'Falha ao contactar a API fiscal: ' + (errHttp?.message || errHttp),
      })
    }

    // ---------- parse do XML (regex, sem DOM) ----------
    const itens = []
    try {
      const blocos = xml.split(/<det[\s>]/).slice(1)
      for (let i = 0; i < blocos.length; i++) {
        const bloco = blocos[i]
        const desc = textoTag(bloco, ['xProd'])
        if (!desc) continue
        const qtd = num(textoTag(bloco, ['qCom']) || textoTag(bloco, ['qTrib']))
        const unit = num(textoTag(bloco, ['vUnCom']) || textoTag(bloco, ['vUnTrib']))
        let total = num(textoTag(bloco, ['vProd']))
        if (!total && qtd && unit) total = Number((qtd * unit).toFixed(2))
        itens.push({
          codigo: textoTag(bloco, ['cProd']),
          descricao: desc,
          unidade: textoTag(bloco, ['uCom']) || textoTag(bloco, ['uTrib']),
          quantidade: qtd,
          valor_unitario: unit,
          valor_total: total,
          ncm: textoTag(bloco, ['NCM']),
          cfop: textoTag(bloco, ['CFOP']),
        })
      }
    } catch (_) {}

    const totalXml = num(textoNoBloco(xml, ['ICMSTot', 'total'], ['vNF']))
    const produtosXml = num(textoNoBloco(xml, ['ICMSTot', 'total'], ['vProd']))
    const freteXml = num(textoNoBloco(xml, ['ICMSTot', 'total'], ['vFrete']))
    const descXml = num(textoNoBloco(xml, ['ICMSTot', 'total'], ['vDesc']))
    const numeroXml = textoTag(xml, ['nNF'])
    const serieXml = textoTag(xml, ['serie'])

    try {
      if (itens.length) nota.set('itens', itens)
      if (totalXml) nota.set('valor_total', totalXml)
      if (produtosXml) nota.set('valor_produtos', produtosXml)
      if (freteXml) nota.set('valor_frete', freteXml)
      if (descXml) nota.set('valor_desconto', descXml)
      if (numeroXml && !nota.getString('numero')) nota.set('numero', numeroXml)
      if (serieXml && !nota.getString('serie')) nota.set('serie', serieXml)
      $app.save(nota)
    } catch (errSave) {
      return e.json(500, { error: 'Falha ao gravar a nota: ' + (errSave?.message || errSave) })
    }

    return e.json(200, {
      success: true,
      itens: itens.length,
      valor_total: totalXml,
      xml_bytes: xml.length,
    })
  },
  $apis.requireAuth(),
)
