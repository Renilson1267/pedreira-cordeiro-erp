// Sincroniza as NF-e RECEBIDAS (emitidas contra o CNPJ da empresa) a partir da API fiscal.
// POST /backend/v1/fiscal/sincronizar   body: { empresa_id }
// O token fica em $secrets (FISCAL_TOKEN) e nunca é devolvido ao navegador.
// Cria/atualiza registros em notas_fornecedor com origem_nota = 'sefaz'.
routerAdd(
  'POST',
  '/backend/v1/fiscal/sincronizar',
  (e) => {
    // ---------- utilitários inline (JSVM: callback tem escopo isolado) ----------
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

    function soDigitos(v) {
      return String(v == null ? '' : v).replace(/[^0-9]/g, '')
    }

    function num(v) {
      if (typeof v === 'number') return isNaN(v) ? 0 : v
      const s = String(v == null ? '' : v)
        .replace(/[^0-9,.-]/g, '')
        .trim()
      if (!s) return 0
      const temVirgula = s.indexOf(',') >= 0
      const temPonto = s.indexOf('.') >= 0
      let norm = s
      if (temVirgula && temPonto) norm = s.replace(/\./g, '').replace(',', '.')
      else if (temVirgula) norm = s.replace(',', '.')
      const n = Number(norm)
      return isNaN(n) ? 0 : n
    }

    function dataIso(v) {
      const s = String(v || '').trim()
      if (!s) return ''
      if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10) + ' 12:00:00.000Z'
      return ''
    }

    function headerDe(res, nome) {
      try {
        if (!res || !res.headers) return ''
        const chave = nome.toLowerCase()
        for (const k in res.headers) {
          if (String(k).toLowerCase() === chave) {
            const v = res.headers[k]
            return Array.isArray(v) ? String(v[0]) : String(v)
          }
        }
      } catch (_) {}
      return ''
    }

    // ---------- autorização ----------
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
      } catch (_) {}
      if (!adminGeral) return e.json(403, { error: 'Sem permissão para sincronizar notas' })
    }

    // ---------- configuração ----------
    let configRec = null
    try {
      const lista = $app.findRecordsByFilter(
        'config_api_fiscal',
        `empresa_id = '${empresaId}'`,
        '',
        1,
        0,
      )
      if (lista && lista.length > 0) configRec = lista[0]
    } catch (_) {}
    if (!configRec) {
      return e.json(400, {
        error: 'Integração fiscal não configurada para esta empresa.',
        precisa_configurar: true,
      })
    }

    const token = $secrets.get('FISCAL_TOKEN') || ''
    if (!token) {
      return e.json(400, {
        error: 'Token da API fiscal não configurado no servidor (FISCAL_TOKEN).',
        precisa_token: true,
      })
    }

    const cnpjConsulta = soDigitos(configRec.getString('cnpj_consulta'))
    if (cnpjConsulta.length !== 14) {
      return e.json(400, { error: 'CNPJ da consulta inválido na configuração.' })
    }

    const provedor = configRec.getString('provedor') || 'focus_nfe'
    if (provedor !== 'focus_nfe') {
      return e.json(400, {
        error: 'Provedor ainda não implementado: ' + provedor,
        provedores_suportados: ['focus_nfe'],
      })
    }

    const ambiente = configRec.getString('ambiente') || 'producao'
    const baseUrl =
      ambiente === 'homologacao'
        ? 'https://homologacao.focusnfe.com.br/v2'
        : 'https://api.focusnfe.com.br/v2'

    // ---------- busca paginada por versão ----------
    let versaoAtual = configRec.getInt('ultima_versao') || 0
    const inicioVersao = versaoAtual
    let importadas = 0
    let atualizadas = 0
    let ignoradas = 0
    let paginas = 0
    const erros = []

    const authHeader = 'Basic ' + b64(token + ':')

    // Performance: carrega os fornecedores da empresa UMA única vez em um Map
    // chaveado pelo CNPJ/CPF normalizado — nunca uma consulta por nota.
    const fornecedoresPorCnpj = new Map()
    try {
      const TAM_PAGINA_FORN = 200
      let paginaForn = 1
      while (true) {
        const pagina = $app.findRecordsByFilter(
          'fornecedores',
          `empresa_id = '${empresaId}'`,
          '',
          TAM_PAGINA_FORN,
          (paginaForn - 1) * TAM_PAGINA_FORN,
        )
        if (pagina && pagina.length > 0) {
          for (const f of pagina) {
            const doc = soDigitos(f.getString('cnpj_cpf'))
            if (doc) fornecedoresPorCnpj.set(doc, f)
          }
        }
        if (!pagina || pagina.length < TAM_PAGINA_FORN) break
        paginaForn++
        if (paginaForn > 100) break // trava de segurança
      }
    } catch (_) {}

    try {
      for (let rodada = 0; rodada < 20; rodada++) {
        const url =
          baseUrl +
          '/nfes_recebidas?cnpj=' +
          encodeURIComponent(cnpjConsulta) +
          '&versao=' +
          encodeURIComponent(String(versaoAtual))

        const res = $http.send({
          url: url,
          method: 'GET',
          headers: { Authorization: authHeader, Accept: 'application/json' },
          timeout: 30,
        })

        if (res.statusCode === 401) {
          throw new Error('Token da API fiscal recusado (HTTP 401). Confira o FISCAL_TOKEN.')
        }
        if (res.statusCode === 400 || res.statusCode === 403) {
          // Caso clássico: o recurso de NF-e Recebidas (MDe) não está habilitado
          // na conta do provedor para este CNPJ.
          let corpo = ''
          try {
            corpo = new TextDecoder().decode(res.body || new Uint8Array())
          } catch (_) {}
          if (/nao autorizado|não autorizado|permissao_negada|CNPJ do emitente/i.test(corpo)) {
            const errMde = new Error(
              'O recurso de NF-e Recebidas (Manifestação do Destinatário) não está habilitado na conta do provedor para este CNPJ. Ative o recurso no painel do Focus NFe e tente novamente.',
            )
            errMde.codigo = 'MDE_NAO_HABILITADO'
            throw errMde
          }
          throw new Error(
            'API fiscal respondeu HTTP ' + res.statusCode + ': ' + corpo.slice(0, 300),
          )
        }
        if (res.statusCode !== 200) {
          let trecho = ''
          try {
            trecho = new TextDecoder().decode(res.body || new Uint8Array()).slice(0, 300)
          } catch (_) {}
          throw new Error('API fiscal respondeu HTTP ' + res.statusCode + ': ' + trecho)
        }

        let notas = res.json
        if (!notas) {
          try {
            notas = JSON.parse(new TextDecoder().decode(res.body || new Uint8Array()) || '[]')
          } catch (_) {
            notas = []
          }
        }
        if (!Array.isArray(notas) || notas.length === 0) break

        paginas++

        for (const n of notas) {
          const chave = soDigitos(n.chave_nfe || n.chave || '')
          const versaoNota = num(n.versao)

          if (versaoNota > versaoAtual) versaoAtual = versaoNota

          if (chave.length !== 44) {
            ignoradas++
            continue
          }

          const cnpjEmit = soDigitos(n.documento_emitente || '')
          const valor = num(n.valor_total)

          // Fornecedor correspondente (por CNPJ/CPF, ignorando máscara) — via Map carregado 1x
          let fornecedorId = ''
          if (cnpjEmit && fornecedoresPorCnpj.has(cnpjEmit)) {
            fornecedorId = fornecedoresPorCnpj.get(cnpjEmit).id
          }

          // Já existe?
          let existente = null
          try {
            const ja = $app.findRecordsByFilter(
              'notas_fornecedor',
              `empresa_id = '${empresaId}' && chave_acesso = '${chave}'`,
              '',
              1,
              0,
            )
            if (ja && ja.length > 0) existente = ja[0]
          } catch (_) {}

          try {
            if (existente) {
              let mudou = false
              const situacaoAtual = existente.getString('situacao_sefaz')
              const novaSituacao = String(n.situacao || '')
              if (novaSituacao && novaSituacao !== situacaoAtual) {
                existente.set('situacao_sefaz', novaSituacao)
                mudou = true
              }
              const manifAtual = existente.getString('manifestacao')
              const novaManif = String(n.manifestacao_destinatario || '')
              if (novaManif && novaManif !== manifAtual) {
                existente.set('manifestacao', novaManif)
                mudou = true
              }
              if (versaoNota && versaoNota !== (existente.getInt('versao_sefaz') || 0)) {
                existente.set('versao_sefaz', versaoNota)
                mudou = true
              }
              // Nota cancelada pela SEFAZ nunca deve seguir como conferida
              if (novaSituacao === 'cancelada' && existente.getString('status') !== 'devolvida') {
                existente.set('status', 'devolvida')
                mudou = true
              }
              if (mudou) {
                $app.save(existente)
                atualizadas++
              } else {
                ignoradas++
              }
              continue
            }

            const col = $app.findCollectionByNameOrId('notas_fornecedor')
            const rec = new Record(col)
            rec.set('empresa_id', empresaId)
            if (fornecedorId) rec.set('fornecedor_id', fornecedorId)
            rec.set('fornecedor_nome', String(n.nome_emitente || ''))
            if (cnpjEmit) rec.set('fornecedor_cnpj', cnpjEmit)
            rec.set('chave_acesso', chave)
            rec.set('numero', String(n.numero || ''))
            rec.set('serie', String(n.serie || ''))
            rec.set('modelo', 'nfe')
            const dt = dataIso(n.data_emissao)
            if (dt) rec.set('data_emissao', dt)
            rec.set('valor_total', valor)
            rec.set('status', 'pendente')
            rec.set('origem_nota', 'sefaz')
            rec.set('situacao_sefaz', String(n.situacao || ''))
            rec.set('manifestacao', String(n.manifestacao_destinatario || ''))
            if (versaoNota) rec.set('versao_sefaz', versaoNota)
            $app.save(rec)
            importadas++
          } catch (errItem) {
            erros.push('Nota ' + chave + ': ' + (errItem?.message || errItem))
          }
        }

        // Próxima página, se houver
        const total = Number(headerDe(res, 'X-Total-Count') || 0)
        const maxVersao = Number(headerDe(res, 'X-Max-Version') || 0)
        if (notas.length < 100) break
        if (maxVersao && maxVersao > versaoAtual) {
          versaoAtual = maxVersao
          continue
        }
        if (total && importadas + atualizadas + ignoradas >= total) break
        break
      }
    } catch (errSync) {
      const msg = String(errSync?.message || errSync)
      const codigo = errSync && errSync.codigo ? String(errSync.codigo) : ''
      try {
        configRec.set('ultimo_erro', msg)
        configRec.set('ultima_sync', new Date().toISOString())
        $app.save(configRec)
      } catch (_) {}
      return e.json(codigo === 'MDE_NAO_HABILITADO' ? 409 : 502, {
        error: msg,
        codigo: codigo,
        importadas: importadas,
        atualizadas: atualizadas,
      })
    }

    // ---------- persistir estado ----------
    try {
      configRec.set('ultima_versao', versaoAtual)
      configRec.set('ultima_sync', new Date().toISOString())
      configRec.set('ultimo_erro', erros.length ? erros.slice(0, 3).join(' | ') : '')
      configRec.set('total_importadas', (configRec.getInt('total_importadas') || 0) + importadas)
      $app.save(configRec)
    } catch (errSave) {
      console.log('[FISCAL] Falha ao salvar estado da config:', errSave)
    }

    return e.json(200, {
      success: true,
      provedor: provedor,
      ambiente: ambiente,
      paginas: paginas,
      versao_inicial: inicioVersao,
      versao_final: versaoAtual,
      importadas: importadas,
      atualizadas: atualizadas,
      ignoradas: ignoradas,
      erros: erros.slice(0, 10),
    })
  },
  $apis.requireAuth(),
)
