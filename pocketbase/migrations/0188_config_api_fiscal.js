migrate(
  (app) => {
    const empresasCol = app.findCollectionByNameOrId('empresas')

    // 1. Campos novos em notas_fornecedor (origem + situação na SEFAZ)
    try {
      const notasCol = app.findCollectionByNameOrId('notas_fornecedor')
      if (!notasCol.fields.getByName('origem_nota')) {
        notasCol.fields.add(
          new SelectField({
            name: 'origem_nota',
            required: false,
            values: ['manual', 'xml', 'sefaz'],
            maxSelect: 1,
          }),
        )
      }
      if (!notasCol.fields.getByName('situacao_sefaz')) {
        notasCol.fields.add(new TextField({ name: 'situacao_sefaz', required: false }))
      }
      if (!notasCol.fields.getByName('manifestacao')) {
        notasCol.fields.add(new TextField({ name: 'manifestacao', required: false }))
      }
      if (!notasCol.fields.getByName('versao_sefaz')) {
        notasCol.fields.add(new NumberField({ name: 'versao_sefaz', required: false }))
      }
      app.save(notasCol)
    } catch (err) {
      console.log('Aviso ao evoluir notas_fornecedor:', err)
    }

    // 2. Coleção de configuração da integração fiscal
    try {
      app.findCollectionByNameOrId('config_api_fiscal')
      return // Já existe
    } catch (_) {}

    const configCol = new Collection({
      name: 'config_api_fiscal',
      type: 'base',
      listRule: "@request.auth.id != ''",
      viewRule: "@request.auth.id != ''",
      createRule: "@request.auth.id != ''",
      updateRule: "@request.auth.id != ''",
      deleteRule: "@request.auth.id != ''",
      fields: [
        {
          name: 'empresa_id',
          type: 'relation',
          required: true,
          collectionId: empresasCol.id,
          cascadeDelete: true,
          maxSelect: 1,
        },
        {
          name: 'provedor',
          type: 'select',
          required: true,
          values: ['focus_nfe', 'nuvem_fiscal', 'outro'],
          maxSelect: 1,
        },
        {
          name: 'ambiente',
          type: 'select',
          required: true,
          values: ['producao', 'homologacao'],
          maxSelect: 1,
        },
        { name: 'cnpj_consulta', type: 'text', required: true },
        { name: 'ativo', type: 'bool' },
        { name: 'sincronizar_diario', type: 'bool' },
        { name: 'ultima_versao', type: 'number' },
        { name: 'ultima_sync', type: 'date' },
        { name: 'ultimo_erro', type: 'text' },
        { name: 'total_importadas', type: 'number' },
        { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
        { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
      ],
      indexes: [
        'CREATE UNIQUE INDEX idx_config_fiscal_empresa ON config_api_fiscal (empresa_id)',
        'CREATE INDEX idx_config_fiscal_cnpj ON config_api_fiscal (cnpj_consulta)',
      ],
    })

    app.save(configCol)
  },
  (app) => {
    try {
      app.delete(app.findCollectionByNameOrId('config_api_fiscal'))
    } catch (_) {}
  },
)
