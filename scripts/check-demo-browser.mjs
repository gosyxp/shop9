import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';

/** Run only on the disposable database created by test-http-demo.mjs. */
export async function checkDemoBrowser(origin,links){
  assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/);
  const executablePath=process.env.TR_TEST_BROWSER;
  const browser=await chromium.launch({headless:true,...(executablePath?{executablePath}:
    {channel:process.platform==='win32'?'msedge':'chrome'})});
  try{
    const ctx=await browser.newContext({locale:'pt-BR',timezoneId:'America/Sao_Paulo',
      viewport:{width:390,height:844},hasTouch:true,serviceWorkers:'block'});
    const errors=[];
    const page=await ctx.newPage();
    page.on('pageerror',error=>errors.push(error.message));
    page.on('response',response=>{if(response.status()>=400)errors.push(response.status()+' '+response.url())});
    await ctx.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    let base;
    let cake;
    for(const url of links){
      const [, ,company,branch]=url.split('/');
      const response=await ctx.request.get(origin+'/api/products/search?company='+company+'&branch='+branch+'&q=PAD-003');
      assert.equal(response.status(),200);
      cake=(await response.json()).items.find(row=>row.sku==='PAD-003');
      if(cake){base=url;break}
    }
    assert.ok(base,'Matriz da padaria indisponível.');
    const open=async url=>{
      await page.goto(origin+base+url);
      await page.locator('main').first().waitFor();
    };
    const button=name=>page.getByRole('button',{name,exact:typeof name==='string'});
    const field=name=>page.locator('[name="'+name+'"]').first();
    const wait=text=>page.getByText(text).first().waitFor();
    const fits=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1),page.url());
    const download=async link=>{
      const [file]=await Promise.all([page.waitForEvent('download'),link.click()]);
      return readFile(await file.path());
    };

    await open('/training');
    await fits();
    await page.getByRole('link',{name:'Abrir exercício de receber uma nota'}).click();
    await button('Ver QR de teste').click();
    const qr=page.getByRole('img',{name:'QR de teste da chave de acesso'});
    await qr.waitFor();
    await fits();
    const keyInput=page.getByLabel('Chave da nota ou QR Code');
    const key=await keyInput.inputValue();
    assert.match(key,/^\d{44}$/);
    assert.ok((await download(button('Baixar XML'))).toString().includes('Id="NFe'+key+'"'));
    // Test what a second device sees, including any cropping by the current theme.
    const capture=await qr.screenshot({animations:'disabled'});
    await keyInput.fill('');
    await page.locator('input[accept*="image/png"]').first().setInputFiles({name:'qr.png',mimeType:'image/png',buffer:capture});
    await page.getByRole('link',{name:'Buscar na filial'}).waitFor();
    assert.equal(await keyInput.inputValue(),key);
    assert.ok(await page.locator('label:has(input[capture])').isVisible());
    await button('Testar com esta nota').click();
    const binding=page.getByLabel('Vínculo do item 1',{exact:true});
    const original=await binding.inputValue();
    await binding.selectOption('new');
    const suggested=page.getByLabel('Preço de venda de Café',{exact:true});
    const initialPrice=await suggested.inputValue();
    await page.getByLabel('Margem bruta dos novos produtos (%)').fill('40');
    await button('Aplicar margem aos novos').click();
    assert.notEqual(await suggested.inputValue(),initialPrice);
    await binding.selectOption(original);
    await page.getByText(/Lote e validade/).first().click();
    await page.getByLabel('Lote do item 1',{exact:true}).fill('NF-V3-155');
    await page.getByLabel('Validade do item 1',{exact:true}).fill('2199-01-01');
    await fits();
    await field('authorize_payable').check();
    await wait(/35,01/);
    await button('Confirmar recebimento e conta a pagar').click();
    await wait(/Recebimento concluído/);
    assert.notEqual(original,'new','O código da NF-e precisa encontrar o SKU da padaria.');
    await open('/stock/desk?q=PAD-004');
    await page.getByRole('link',{name:/^Café/}).first().click();
    await wait(/NF-V3-155/);
    console.log('Captura, XML, margem, lote e recebimento na padaria conferidos.');

    await open('/orders/channels');
    await button('Montar pedido na vitrine').click();
    await button(/Adicionar Café PAD-004/).click();
    await button(/Adicionar Pão Francês PAD-001/i).click();
    const count=page.getByLabel('Quantidade de PAD-004');
    const review=button('Conferir pedido');
    await count.fill('999999');
    assert.ok(await review.isDisabled());
    await count.fill('1,5');
    assert.ok(await review.isDisabled());
    await count.fill('2');
    await page.getByLabel('Quantidade de PAD-001').fill('0,290');
    await page.getByLabel(/Forma de entrega/).selectOption('delivery');
    for(const width of [320,390,768,1024,1180,1440]){
      await page.setViewportSize({width,height:900});
      await fits();
    }
    await review.click();
    const order=JSON.parse(await page.getByLabel('Pedido JSON').inputValue());
    assert.equal(order.items.find(p=>p.sku==='PAD-001').quantity,.29);
    assert.equal(order.shipping,890);
    await field('customer').selectOption({index:1});
    await button('Importar e abrir pedido').click();
    await button('Confirmar').waitFor();
    console.log('Vitrine, saldo, quantidade fracionada e pedido conferidos.');

    await page.setViewportSize({width:1440,height:960});
    await open('/finance/control?tab=cobrancas');
    await button('Criar exemplo financeiro').click();
    await wait(/Exemplo criado/);
    const charge=page.locator('.hub-entry').filter({hasText:/Mensalidade · treino/}).first();
    await charge.getByRole('button',{name:'Gerar boleto de teste'}).click();
    await wait(/Boleto fictício gerado/);
    const upload=buffer=>page.locator('input[accept=".txt"]').setInputFiles({name:'teste.txt',mimeType:'text/plain',buffer});
    await upload(await download(button('Baixar remessa de teste')));
    await wait(/Selecione o retorno/);
    await upload(await download(button('Gerar retorno de teste')));
    await button(/Confirmar recebimento de 1 título/).click();
    await wait(/Retorno de teste processado/);
    await wait(/Cobranças abertas · 0/);
    console.log('Boletos e retorno de treinamento conferidos.');

    await open('/salespeople');
    const person='Vendedor de teste automático';
    await field('code').fill('QA01');
    await field('name').fill(person);
    await field('commission_percent').fill('10');
    await button('Cadastrar vendedor').click();
    await page.locator('summary').filter({hasText:person}).first().waitFor();
    await open('/pos?product='+cake.id);
    const identify=page.locator('button[aria-controls="pos-identification"]').filter({hasText:'Cliente e vendedor'});
    await identify.click();
    const picker=page.getByLabel('Vendedor da venda').filter({visible:true}).first();
    const seller=await picker.locator('option').filter({hasText:person}).getAttribute('value');
    await picker.selectOption(seller);
    await identify.click();
    assert.equal(await field('seller_id').inputValue(),seller);
    await page.locator('button[name=mode][value=complete]').click();
    await page.waitForFunction(()=>document.querySelector('input[name=items]')?.value==='[]');
    await open('/finance/control?tab=comissoes');
    const comm=page.locator('.hub-entry').filter({hasText:person});
    await comm.getByRole('button',{name:/Lançar.*0,40/}).click();
    await comm.getByText('Sem diferença').waitFor();
    await page.getByRole('link',{name:/Pagar, receber ou conferir comissões/}).click();
    const summary=page.locator('summary').filter({hasText:person}).first();
    await summary.click();
    const row=summary.locator('..');
    const bank=row.locator('select[name=account_id]');
    await bank.selectOption(await bank.locator('option').filter({hasText:/Banco Escola/}).getAttribute('value'));
    await row.locator('input[name=amount]').fill('0,40');
    await row.getByRole('button',{name:'Registrar pagamento'}).click();
    await page.waitForFunction(person=>Array.from(document.querySelectorAll('summary')).some(
      el=>el.textContent.includes(person)&&el.textContent.includes('Liquidado'))||
      !document.body.innerText.includes('Pagar · Comissão'),person);
    await open('/finance/control?tab=comissoes');
    await comm.getByText(/Liquidada R\$\s*0,40/).waitFor();
    await page.setViewportSize({width:390,height:844});
    await open('/pos/mobile');
    await fits();
    await page.getByRole('link',{name:/Check-In/}).click();
    const customer=field('customer');
    await customer.selectOption({index:1});
    const selected=await customer.inputValue();
    await button('Iniciar check-in').click();
    await page.getByRole('link',{name:'Abrir cliente no caixa'}).click();
    await page.waitForFunction(id=>document.querySelector('.pos-customer-choice select')?.value===id,selected);
    await open('/pos/mobile/service');
    await button('Encerrar atendimento').click();
    await wait('Atendido');
    await open('/pos?product='+cake.id);
    await button('Simular queda do servidor').click();
    await button('Guardar pendência').click();
    await wait('Aguardando o servidor');
    await open('/pos/mobile/service?tab=sync');
    await wait('1 pendente(s)');
    await button('Sincronizar vendas').click();
    await wait('Vendas confirmadas nesta tentativa · 1');
    await open('/pos/mobile/service?tab=sync');
    await wait('0 pendente(s)');
    assert.ok(await button('Sincronizar vendas').isDisabled());
    console.log('Atendimento, identificação no caixa e sincronização da fila móvel conferidos.');
    const {checkOperations}=await import('./check-operations-browser.mjs');
    await checkOperations({page,open,button,wait,fits,download,origin,links,base});
    assert.deepEqual(errors,[]);
    console.log('Venda rápida, comissão, título e liquidação conferidos.');
  }finally{
    await browser.close();
  }
}
