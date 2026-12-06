// Hook PocketBase para gerenciamento seguro de operadores (usuários do ERP)
// Endpoints autenticados sob /backend/v1/operadores
// NOTA: Todas as funções utilitárias ficam INLINE dentro de cada callback conforme regra de escopo da JSVM do PocketBase.

// 1. Listar operadores (somente para admin)
routerAdd(
  'GET',
  '/backend/v1/operadores',
  (e) => {
    const authRecord = e.auth
    if (!authRecord) {
      return e.json(401, { error: 'Não autorizado' })
    }

    // Verificar se usuário é admin em alguma empresa
    let isAdmin = false
    try {
      const adminMembros = $app.findRecordsByFilter(
        'empresa_membros',
        `usuario_id = '${authRecord.id}' && role = 'admin'`,
        '',
        1,
        0,
      )
      isAdmin = adminMembros && adminMembros.length > 0
    } catch (_) {
      isAdmin = false
    }

    if (!isAdmin) {
      return e.json(403, { error: 'Apenas administradores podem gerenciar operadores' })
    }

    const body = e.requestInfo().body || {}
    const query = e.requestInfo().query || {}
    let page = parseInt(String(query.page || body.page || '1'), 10)
    let perPage = parseInt(String(query.perPage || body.perPage || '100'), 10)
    if (isNaN(page) || page < 1) page = 1
    if (isNaN(perPage) || perPage < 1) perPage = 100
    if (perPage > 200) perPage = 200

    try {
      // Segurança: o admin só enxerga usuários das empresas em que ele mesmo é membro.
      const minhasEmpresasIds = []
      try {
        const minhasEmpresas = $app.findRecordsByFilter(
          'empresa_membros',
          `usuario_id = '${authRecord.id}'`,
          '-created',
          100,
          0,
        )
        for (const em of minhasEmpresas) {
          minhasEmpresasIds.push(em.getString('empresa_id'))
        }
      } catch (_) {}

      if (minhasEmpresasIds.length === 0) {
        return e.json(200, {
          success: true,
          operadores: [],
          page: page,
          perPage: perPage,
          totalItems: 0,
          totalPages: 0,
        })
      }

      // Buscar TODOS os membros das empresas visíveis ao admin (em páginas, sem carregar tudo de uma vez)
      const allMembros = []
      const idMapMembros = new Map()
      let paginaMembros = 1
      const TAM_PAGINA_MEMBROS = 200
      while (true) {
        const filtroMembros =
          minhasEmpresasIds.length === 1
            ? `empresa_id = '${minhasEmpresasIds[0]}'`
            : `(${minhasEmpresasIds.map((id) => `empresa_id = '${id}'`).join(' || ')})`
        const pagina = $app.findRecordsByFilter(
          'empresa_membros',
          filtroMembros,
          '-created',
          TAM_PAGINA_MEMBROS,
          (paginaMembros - 1) * TAM_PAGINA_MEMBROS,
        )
        if (pagina && pagina.length > 0) {
          for (const m of pagina) {
            const uid = m.getString('usuario_id')
            if (!idMapMembros.has(uid)) {
              idMapMembros.set(uid, true)
              allMembros.push(m)
            }
          }
        }
        if (!pagina || pagina.length < TAM_PAGINA_MEMBROS) break
        paginaMembros++
        if (paginaMembros > 100) break // trava de segurança
      }

      // IDs dos usuários da(s) empresa(s) do admin — nenhum usuário de fora pode vazar
      const userIds = new Map()
      for (const m of allMembros) {
        userIds.set(m.getString('usuario_id'), true)
      }

      // Empresa(s) do admin para resolver nomes — Map em vez de objeto indexado por variável
      const empresaMap = new Map()
      try {
        const filtroEmpresas =
          minhasEmpresasIds.length === 1
            ? `id = '${minhasEmpresasIds[0]}'`
            : `(${minhasEmpresasIds.map((id) => `id = '${id}'`).join(' || ')})`
        const allEmpresas = $app.findRecordsByFilter(
          'empresas',
          filtroEmpresas,
          'nome_fantasia',
          100,
          0,
        )
        for (const emp of allEmpresas) {
          empresaMap.set(emp.id, {
            id: emp.id,
            nome_fantasia: emp.getString('nome_fantasia'),
            cnpj: emp.getString('cnpj'),
          })
        }
      } catch (_) {}

      const membrosPorUsuario = new Map()
      for (const m of allMembros) {
        const uid = m.getString('usuario_id')
        if (!membrosPorUsuario.has(uid)) {
          membrosPorUsuario.set(uid, [])
        }
        membrosPorUsuario.get(uid).push({
          id: m.id,
          empresa_id: m.getString('empresa_id'),
          empresa_nome: empresaMap.get(m.getString('empresa_id'))?.nome_fantasia || 'Empresa',
          role: m.getString('role'),
        })
      }

      // Paginação no cliente (server-side): busca por fatias de IDs (a linguagem de
      // filtro do PocketBase não tem operador IN) e pagina em memória.
      const ids = Array.from(userIds.keys())
      const usuariosVisiveis = []
      const limiteTotal = 5000 // trava de segurança
      for (
        let i = 0;
        i < ids.length && usuariosVisiveis.length < limiteTotal;
        i += TAM_PAGINA_MEMBROS
      ) {
        const fatia = ids.slice(i, i + TAM_PAGINA_MEMBROS)
        if (fatia.length === 0) continue
        const filtroIds = fatia.map((id) => `id = '${id}'`).join(' || ')
        const pagina = $app.findRecordsByFilter(
          '_pb_users_auth_',
          `(${filtroIds})`,
          '-created',
          TAM_PAGINA_MEMBROS,
          0,
        )
        for (const u of pagina) {
          usuariosVisiveis.push(u)
        }
      }

      const totalUsuarios = usuariosVisiveis.length
      const totalPages = perPage > 0 ? Math.ceil(totalUsuarios / perPage) : 0
      const ini = (page - 1) * perPage
      const paginaVisivel = usuariosVisiveis.slice(ini, ini + perPage)

      const result = paginaVisivel.map((u) => {
        const userMembros = membrosPorUsuario.get(u.id) || []
        // Preferir o papel admin se tiver, senão o primeiro papel
        const primaryMembro = userMembros.find((m) => m.role === 'admin') || userMembros[0] || null

        const ativoVal = u.get('ativo')
        const isAtivo = ativoVal === undefined || ativoVal === null ? true : Boolean(ativoVal)

        const userEmpresaPadraoId = u.getString('empresa_padrao_id') || ''
        const chosenEmpresaId = userEmpresaPadraoId || primaryMembro?.empresa_id || ''
        const chosenEmpresaNome =
          empresaMap.get(chosenEmpresaId)?.nome_fantasia ||
          primaryMembro?.empresa_nome ||
          'Grupo Pedreira Cordeiro'

        return {
          id: u.id,
          name: u.getString('name') || '',
          email: u.getString('email') || '',
          ativo: isAtivo,
          verified: u.getBool('verified'),
          created: u.getString('created'),
          updated: u.getString('updated'),
          membros: userMembros,
          role: primaryMembro?.role || 'leitura',
          empresa_id: chosenEmpresaId,
          empresa_padrao_id: chosenEmpresaId,
          empresa_nome: chosenEmpresaNome,
        }
      })

      return e.json(200, {
        success: true,
        operadores: result,
        page: page,
        perPage: perPage,
        totalItems: totalUsuarios,
        totalPages: totalPages,
      })
    } catch (err) {
      console.log('Erro ao listar operadores:', err)
      return e.json(500, { error: 'Erro ao consultar operadores' })
    }
  },
  $apis.requireAuth(),
)

// 2. Criar novo operador (com senha inicial, papel e empresa padrão)
routerAdd(
  'POST',
  '/backend/v1/operadores',
  (e) => {
    const authRecord = e.auth
    if (!authRecord) {
      return e.json(401, { error: 'Não autorizado' })
    }

    let isAdmin = false
    try {
      const adminMembros = $app.findRecordsByFilter(
        'empresa_membros',
        `usuario_id = '${authRecord.id}' && role = 'admin'`,
        '',
        1,
        0,
      )
      isAdmin = adminMembros && adminMembros.length > 0
    } catch (_) {
      isAdmin = false
    }

    if (!isAdmin) {
      return e.json(403, { error: 'Apenas administradores podem cadastrar operadores' })
    }

    const body = e.requestInfo().body || {}
    const name = (body.name || '').trim()
    const email = (body.email || '').trim().toLowerCase()
    const password = (body.password || '').trim()
    const role = body.role || 'leitura'
    const empresaId = body.empresa_id || ''

    if (!name || !email || !password) {
      return e.json(400, { error: 'Nome, email e senha inicial são obrigatórios' })
    }

    if (password.length < 8) {
      return e.json(400, { error: 'A senha inicial deve ter no mínimo 8 caracteres' })
    }

    if (!['admin', 'financeiro', 'leitura'].includes(role)) {
      return e.json(400, { error: 'Papel inválido. Escolha admin, financeiro ou leitura' })
    }

    const usersCol = $app.findCollectionByNameOrId('_pb_users_auth_')
    const empresaMembrosCol = $app.findCollectionByNameOrId('empresa_membros')

    // Checar duplicidade de email
    try {
      const existing = $app.findAuthRecordByEmail('_pb_users_auth_', email)
      if (existing) {
        return e.json(400, { error: 'Já existe um operador com este email' })
      }
    } catch (_) {}

    // Validar empresa se informada, ou pegar a primeira
    let targetEmpresaId = empresaId
    if (!targetEmpresaId) {
      try {
        const prime = $app.findRecordsByFilter('empresas', "id != ''", 'created', 1, 0)
        if (prime.length > 0) targetEmpresaId = prime[0].id
      } catch (_) {}
    }

    try {
      const newUser = new Record(usersCol)
      newUser.setEmail(email)
      newUser.setPassword(password)
      newUser.setVerified(true)
      newUser.set('name', name)
      newUser.set('ativo', true)
      if (targetEmpresaId) {
        newUser.set('empresa_padrao_id', targetEmpresaId)
      }
      $app.save(newUser)

      // Criar membro na empresa principal
      if (targetEmpresaId) {
        const membro = new Record(empresaMembrosCol)
        membro.set('empresa_id', targetEmpresaId)
        membro.set('usuario_id', newUser.id)
        membro.set('role', role)
        $app.save(membro)
      }

      // Se existir a empresa Treinamento, vincular o novo operador também lá para poder treinar
      try {
        const treinoEmp = $app.findFirstRecordByData('empresas', 'cnpj', '99.999.999/0001-99')
        if (treinoEmp && treinoEmp.id !== targetEmpresaId) {
          const membroTreino = new Record(empresaMembrosCol)
          membroTreino.set('empresa_id', treinoEmp.id)
          membroTreino.set('usuario_id', newUser.id)
          membroTreino.set('role', role)
          $app.save(membroTreino)
        }
      } catch (_) {}

      // Gravar histórico de alterações (SEM registrar senha!)
      try {
        const histCol = $app.findCollectionByNameOrId('historico_alteracoes')
        const recHist = new Record(histCol)
        recHist.set('empresa_id', targetEmpresaId || '6nt8u83eiyzf6xr')
        recHist.set('colecao_origem', 'outros')
        recHist.set('registro_id', newUser.id)
        recHist.set('acao', 'criar')
        recHist.set('usuario_id', authRecord.id)
        recHist.set('usuario_nome', authRecord.getString('name') || 'Administrador')
        recHist.set('descricao', `Operador "${name}" (${email}) cadastrado com papel ${role}`)
        recHist.set('detalhes', {
          operador_nome: name,
          operador_email: email,
          role: role,
          empresa_id: targetEmpresaId,
        })
        $app.save(recHist)
      } catch (histErr) {
        console.log('Aviso ao registrar historico operador:', histErr)
      }

      return e.json(200, {
        success: true,
        operador: {
          id: newUser.id,
          name: name,
          email: email,
          role: role,
          ativo: true,
        },
      })
    } catch (err) {
      console.log('Erro ao criar operador:', err)
      return e.json(500, { error: 'Erro ao criar operador: ' + (err?.message || err) })
    }
  },
  $apis.requireAuth(),
)

// 3. Atualizar operador (nome, papel, empresa padrão, status ativo/inativo)
routerAdd(
  'PUT',
  '/backend/v1/operadores',
  (e) => {
    const authRecord = e.auth
    if (!authRecord) {
      return e.json(401, { error: 'Não autorizado' })
    }

    let isAdmin = false
    try {
      const adminMembros = $app.findRecordsByFilter(
        'empresa_membros',
        `usuario_id = '${authRecord.id}' && role = 'admin'`,
        '',
        1,
        0,
      )
      isAdmin = adminMembros && adminMembros.length > 0
    } catch (_) {
      isAdmin = false
    }

    if (!isAdmin) {
      return e.json(403, { error: 'Apenas administradores podem editar operadores' })
    }

    const body = e.requestInfo().body || {}
    const id = body.id
    const name = (body.name || '').trim()
    const role = body.role
    const ativo = body.ativo
    const empresaId = body.empresa_id !== undefined ? body.empresa_id : body.empresa_padrao_id

    if (!id) {
      return e.json(400, { error: 'ID do operador não fornecido' })
    }

    // Regra de segurança: usuário não pode desativar a si mesmo nem revogar seu papel admin
    if (id === authRecord.id) {
      if (ativo === false) {
        return e.json(400, { error: 'Você não pode desativar seu próprio usuário' })
      }
      if (role && role !== 'admin') {
        return e.json(400, { error: 'Você não pode revogar seu próprio papel de administrador' })
      }
    }

    try {
      const targetUser = $app.findFirstRecordByData('_pb_users_auth_', 'id', id)
      const oldName = targetUser.getString('name')
      const oldAtivo = targetUser.get('ativo') !== false
      const oldEmpresaPadraoId = targetUser.getString('empresa_padrao_id') || ''
      const mudancas = []
      const detalheCampos = []

      if (name && name !== oldName) {
        mudancas.push(`Nome alterado de "${oldName}" para "${name}"`)
        detalheCampos.push({
          campo: 'name',
          campo_label: 'Nome do Operador',
          valor_anterior: oldName,
          valor_novo: name,
        })
        targetUser.set('name', name)
      }

      if (ativo !== undefined && ativo !== oldAtivo) {
        mudancas.push(ativo ? 'Operador ativado' : 'Operador desativado')
        detalheCampos.push({
          campo: 'ativo',
          campo_label: 'Status do Operador',
          valor_anterior: oldAtivo ? 'Ativo' : 'Inativo',
          valor_novo: ativo ? 'Ativo' : 'Inativo',
        })
        targetUser.set('ativo', Boolean(ativo))
      }

      const targetEmpresaId = empresaId !== undefined ? empresaId || '' : oldEmpresaPadraoId

      // Se foi informada alteração de empresa padrão
      if (empresaId !== undefined && empresaId !== oldEmpresaPadraoId) {
        let oldNomeEmpresa = 'Nenhuma'
        let newNomeEmpresa = 'Nenhuma'
        try {
          if (oldEmpresaPadraoId) {
            const oldEmp = $app.findFirstRecordByData('empresas', 'id', oldEmpresaPadraoId)
            oldNomeEmpresa = oldEmp.getString('nome_fantasia')
          }
        } catch (_) {}
        try {
          if (empresaId) {
            const newEmp = $app.findFirstRecordByData('empresas', 'id', empresaId)
            newNomeEmpresa = newEmp.getString('nome_fantasia')
          }
        } catch (_) {}

        mudancas.push(`Empresa padrão alterada de "${oldNomeEmpresa}" para "${newNomeEmpresa}"`)
        detalheCampos.push({
          campo: 'empresa_padrao_id',
          campo_label: 'Empresa Padrão',
          valor_anterior: oldNomeEmpresa,
          valor_novo: newNomeEmpresa,
          valor_anterior_formatado: oldNomeEmpresa,
          valor_novo_formatado: newNomeEmpresa,
        })

        targetUser.set('empresa_padrao_id', empresaId || null)
      }

      $app.save(targetUser)

      const empresaMembrosCol = $app.findCollectionByNameOrId('empresa_membros')

      if (role) {
        // Atualizar papel em todos os vínculos do usuário
        const membros = $app.findRecordsByFilter(
          'empresa_membros',
          `usuario_id = '${id}'`,
          '',
          50,
          0,
        )

        if (membros.length > 0) {
          for (const m of membros) {
            const oldRole = m.getString('role')
            if (oldRole !== role) {
              m.set('role', role)
              $app.save(m)
              mudancas.push(`Papel atualizado para "${role}"`)
              detalheCampos.push({
                campo: 'role',
                campo_label: 'Papel de Acesso',
                valor_anterior: oldRole,
                valor_novo: role,
              })
            }
          }
        } else if (targetEmpresaId) {
          const novoMembro = new Record(empresaMembrosCol)
          novoMembro.set('empresa_id', targetEmpresaId)
          novoMembro.set('usuario_id', id)
          novoMembro.set('role', role)
          $app.save(novoMembro)
          mudancas.push(`Papel definido como "${role}" na empresa`)
        }
      }

      // Se mudou empresa padrão e ela foi informada, garantir que o usuário é membro dessa empresa
      if (targetEmpresaId) {
        const memEmpresa = $app.findRecordsByFilter(
          'empresa_membros',
          `usuario_id = '${id}' && empresa_id = '${targetEmpresaId}'`,
          '',
          1,
          0,
        )
        if (memEmpresa.length === 0) {
          const novoMembro = new Record(empresaMembrosCol)
          novoMembro.set('empresa_id', targetEmpresaId)
          novoMembro.set('usuario_id', id)
          novoMembro.set('role', role || 'leitura')
          $app.save(novoMembro)
        }
      }

      // Gravar histórico de alterações
      try {
        const histCol = $app.findCollectionByNameOrId('historico_alteracoes')
        const recHist = new Record(histCol)
        recHist.set('empresa_id', targetEmpresaId || oldEmpresaPadraoId || '6nt8u83eiyzf6xr')
        recHist.set('colecao_origem', 'operadores')
        recHist.set('registro_id', id)
        recHist.set('acao', 'editar')
        recHist.set('usuario_id', authRecord.id)
        recHist.set('usuario_nome', authRecord.getString('name') || 'Administrador')
        recHist.set(
          'descricao',
          `Operador "${targetUser.getString('name')}": ${mudancas.join('; ') || 'Dados atualizados'}`,
        )
        recHist.set('detalhes', {
          operador_id: id,
          operador_nome: targetUser.getString('name'),
          alteracoes: detalheCampos,
          mudancas_texto: mudancas,
        })
        $app.save(recHist)
      } catch (histErr) {
        console.log('Aviso ao registrar historico operador:', histErr)
      }

      let resEmpresaNome = ''
      try {
        if (targetUser.getString('empresa_padrao_id')) {
          const emp = $app.findFirstRecordByData(
            'empresas',
            'id',
            targetUser.getString('empresa_padrao_id'),
          )
          resEmpresaNome = emp.getString('nome_fantasia')
        }
      } catch (_) {}

      return e.json(200, {
        success: true,
        operador: {
          id: targetUser.id,
          name: targetUser.getString('name'),
          email: targetUser.getString('email'),
          ativo: targetUser.get('ativo') !== false,
          role: role,
          empresa_id: targetUser.getString('empresa_padrao_id') || '',
          empresa_padrao_id: targetUser.getString('empresa_padrao_id') || '',
          empresa_nome: resEmpresaNome,
        },
      })
    } catch (err) {
      console.log('Erro ao atualizar operador:', err)
      return e.json(500, { error: 'Erro ao atualizar operador: ' + (err?.message || err) })
    }
  },
  $apis.requireAuth(),
)

// 4. Redefinir senha do operador e retornar senha temporária (exibida uma única vez ao admin)
routerAdd(
  'POST',
  '/backend/v1/operadores/redefinir-senha',
  (e) => {
    const authRecord = e.auth
    if (!authRecord) {
      return e.json(401, { error: 'Não autorizado' })
    }

    let isAdmin = false
    try {
      const adminMembros = $app.findRecordsByFilter(
        'empresa_membros',
        `usuario_id = '${authRecord.id}' && role = 'admin'`,
        '',
        1,
        0,
      )
      isAdmin = adminMembros && adminMembros.length > 0
    } catch (_) {
      isAdmin = false
    }

    if (!isAdmin) {
      return e.json(403, { error: 'Apenas administradores podem redefinir senhas' })
    }

    const body = e.requestInfo().body || {}
    const id = body.id
    if (!id) {
      return e.json(400, { error: 'ID do operador não fornecido' })
    }

    try {
      const targetUser = $app.findFirstRecordByData('_pb_users_auth_', 'id', id)
      // Gerar senha aleatória amigável e segura: e.g. "Pedreira#8392"
      const sufixoAleatorio = Math.floor(1000 + Math.random() * 9000)
      const novaSenhaTemporaria = `Pedreira@${sufixoAleatorio}`

      targetUser.setPassword(novaSenhaTemporaria)
      $app.save(targetUser)

      // Registrar histórico SEM a senha
      try {
        const histCol = $app.findCollectionByNameOrId('historico_alteracoes')
        const recHist = new Record(histCol)
        recHist.set('empresa_id', '6nt8u83eiyzf6xr')
        recHist.set('colecao_origem', 'outros')
        recHist.set('registro_id', id)
        recHist.set('acao', 'editar')
        recHist.set('usuario_id', authRecord.id)
        recHist.set('usuario_nome', authRecord.getString('name') || 'Administrador')
        recHist.set(
          'descricao',
          `Senha temporária gerada pelo administrador para o operador "${targetUser.getString('name')}" (${targetUser.getString('email')})`,
        )
        recHist.set('detalhes', {
          operador_id: id,
          operador_nome: targetUser.getString('name'),
          operador_email: targetUser.getString('email'),
          acao_realizada: 'redefinir_senha_temporaria',
        })
        $app.save(recHist)
      } catch (histErr) {
        console.log('Aviso ao registrar historico operador:', histErr)
      }

      return e.json(200, {
        success: true,
        tempPassword: novaSenhaTemporaria,
        email: targetUser.getString('email'),
        name: targetUser.getString('name'),
      })
    } catch (err) {
      console.log('Erro ao redefinir senha:', err)
      return e.json(500, { error: 'Erro ao redefinir senha: ' + (err?.message || err) })
    }
  },
  $apis.requireAuth(),
)
