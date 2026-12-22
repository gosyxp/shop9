import assert from 'node:assert/strict';
import {readPreferences,shortcuts,popular,preferenceId,workspacePath,showInSimple,resultPath} from '../src/lib/workspace.ts';
import {resolveOperationalSearch} from '../src/lib/operational-search.ts';
import {notices} from '../src/lib/workspace-alerts.ts';
import {totalPosition} from '../src/lib/finance-desk.ts';

import {countLabel} from '../src/lib/desk.ts';

assert.equal(countLabel(1,'produto'),'1 produto');
assert.equal(countLabel(0,'kit'),'0 kits');
assert.equal(countLabel(1234,'item','itens'),'1.234 itens');
const manager=shortcuts('manager',true),viewer=shortcuts('viewer',false),operator=shortcuts('operator',false);
const scope={co:'c',br:'b',employee:'employee'};
assert.notEqual(preferenceId(scope),preferenceId({...scope,employee:'other'}));
assert.notEqual(preferenceId(scope),preferenceId({...scope,br:'elsewhere'}));
const stored=JSON.stringify({simple:true,hidden:['money','invalid'],favorites:['bad','finance/desk','products','products','https://example.invalid/'],
  keys:{'stock/desk':'A','finance/desk':'A','pos':'Alt','products':'B','//bad':'T'},visits:{'//bad':3,'products':4,pos:6,'finance/desk':1}});
const prefs=readPreferences(stored,manager);
assert.deepEqual(prefs.favorites,['finance/desk','products']);
assert.deepEqual(prefs.hidden,['money']);
assert.deepEqual(prefs.keys,{'stock/desk':'A',products:'B'});
assert.deepEqual(popular(prefs),['pos','products','finance/desk']);
assert.deepEqual(readPreferences(stored,viewer).favorites,['products']);
assert.deepEqual(readPreferences(stored,operator).keys,{products:'B'});
assert.equal(showInSimple('stock',prefs),false);
assert.equal(showInSimple('stock/desk',prefs),true);
assert.equal(workspacePath('/app/c/b/stock/desk','/app/c/b',manager),'stock/desk');
assert.equal(workspacePath('/app/c/b/finance','/app/c/b',operator),null);
assert.equal(workspacePath('/app/c/b/products/123','/app/c/b',viewer),'products');
assert.equal(resultPath('customer',{id:'ok',title:'A & B'},false),'commercial?q=A%20%26%20B#clientes');
assert.equal(resultPath('customer',{id:'ok',title:'A & B'},true),'customers/ok');
const ctx={base:'/app',global:true,canManage:true,canSell:true,targets:[{label:'Produtos',href:'/app/products'}]};
assert.equal(resolveOperationalSearch('PRODUTOS',ctx),'/app/products');
assert.equal(resolveOperationalSearch('produto Café',ctx),'/app/search?q=Caf%C3%A9');
assert.equal(resolveOperationalSearch('prod',ctx),'/app/search?q=prod');
const day='2028-02-28',month='2028-02-01';
const branch={available:1000,receivable:100,payable:500,delinquent:50,overdue:88,cards:150,late_cards:3,undated_in:0,undated_out:0,
  discrepancies:1,cash_issues:1,uncertain:0,missing:0,profit:600,sales:20000,loss:0,cost:12000,fees:0,
  previousSales:12000,previousCost:6000,previousMissing:0,target:{sales:40000,breakEven:18000},
  forecast:[{day:'2028-02-29',incoming:300,outgoing:1400,cards:50}],calendar:[]};
const result=totalPosition({branches:[branch,{...branch,target:null}],month,today:day});
assert.equal(result.forecast.length,91);assert.equal(result.calendar.length,29);
assert.equal(result.negative.day,'2028-02-29');assert.equal(result.negative.balance,-100);
assert.equal(result.reached,null);
assert.equal(totalPosition({branches:[branch],month,today:day}).reached,50);
const messages=notices({higher:1,tied:53400,idle:1,below:1,short:3,lots:2,expired:1},result,
  [{name:'Produto teste',offers:[{previous:600,price:660,name:'Empresa de teste'}]}]);
assert(messages.some(n=>n.body.includes('aumentou 10%')));
assert(messages.some(n=>n.body.includes('De 50% no mês anterior para 40%')));
assert(messages.some(n=>n.href.includes('day=2028-02-29')));
assert(messages.some(n=>n.title==='Divergências de cartão'));
assert(messages.some(n=>n.title==='Estoque parado'));
assert(!notices({},{...result,previousMissing:1},[]).some(n=>n.title==='Queda na margem bruta'));
console.log('Perfis, menu, favoritos, atalhos, busca, alertas, metas e projeções com mais de uma filial conferidos.');
