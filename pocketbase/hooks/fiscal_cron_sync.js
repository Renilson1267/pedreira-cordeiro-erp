// Sincronização automática diária das NF-e recebidas (todas as empresas com a
// integração ativa e o campo "sincronizar_diario" marcado).
// Roda às 05:40 (horário do servidor), fora da janela dos backups.
cronAdd('fiscal_sync_diario', '40 5 * * *', () => {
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

  const token = $secrets.get('FISCAL_TOKEN') || ''
  if (!token) {
    console.log('[FISCAL_CRON] FISCAL_TOKEN não configurado — nada a fazer.')
    return
  }

  let configs = []
  try {
    configs = $app.findRecordsByFilter('config_api_fiscal', 'ativo = true', 'created', 50, 0)
  } catch (err) {
    console.log('[FISCAL_CRON] Sem coleção config_api_fiscal:', err)
    return
  }

  const authHeader = 'Basic ' + b64(token + ':')

  for (const cfg of configs) {
    if (!cfg.getBool('sincronizar_diario')) continue

    const empresaId = cfg.getString('empresa_id')
    const cnpj = soDigitos(cfg.getString('cnpj_consulta'))
    if (cnpj.length !== 14) continue
    if ((cfg.getString('provedor') || 'focus_nfe') !== 'focus_nfe') continue

    const ambiente = cfg.getString('ambiente') || 'producao'
    const baseUrl =
      ambiente === 'homologacao'
        ? 'https://homologacao.focusnfe.com.br/v2'
        : 'https://api.focusnfe.com.br/v2'

    let versaoAtual = cfg.getInt('ultima_versao') || 0
    let importadas = 0
    let atualizadas = 0
    let falha = ''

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
      for (let rodada = 0; rodada < 10; rodada++) {
        const res = $http.send({
          url:
            baseUrl +
            '/nfes_recebidas?cnpj=' +
            encodeURIComponent(cnpj) +
            '&versao=' +
            encodeURIComponent(String(versaoAtual)),
          method: 'GET',
          headers: { Authorization: authHeader, Accept: 'application/json' },
          timeout: 30,
        })

        if (res.statusCode !== 200) {
          let t = ''
          try {
            t = new TextDecoder().decode(res.body || new Uint8Array()).slice(0, 200)
          } catch (_) {}
          falha = 'HTTP ' + res.statusCode + ' ' + t
          break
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

        for (const n of notas) {
          const chave = soDigitos(n.chave_nfe || '')
          const versaoNota = num(n.versao)
          if (versaoNota > versaoAtual) versaoAtual = versaoNota
          if (chave.length !== 44) continue

          const cnpjEmit = soDigitos(n.documento_emitente || '')

          // Fornecedor correspondente (por CNPJ/CPF, ignorando máscara) — via Map carregado 1x
          let fornecedorId = ''
          if (cnpjEmit && fornecedoresPorCnpj.has(cnpjEmit)) {
            fornecedorId = fornecedoresPorCnpj.get(cnpjEmit).id
          }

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
              const novaSit = String(n.situacao || '')
              if (novaSit && novaSit !== existente.getString('situacao_sefaz')) {
                existente.set('situacao_sefaz', novaSit)
                mudou = true
              }
              const novaManif = String(n.manifestacao_destinatario || '')
              if (novaManif && novaManif !== existente.getString('manifestacao')) {
                existente.set('manifestacao', novaManif)
                mudou = true
              }
              if (versaoNota && versaoNota !== (existente.getInt('versao_sefaz') || 0)) {
                existente.set('versao_sefaz', versaoNota)
                mudou = true
              }
              if (novaSit === 'cancelada' && existente.getString('status') !== 'devolvida') {
                existente.set('status', 'devolvida')
                mudou = true
              }
              if (mudou) {
                $app.save(existente)
                atualizadas++
              }
            } else {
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
              rec.set('valor_total', num(n.valor_total))
              rec.set('status', 'pendente')
              rec.set('origem_nota', 'sefaz')
              rec.set('situacao_sefaz', String(n.situacao || ''))
              rec.set('manifestacao', String(n.manifestacao_destinatario || ''))
              if (versaoNota) rec.set('versao_sefaz', versaoNota)
              $app.save(rec)
              importadas++
            }
          } catch (errItem) {
            console.log('[FISCAL_CRON] Erro na nota ' + chave + ': ' + errItem)
          }
        }

        const maxVersao = Number(headerDe(res, 'X-Max-Version') || 0)
        if (notas.length < 100) break
        if (maxVersao && maxVersao > versaoAtual) {
          versaoAtual = maxVersao
          continue
        }
        break
      }
    } catch (errSync) {
      falha = String(errSync?.message || errSync)
    }

    try {
      cfg.set('ultima_versao', versaoAtual)
      cfg.set('ultima_sync', new Date().toISOString())
      cfg.set('ultimo_erro', falha)
      cfg.set('total_importadas', (cfg.getInt('total_importadas') || 0) + importadas)
      $app.save(cfg)
    } catch (_) {}

    console.log(
      '[FISCAL_CRON] Empresa ' +
        empresaId +
        ': ' +
        importadas +
        ' nova(s), ' +
        atualizadas +
        ' atualizada(s)' +
        (falha ? ' — falha: ' + falha : ''),
    )
  }
})
