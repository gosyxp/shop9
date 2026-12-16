import assert from 'node:assert/strict';
import {resolveOperationalSearch} from '../src/lib/operational-search.ts';

const base='/app/company/branch';
const manager={base,canManage:true,canSell:true,targets:[
  {label:'Financeiro',href:`${base}/finance`},
  {label:'Nova despesa',href:`${base}/finance#nova-despesa`},
  {label:'Estoque',href:`${base}/stock`},
]};
assert.equal(resolveOperationalSearch('gasolina',manager),`${base}/finance?q=gasolina#pesquisa-despesas`);
assert.equal(resolveOperationalSearch('Combustível',manager),`${base}/finance?q=Combust%C3%ADvel#pesquisa-despesas`);
assert.equal(resolveOperationalSearch('despesa Água',manager),`${base}/finance?q=%C3%81gua#pesquisa-despesas`);
assert.equal(resolveOperationalSearch('estoque baixo',manager),`${base}/stock#reposicao`);
assert.equal(resolveOperationalSearch('SEM ESTOQUE',manager),`${base}/stock#reposicao`);
assert.equal(resolveOperationalSearch('Financeiro',manager),`${base}/finance`);
assert.equal(resolveOperationalSearch('cliente Maria',manager),`${base}/commercial?q=Maria`);
assert.equal(resolveOperationalSearch('   ',manager),null);
const operator={...manager,canManage:false,targets:[]};
assert.equal(resolveOperationalSearch('gasolina',operator),`${base}/commercial?q=gasolina`);
assert.equal(resolveOperationalSearch('estoque baixo',operator),`${base}/commercial?q=estoque%20baixo`);
console.log('Busca operacional: 10 verificações aprovadas.');
