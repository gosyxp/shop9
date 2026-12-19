import assert from 'node:assert/strict';
import {readWorkbook} from '../src/lib/workbook.ts';
import {parseEntries} from '../src/lib/finance-sheet.ts';

// Encode the standard test number 4006381333931 without depending on the
// application's decoder. A synthetic video allows this to run in headless CI.
async function cameraTest(page,button){
  const png=await page.evaluate(()=>{
    const left=['0001101','0011001','0010011','0111101','0100011','0110001','0101111','0111011','0110111','0001011'];
    const invert=s=>Array.from(s,c=>c==='1'?'0':'1').join('');
    let bars='101';
    for(const [i,d] of Array.from('006381').entries()){
      bars+='LGLLGG'[i]==='L'?left[d]:Array.from(invert(left[d])).reverse().join('');
    }
    bars+='01010';
    for(const d of '333931')bars+=invert(left[d]);
    bars+='101';
    const canvas=document.createElement('canvas');canvas.width=(bars.length+24)*5;canvas.height=260;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,260);ctx.fillStyle='black';
    for(let x=0;x<bars.length;x++)if(bars[x]==='1')ctx.fillRect((x+12)*5,20,5,220);
    navigator.mediaDevices.getUserMedia=async constraints=>{
      if(constraints.audio!==false)throw Error('Leitor não deve solicitar áudio');
      const stream=canvas.captureStream(10);
      window.testCamera=stream;
      const interval=setInterval(()=>{
        if(!stream.active)return clearInterval(interval);
        ctx.fillRect(0,0,1,1);
      },100);
      return stream;
    };
    return canvas.toDataURL().split(',')[1];
  });
  await button('Ler pela câmera').click();
  await button('Cadastrar durante a entrada').waitFor();
  await page.waitForFunction(()=>window.testCamera?.getTracks().every(t=>t.readyState==='ended'));
  await button('Cadastrar durante a entrada').click();
  assert.equal(await page.getByLabel('Barras',{exact:true}).inputValue(),'4006381333931');
  return {name:'barras.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')};
}

export async function checkOperations({page,open,button,wait,fits,download,origin,links,base}){
  page.on('dialog',dialog=>dialog.accept());
  const text=name=>page.getByText(name,{exact:typeof name==='string'}).first();
  const field=name=>page.getByLabel(name,{exact:typeof name==='string'});
  const status=phrase=>page.locator('.ops-status').filter({hasText:phrase}).waitFor();
  const link=name=>page.getByRole('link',{name,exact:typeof name==='string'});
  const proof=async()=>{
    const data=await page.evaluate(()=>{
      const input=document.querySelector('.tr-v3-dialog input');
      const color=getComputedStyle(input);
      return [color.color,color.backgroundColor].map(c=>c.match(/\d+/g).slice(0,3).map(Number));
    });
    const lum=c=>c.map(x=>x/255).map(x=>x<=0.04045?x/12.92:((x+0.055)/1.055)**2.4)
      .reduce((n,v,i)=>n+v*[.2126,.7152,.0722][i],0);
    const values=data.map(lum);
    assert.ok((Math.max(...values)+.05)/(Math.min(...values)+.05)>4.5,'Contraste insuficiente no cadastro rápido');
  };

  await open('/overview');
  await button('Criar exemplos da V3').click();
  await wait('Treino V3 · exercícios');
  await fits();
  await page.locator('main').getByRole('link',{name:/Notificações/}).click();
  await wait('Custo maior no fornecedor');await wait('aumentou 10%');await wait('Risco de falta');
  await link(/Preço abaixo do custo/).click();
  await wait('Chá gelado · treino V3');
  await field('Selecionar Chá gelado · treino V3').check();
  await field('Margem (%)').fill('30');
  await button('Calcular prévia').click();
  assert.equal(await field('Novo preço de Chá gelado · treino V3').inputValue(),'7,15');
  await button(/Aplicar preços/).click();await status('Preços atualizados');
  await open('/overview?tab=history&group=stock');
  await button('Desfazer lote').first().click();await status('Preços restaurados');
  await open('/stock/desk?tab=buy');
  await field(/Mix de frutas · treino V3/).first().check();
  await wait(/1 item selecionado · R\$\s*106,20/);
  await button('Gerar pedidos de compra').click();
  await status(/pedido/i);
  await open('/stock/desk?tab=scan');
  const code=await cameraTest(page,button);
  await field('Nome').fill('Código de ensaio');
  await field('Custo unitário (R$)').fill('6,00');
  await field('Margem desejada (%)').fill('40');
  await button(/Usar R\$\s*10,00/).click();
  assert.equal(await field('Preço de venda (R$)').inputValue(),'10,00');
  await field('Quantidade (UN)').fill('2');await field('Lote').fill('LAB-02');await field('Validade').fill('2099-10-12');
  await field(/Fornecedor da compra/).selectOption({index:1});
  await button('Receber e gerar contas').click();await status('Compra recebida');
  await fits();
  await link('Conferir contas desta compra').click();
  await wait(/Compra [\dA-F]{12} · Código de ensaio/);
  await open('/stock/desk?tab=scan');
  await button('Contar inventário').click();
  if(await button('Abrir contagem cega').count()){
    await button('Abrir contagem cega').click();await status('Inventário aberto');
  }
  const image=page.locator('input[accept*="image/png"]').first();
  await image.setInputFiles(code);await wait('Código de ensaio · 1 UN');
  await image.setInputFiles(code);await wait('Código de ensaio · 2 UN');
  assert.equal(await field('Quantidade (UN)').inputValue(),'2');
  await button('Registrar contagem').click();await status('Contagem registrada');
  await open('/stock/desk?q=LAB-02');
  await link('Código de ensaio').click();await wait('Ficha de estoque');
  await text(/Registrar perda, avaria/).click();
  await page.locator('input[name=reason]').first().fill('Avaria simulada');
  await field('Quantidade da baixa').fill('1');await button('Registrar saída').click();await status('Saída registrada');
  await button('Desfazer').first().click();await status('Estorno');
  await open('/stock/desk?tab=pricing');
  assert.ok(readWorkbook(await download(button('Exportar Excel'))).some(r=>r.includes('Código de ensaio')));
  await open('/products/import');
  const catalog=await download(button('Baixar modelo Excel'));
  const contents=readWorkbook(catalog);
  assert.equal(contents[1][2],'0012345678905');assert.equal(contents[1][6],'12');
  await page.locator('input[type=file][accept*="xlsx"]').setInputFiles({name:'estoque.xlsx',
    mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:catalog});
  await wait(/1 produto com saldo inicial/);
  await fits();
  await button('Confirmar importação').click();
  await wait(/1 de 1 produto importado/);
  await open('/stock/desk?q=CAF-025');
  await link('Café 250 g').click();await wait('Ficha de estoque');
  await wait(/CAF-01/);await wait(/0012345678905/);
  console.log('Estoque V3. Alertas, preços, compra, vídeo EAN-13, liberação da câmera, foto, inventário, estorno e importação Excel conferidos.');

  const other=links.find(path=>path!==base&&path.split('/')[2]===base.split('/')[2]);
  assert.ok(other,'A filial de destino precisa pertencer à mesma empresa.');
  await page.goto(origin+other+'/overview');
  await button('Criar exemplos da V3').click();await wait('Treino V3 · exercícios');
  await open('/stock/desk?q=V3-CHA');await link('Chá gelado · treino V3').click();
  await text(/Composição e montagem de kit/).click();
  await field('Adicionar componente').fill('V3-MIX');await button('Localizar').click();
  await field(/Consumo de Mix/).waitFor();
  await button('Salvar composição').click();await status('Composição salva');
  await wait('O saldo permite montar até 2 kits.');
  await button('Montar kits').click();await status('Kits montados');
  await page.locator('#lotes').getByText(/^KIT-/).first().waitFor();
  await fits();
  await open('/stock/desk?q=V3-MIX');await link('Mix de frutas · treino V3').click();
  await text('Transferência rápida').click();await field('Quantidade para transferir').fill('1');
  assert.equal(await page.locator('select[name=branch]').inputValue(),other.split('/').at(-1));
  await button('Expedir transferência').click();await status('Transferência expedida');
  await link(/Conferir recebimento em/).click();await button('Receber').first().click();
  await button('Concluir').first().click();
  await page.goto(origin+other+'/stock/desk?q=V3-MIX');
  await link('Mix de frutas · treino V3').click();
  await page.locator('#lotes').getByText('3 UN',{exact:true}).waitFor();await fits();
  console.log('Kit, lote herdado, saída da matriz e conferência no destino aprovados.');

  await page.setViewportSize({width:1440,height:960});
  const entries=q=>open('/finance/desk?tab=entries&q='+encodeURIComponent(q));
  async function add(description,kind,price,day,parts){
    const form=page.locator('#novo');
    await form.locator('select[name=kind]').selectOption(kind);
    await field('Descrição').fill(description);await field('Valor total (R$)').fill(price);
    await field('Primeiro vencimento').fill(day);await field('Parcelas mensais').fill(String(parts));
    await field('Cliente ou fornecedor').fill('Pessoa de teste');
    await button('Registrar lançamento').click();await status('Lançamento registrado');
  }
  const expense='Serviço de ensaio',income='Mensalidade de ensaio';
  await entries('');
  await add(expense,'expense','100,01','2032-01-31',3);
  await entries(expense);
  assert.equal(await page.locator('article.ops-title').count(),3);
  await wait('29/02/2032');
  await button('Selecionar a pagar').click();
  await wait(/3 títulos · R\$\s*100,01/);
  await field(/Conta para a baixa em lote/).selectOption({index:1});
  await button('Baixar em lote').click();await status('Baixa em lote concluída.');
  await wait('Nenhum título para este filtro.');
  await add(income,'income','50,05','2020-01-01',1);
  await open('/finance/desk?tab=late&q='+encodeURIComponent(income));
  await text(/Cobrança pelo WhatsApp/).click();
  assert.match(await page.getByRole('textbox',{name:'Mensagem para revisar'}).inputValue(),/50,05/);
  await field('Resultado do contato').fill('Solicitou retorno.');
  await button('Registrar contato').click();await status('Contato registrado.');
  await text(/Comprovantes · 0/).click();
  const input=page.locator('article.ops-title input[type=file]');
  await input.setInputFiles(code);
  await status('Comprovante anexado.');await wait('Comprovantes · 1');
  assert.deepEqual(await download(button(/Baixar barras.png/)),code.buffer);
  await text('Renegociar saldo').click();await field('Motivo do acordo').fill('Pedido do cliente.');
  await button('Confirmar acordo').click();await status('Acordo registrado');
  await wait('Nenhum título para este filtro.');await entries(income);await wait('1/2 ·');
  await text('Receber valor do acordo').click();
  await page.locator('select[name=account]').first().selectOption({index:1});
  assert.equal(await field('Valor a baixar (R$)').inputValue(),'25,03');
  await button('Confirmar baixa').click();await status('Baixa registrada.');
  await wait(/Baixado R\$\s25,03/);
  await text('Histórico e origem').click();await field('Motivo do estorno').fill('Correção de teste');
  await button('Estornar título').click();await status('Título estornado');await wait('Nenhum título para este filtro.');
  await text(/Importar lançamentos por Excel/).click();
  const template=await download(button('Baixar modelo financeiro'));
  assert.equal(parseEntries(template).length,2);
  await page.locator('#novo input[type=file]').setInputFiles({name:'modelo.xlsx',
    mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:template});
  await button('Confirmar importação financeira').click();await status('Importação financeira concluída.');
  await entries('Mensalidade');
  assert(readWorkbook(await download(button('Exportar Excel'))).some(row=>row.includes('Mensalidade')));
  const cards=()=>open('/finance/desk?tab=cards&q=Treino');
  await cards();
  const firstPart=page.locator('article.ops-title').filter({hasText:'Parcela 1 de 2'}).filter({hasText:'Treino V3'}).first();
  await firstPart.getByText('Conferir repasse',{exact:true}).click();
  const account=firstPart.locator('select[name=account]');
  await account.selectOption({index:1});
  const deposit=firstPart.getByLabel('Valor recebido (R$)',{exact:true});
  assert.equal(await deposit.inputValue(),'58,50');
  await deposit.fill('58,00');
  await firstPart.getByRole('button',{name:'Registrar divergência'}).click();await status('Diferença registrada.');
  await cards();
  await firstPart.getByText('Revisar diferença',{exact:true}).click();
  await account.selectOption({index:1});
  await firstPart.getByLabel('Justificativa da diferença').fill('Taxa de adiantamento do teste');
  await firstPart.getByRole('button',{name:'Aceitar diferença'}).click();await status('Repasse confirmado');
  await cards();
  await wait(/Parcela 2 de 2/);await wait(/Taxa de adiantamento do teste/);
  assert.equal(await firstPart.count(),0);
  await open('/finance/control?tab=dre');
  await wait('Perdas, avarias e vencimentos');
  await wait('Taxas de cartão');
  console.log('Financeiro V3. Parcelas, lote, atraso, comprovante, acordo, baixa parcial, estorno, Excel e repasse divergente conferidos.');

  for(const width of [1440,1024,768,390,320]){
    await page.setViewportSize({width,height:840});
    const search=field('Pesquisar funções, clientes e produtos');
    for(const url of ['/overview','/finance/desk?tab=calendar','/stock/desk?tab=pricing','/search?q=V3']){
      await open(url);
      // The loading shell can be visible before Next reveals the streamed header.
      await search.waitFor({state:'visible'});
      assert.ok((await search.boundingBox())?.width>=100,'Busca muito estreita em '+url+' ('+width+')');
      await fits();
    }
    await button('Cadastro rápido').click();
    await page.locator('dialog[open] input').first().waitFor();
    await proof();await fits();
    await page.keyboard.press('Escape');
  }
  await open('/overview?tab=settings');await wait('Favoritos e atalhos');
  await button('Simplificado').click();await field('Atalho de Reposição').selectOption('R');
  await page.reload();
  await page.waitForFunction(()=>document.querySelector('[aria-label="Atalho de Reposição"]')?.value==='R');
  await page.keyboard.press('Alt+Shift+r');await wait('Compras por fornecedor');
  const search=field('Pesquisar funções, clientes e produtos');
  await search.fill('treino v3');await search.press('Enter');
  await wait('Produtos e serviços ·');
  await button('Cadastro rápido').click();
  const modal=page.locator('dialog[open]');
  await modal.getByLabel('Nome',{exact:true}).fill('Cadastro de ensaio');
  await modal.getByLabel('SKU',{exact:true}).fill('QUICK-651');
  await modal.getByLabel('Custo (R$)').fill('3,00');await modal.getByLabel('Margem desejada (%)').fill('40');
  await button(/Usar preço de R\$\s*5,00/).click();
  await button('Salvar produto').click();await wait('Produto cadastrado com sucesso.');
  await button('Conta a pagar').click();
  await field('Descrição').fill('Despesa de ensaio');await field('Valor (R$)').fill('99,00');
  await button('Salvar conta a pagar').click();await wait('Conta a pagar registrada.');
  await link('Abrir registro').click();await wait('Despesa de ensaio');
  await open('/search?q=QUICK-651');await wait('Cadastro de ensaio');
  await open('/pos/mobile');await button('Cadastro rápido').click();await modal.waitFor();await proof();
  console.log('Painel e busca geral. Atalhos, cadastros, contraste e layout de 320 a 1440 pixels conferidos.');
}
