migrate(
  (app) => {
    try {
      app.findCollectionByNameOrId('notas_fornecedor')
      return // Já existe
    } catch (_) {}

    const empresasCol = app.findCollectionByNameOrId('empresas')
    const fornecedoresCol = app.findCollectionByNameOrId('fornecedores')
    const contasPagarCol = app.findCollectionByNameOrId('contas_pagar')

    const notasCol = new Collection({
      name: 'notas_fornecedor',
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
          name: 'fornecedor_id',
          type: 'relation',
          required: false,
          collectionId: fornecedoresCol.id,
          cascadeDelete: false,
          maxSelect: 1,
        },
        { name: 'fornecedor_nome', type: 'text' },
        { name: 'fornecedor_cnpj', type: 'text' },
        { name: 'numero', type: 'text' },
        { name: 'serie', type: 'text' },
        { name: 'chave_acesso', type: 'text' },
        {
          name: 'modelo',
          type: 'select',
          values: ['nfe', 'nfce', 'cte', 'nfse', 'outro'],
          maxSelect: 1,
        },
        { name: 'data_emissao', type: 'date' },
        { name: 'valor_total', type: 'number', required: true },
        { name: 'valor_produtos', type: 'number' },
        { name: 'valor_frete', type: 'number' },
        { name: 'valor_desconto', type: 'number' },
        { name: 'itens', type: 'json' },
        {
          name: 'status',
          type: 'select',
          required: true,
          values: ['pendente', 'conferida', 'divergente', 'devolvida'],
          maxSelect: 1,
        },
        { name: 'data_conferencia', type: 'date' },
        { name: 'conferido_por', type: 'text' },
        {
          name: 'conta_pagar_id',
          type: 'relation',
          required: false,
          collectionId: contasPagarCol.id,
          cascadeDelete: false,
          maxSelect: 1,
        },
        { name: 'observacoes', type: 'text' },
        { name: 'xml_nome', type: 'text' },
        { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
        { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
      ],
      indexes: [
        'CREATE INDEX idx_notas_forn_empresa ON notas_fornecedor (empresa_id)',
        'CREATE INDEX idx_notas_forn_status ON notas_fornecedor (status)',
        'CREATE INDEX idx_notas_forn_emissao ON notas_fornecedor (data_emissao)',
        'CREATE INDEX idx_notas_forn_fornecedor ON notas_fornecedor (fornecedor_id)',
        'CREATE INDEX idx_notas_forn_numero ON notas_fornecedor (numero)',
        'CREATE INDEX idx_notas_forn_chave ON notas_fornecedor (chave_acesso)',
      ],
    })

    app.save(notasCol)
  },
  (app) => {
    try {
      const col = app.findCollectionByNameOrId('notas_fornecedor')
      app.delete(col)
    } catch (_) {}
  },
)
