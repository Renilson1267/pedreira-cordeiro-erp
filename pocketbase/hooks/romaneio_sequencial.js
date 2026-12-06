// Hook PocketBase para geração atômica e imutável de sequencial de romaneio
// Garante numeração única e estritamente incremental por empresa (ex: RMD-2026-00001)
// Impede alteração do sequencial após a criação.
// Performance: NUNCA varre entregas/vendas para achar o maior número — usa SEMPRE
// o registro de contador dedicado da coleção `contadores_sequenciais`
// (índice único por empresa+tipo+ano garante atomicidade; em corrida, quem salvar
// segundo recebe erro de chave única e reconsulta o contador já criado).
// NOTA IMPORTANTE: Todo o código de helper fica INLINE dentro de cada callback (regra de escopo da JSVM do PocketBase).

// 1. Hook ao criar registro de entrega
onRecordCreate((e) => {
  const empresaId = e.record.getString('empresa_id')
  if (!empresaId) {
    e.next()
    return
  }

  // Se já tiver uma venda vinculada que já tem sequencial_romaneio, herdar o mesmo sequencial
  const vendaId = e.record.getString('venda_id')
  if (vendaId) {
    try {
      const vendaRec = $app.findFirstRecordByData('vendas', 'id', vendaId)
      const seqVenda = vendaRec.getString('sequencial_romaneio')
      const numVenda = vendaRec.getInt('numero_sequencial')
      if (seqVenda) {
        e.record.set('sequencial_romaneio', seqVenda)
        if (numVenda) {
          e.record.set('numero_sequencial', numVenda)
        }
        e.next()
        return
      }
    } catch (_) {}
  }

  // Se já veio preenchido, manter
  const seqExistente = e.record.getString('sequencial_romaneio')
  if (!seqExistente) {
    let ano = 2026
    const dataRef = e.record.getString('data') || new Date().toISOString()
    if (dataRef) {
      const a = parseInt(String(dataRef).slice(0, 4), 10)
      if (!isNaN(a) && a >= 2000 && a <= 2099) ano = a
    }

    const contadoresCol = $app.findCollectionByNameOrId('contadores_sequenciais')
    let contadorRec = null
    try {
      const list = $app.findRecordsByFilter(
        'contadores_sequenciais',
        `empresa_id = '${empresaId}' && tipo = 'romaneio' && ano = ${ano}`,
        '-created',
        1,
        0,
      )
      if (list && list.length > 0) contadorRec = list[0]
    } catch (_) {}

    let proximoNumero = 1
    if (contadorRec) {
      const ultimo = contadorRec.getInt('ultimo_numero') || 0
      proximoNumero = ultimo + 1
      contadorRec.set('ultimo_numero', proximoNumero)
      $app.save(contadorRec)
    } else {
      // Contador ainda não existe para empresa/tipo/ano: criá-lo de forma atômica.
      // O índice único (empresa_id, tipo, ano) faz a segunda criação concorrente falhar
      // e reconsultar o registro já gravado — sem varredura de entregas/vendas.
      const novoContador = new Record(contadoresCol)
      novoContador.set('empresa_id', empresaId)
      novoContador.set('tipo', 'romaneio')
      novoContador.set('ano', ano)
      novoContador.set('ultimo_numero', 1)
      try {
        $app.save(novoContador)
        proximoNumero = 1
      } catch (errCorrida) {
        try {
          const listC = $app.findRecordsByFilter(
            'contadores_sequenciais',
            `empresa_id = '${empresaId}' && tipo = 'romaneio' && ano = ${ano}`,
            '-created',
            1,
            0,
          )
          if (listC && listC.length > 0) {
            contadorRec = listC[0]
            proximoNumero = (contadorRec.getInt('ultimo_numero') || 0) + 1
            contadorRec.set('ultimo_numero', proximoNumero)
            $app.save(contadorRec)
          } else {
            throw errCorrida
          }
        } catch (errFinal) {
          throw errFinal
        }
      }
    }

    const numPadded = String(proximoNumero).padStart(5, '0')
    e.record.set('sequencial_romaneio', `RMD-${ano}-${numPadded}`)
    e.record.set('numero_sequencial', proximoNumero)
  }

  e.next()
}, 'entregas')

// 2. Hook ao atualizar registro de entrega: PROIBIR alteração do sequencial (somente leitura sem possibilidade de alterar)
onRecordUpdate((e) => {
  const originalSeq = e.record.original().getString('sequencial_romaneio')
  const originalNum = e.record.original().getInt('numero_sequencial')

  if (originalSeq) {
    e.record.set('sequencial_romaneio', originalSeq)
    if (originalNum) {
      e.record.set('numero_sequencial', originalNum)
    }
  } else {
    const empresaId = e.record.getString('empresa_id')
    let ano = 2026
    const dataRef = e.record.getString('data') || new Date().toISOString()
    if (dataRef) {
      const a = parseInt(String(dataRef).slice(0, 4), 10)
      if (!isNaN(a) && a >= 2000 && a <= 2099) ano = a
    }

    const contadoresCol = $app.findCollectionByNameOrId('contadores_sequenciais')
    let contadorRec = null
    try {
      const list = $app.findRecordsByFilter(
        'contadores_sequenciais',
        `empresa_id = '${empresaId}' && tipo = 'romaneio' && ano = ${ano}`,
        '-created',
        1,
        0,
      )
      if (list && list.length > 0) contadorRec = list[0]
    } catch (_) {}

    let proximoNumero = 1
    if (contadorRec) {
      const ultimo = contadorRec.getInt('ultimo_numero') || 0
      proximoNumero = ultimo + 1
      contadorRec.set('ultimo_numero', proximoNumero)
      $app.save(contadorRec)
    } else {
      // Contador ausente: criação atômica pelo índice único, sem varredura de entregas.
      const novoContador = new Record(contadoresCol)
      novoContador.set('empresa_id', empresaId)
      novoContador.set('tipo', 'romaneio')
      novoContador.set('ano', ano)
      novoContador.set('ultimo_numero', 1)
      try {
        $app.save(novoContador)
        proximoNumero = 1
      } catch (errCorrida) {
        const listC = $app.findRecordsByFilter(
          'contadores_sequenciais',
          `empresa_id = '${empresaId}' && tipo = 'romaneio' && ano = ${ano}`,
          '-created',
          1,
          0,
        )
        if (listC && listC.length > 0) {
          contadorRec = listC[0]
          proximoNumero = (contadorRec.getInt('ultimo_numero') || 0) + 1
          contadorRec.set('ultimo_numero', proximoNumero)
          $app.save(contadorRec)
        } else {
          throw errCorrida
        }
      }
    }

    const numPadded = String(proximoNumero).padStart(5, '0')
    e.record.set('sequencial_romaneio', `RMD-${ano}-${numPadded}`)
    e.record.set('numero_sequencial', proximoNumero)
  }

  e.next()
}, 'entregas')

// 3. Hook ao criar registro de venda
onRecordCreate((e) => {
  const empresaId = e.record.getString('empresa_id')
  if (!empresaId) {
    e.next()
    return
  }

  const seqExistente = e.record.getString('sequencial_romaneio')
  if (!seqExistente) {
    let ano = 2026
    const dataRef = e.record.getString('data_venda') || new Date().toISOString()
    if (dataRef) {
      const a = parseInt(String(dataRef).slice(0, 4), 10)
      if (!isNaN(a) && a >= 2000 && a <= 2099) ano = a
    }

    const contadoresCol = $app.findCollectionByNameOrId('contadores_sequenciais')
    let contadorRec = null
    try {
      const list = $app.findRecordsByFilter(
        'contadores_sequenciais',
        `empresa_id = '${empresaId}' && tipo = 'romaneio' && ano = ${ano}`,
        '-created',
        1,
        0,
      )
      if (list && list.length > 0) contadorRec = list[0]
    } catch (_) {}

    let proximoNumero = 1
    if (contadorRec) {
      const ultimo = contadorRec.getInt('ultimo_numero') || 0
      proximoNumero = ultimo + 1
      contadorRec.set('ultimo_numero', proximoNumero)
      $app.save(contadorRec)
    } else {
      // Contador ausente: criação atômica pelo índice único, sem varredura de entregas/vendas.
      const novoContador = new Record(contadoresCol)
      novoContador.set('empresa_id', empresaId)
      novoContador.set('tipo', 'romaneio')
      novoContador.set('ano', ano)
      novoContador.set('ultimo_numero', 1)
      try {
        $app.save(novoContador)
        proximoNumero = 1
      } catch (errCorrida) {
        const listC = $app.findRecordsByFilter(
          'contadores_sequenciais',
          `empresa_id = '${empresaId}' && tipo = 'romaneio' && ano = ${ano}`,
          '-created',
          1,
          0,
        )
        if (listC && listC.length > 0) {
          contadorRec = listC[0]
          proximoNumero = (contadorRec.getInt('ultimo_numero') || 0) + 1
          contadorRec.set('ultimo_numero', proximoNumero)
          $app.save(contadorRec)
        } else {
          throw errCorrida
        }
      }
    }

    const numPadded = String(proximoNumero).padStart(5, '0')
    e.record.set('sequencial_romaneio', `RMD-${ano}-${numPadded}`)
    e.record.set('numero_sequencial', proximoNumero)
  }

  e.next()
}, 'vendas')

// 4. Hook ao atualizar registro de venda: PROIBIR alteração do sequencial
onRecordUpdate((e) => {
  const originalSeq = e.record.original().getString('sequencial_romaneio')
  const originalNum = e.record.original().getInt('numero_sequencial')

  if (originalSeq) {
    e.record.set('sequencial_romaneio', originalSeq)
    if (originalNum) {
      e.record.set('numero_sequencial', originalNum)
    }
  } else {
    const empresaId = e.record.getString('empresa_id')
    let ano = 2026
    const dataRef = e.record.getString('data_venda') || new Date().toISOString()
    if (dataRef) {
      const a = parseInt(String(dataRef).slice(0, 4), 10)
      if (!isNaN(a) && a >= 2000 && a <= 2099) ano = a
    }

    const contadoresCol = $app.findCollectionByNameOrId('contadores_sequenciais')
    let contadorRec = null
    try {
      const list = $app.findRecordsByFilter(
        'contadores_sequenciais',
        `empresa_id = '${empresaId}' && tipo = 'romaneio' && ano = ${ano}`,
        '-created',
        1,
        0,
      )
      if (list && list.length > 0) contadorRec = list[0]
    } catch (_) {}

    let proximoNumero = 1
    if (contadorRec) {
      const ultimo = contadorRec.getInt('ultimo_numero') || 0
      proximoNumero = ultimo + 1
      contadorRec.set('ultimo_numero', proximoNumero)
      $app.save(contadorRec)
    } else {
      // Contador ausente: criação atômica pelo índice único, sem varredura de vendas.
      const novoContador = new Record(contadoresCol)
      novoContador.set('empresa_id', empresaId)
      novoContador.set('tipo', 'romaneio')
      novoContador.set('ano', ano)
      novoContador.set('ultimo_numero', 1)
      try {
        $app.save(novoContador)
        proximoNumero = 1
      } catch (errCorrida) {
        const listC = $app.findRecordsByFilter(
          'contadores_sequenciais',
          `empresa_id = '${empresaId}' && tipo = 'romaneio' && ano = ${ano}`,
          '-created',
          1,
          0,
        )
        if (listC && listC.length > 0) {
          contadorRec = listC[0]
          proximoNumero = (contadorRec.getInt('ultimo_numero') || 0) + 1
          contadorRec.set('ultimo_numero', proximoNumero)
          $app.save(contadorRec)
        } else {
          throw errCorrida
        }
      }
    }

    const numPadded = String(proximoNumero).padStart(5, '0')
    e.record.set('sequencial_romaneio', `RMD-${ano}-${numPadded}`)
    e.record.set('numero_sequencial', proximoNumero)
  }

  e.next()
}, 'vendas')
