migrate(
  (app) => {
    // 1. Campos de tipo de colaborador e unidade no cadastro de funcionários
    const col = app.findCollectionByNameOrId('funcionarios')
    if (!col.fields.getByName('tipo_colaborador')) {
      col.fields.add(
        new SelectField({
          name: 'tipo_colaborador',
          values: ['CLT', 'Terceiro'],
          maxSelect: 1,
        }),
      )
    }
    if (!col.fields.getByName('unidade')) {
      col.fields.add(new TextField({ name: 'unidade', max: 100 }))
    }
    app.save(col)

    // 2. Seed idempotente: Raimundo Mariano da Silva Junior (Terceiro da SJE)
    const empresas = app.findRecordsByFilter('empresas', '', '+created', 1, 0)
    if (empresas.length === 0) return
    const empresaId = empresas[0].id

    const existentes = app.findRecordsByFilter(
      'funcionarios',
      "nome ~ 'Raimundo Mariano'",
      '',
      1,
      0,
    )

    if (existentes.length > 0) {
      const rec = existentes[0]
      rec.set('tipo_colaborador', 'Terceiro')
      rec.set('cargo', 'TERCEIRO — FOLHA À PARTE, SEM DESCONTO')
      rec.set('salario', 4270)
      rec.set('unidade', 'São José do Egito')
      rec.set('chave_pix', 'raimundojunior100@gmail.com')
      rec.set('cpf', '')
      rec.set('status', 'ativo')
      app.save(rec)
      return
    }

    const rec = new Record(col)
    rec.set('empresa_id', empresaId)
    rec.set('nome', 'Raimundo Mariano da Silva Junior')
    rec.set('cpf', '')
    rec.set('cargo', 'TERCEIRO — FOLHA À PARTE, SEM DESCONTO')
    rec.set('setor', 'Outro')
    rec.set('salario', 4270)
    rec.set('unidade', 'São José do Egito')
    rec.set('tipo_colaborador', 'Terceiro')
    rec.set('chave_pix', 'raimundojunior100@gmail.com')
    rec.set('status', 'ativo')
    rec.set(
      'observacoes',
      'Terceirizado (prestador). Folha à parte, sem desconto. Sem CPF no cadastro (decisão do usuário). 13º pelo valor cheio do contrato, sem encargos CLT.',
    )
    app.save(rec)
  },
  (app) => {
    const col = app.findCollectionByNameOrId('funcionarios')
    if (col.fields.getByName('tipo_colaborador')) {
      col.fields.removeByName('tipo_colaborador')
    }
    if (col.fields.getByName('unidade')) {
      col.fields.removeByName('unidade')
    }
    app.save(col)
  },
)
