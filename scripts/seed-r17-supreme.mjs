import pg from 'pg';

const connectionString=process.env.TR_CONTROL_LOCAL_ADMIN_DATABASE_URL;
if(!connectionString)throw new Error('Conexão administrativa local ausente.');
const url=new URL(connectionString);
if(url.hostname!=='127.0.0.1'||url.pathname!=='/tr_control_r17_supreme_20261212')throw new Error('Carga recusada fora da base sintética R17.');

const companyId='b70afbe8-567f-4614-8655-fcd043a00fe7';
const branchId='000463c2-25ac-4d2b-bb42-27f990bf5ef6';
const groups=[
  ['Padaria', 'Pão francês 50 g|Pão integral fatiado|Pão de queijo congelado|Baguete artesanal|Croissant tradicional|Bolo de cenoura|Bolo de chocolate|Sonho com creme|Rosca doce|Biscoito amanteigado|Farinha de trigo 1 kg|Fermento biológico 100 g|Mistura para bolo baunilha|Manteiga sem sal 200 g|Requeijão cremoso 200 g|Geleia de morango 250 g|Café moído 250 g|Achocolatado 400 g'],
  ['Materiais elétricos', 'Cabo flexível 1,5 mm 100 m|Cabo flexível 2,5 mm 100 m|Fita isolante 20 m|Disjuntor monopolar 20 A|Disjuntor bipolar 32 A|Tomada 10 A branca|Tomada 20 A branca|Interruptor simples|Lâmpada LED 9 W|Lâmpada LED 15 W|Painel LED embutir 18 W|Conector de emenda 3 vias|Eletroduto corrugado 25 mm|Caixa de passagem 4x2|Extensão elétrica 3 m|Filtro de linha 5 tomadas|Sensor de presença|Refletor LED 50 W'],
  ['Móveis', 'Mesa de jantar 4 lugares|Cadeira estofada cinza|Sofá compacto 2 lugares|Poltrona de leitura|Rack para TV 55 pol|Estante modular 5 nichos|Escrivaninha compacta|Cadeira de escritório|Gaveteiro 3 gavetas|Armário multiuso 2 portas|Guarda roupa casal|Cômoda 4 gavetas|Cabeceira casal|Criado mudo|Mesa de centro madeira|Aparador para sala|Prateleira 80 cm|Sapateira 3 portas'],
  ['Mercadinho', 'Arroz branco 5 kg|Feijão carioca 1 kg|Óleo de soja 900 ml|Açúcar cristal 1 kg|Sal refinado 1 kg|Macarrão espaguete 500 g|Molho de tomate 300 g|Leite UHT 1 L|Iogurte natural 170 g|Queijo muçarela 200 g|Presunto fatiado 200 g|Água mineral 500 ml|Suco de uva 1 L|Refrigerante cola 2 L|Sabonete neutro 90 g|Detergente 500 ml|Papel higiênico 4 rolos|Esponja de limpeza|Saco de lixo 30 L'],
  ['Distribuidora', 'Caixa de água 12 unidades|Fardo de leite UHT 12 L|Caixa de óleo 20 unidades|Fardo de açúcar 10 kg|Saco de arroz 30 kg|Caixa de biscoito 24 unidades|Caixa de macarrão 20 unidades|Caixa de molho de tomate 24 unidades|Pacote de copos 100 unidades|Caixa de guardanapos 20 pacotes|Fardo de papel toalha 12 rolos|Caixa de detergente 24 unidades|Caixa de sabonete 48 unidades|Caixa de água sanitária 12 L|Embalagem descartável 100 un|Fita para embalagem 6 rolos|Filme stretch 500 m|Etiqueta adesiva 1000 un|Caixa organizadora 30 L'],
];
const items=groups.flatMap(([category,names])=>names.split('|').map(name=>({category,name})));
if(items.length!==92)throw new Error(`Catálogo inválido: ${items.length} itens; esperado 92.`);
const client=new pg.Client({connectionString,connectionTimeoutMillis:5000});
try{
  await client.connect();
  const existing=await client.query('select count(*)::int as count from public.products where company_id=$1 and branch_id=$2',[companyId,branchId]);
  if(existing.rows[0].count===100){console.log('Catálogo R17 já possui 100 produtos.');process.exit(0);}
  if(existing.rows[0].count!==8)throw new Error(`Carga recusada: base contém ${existing.rows[0].count} produtos; esperado 8.`);
  const actor=await client.query("select user_id from public.company_memberships where company_id=$1 and role in ('owner','admin') and status='active' order by created_at limit 1",[companyId]);
  if(!actor.rows.length)throw new Error('Operador autorizado não encontrado na base sintética.');
  await client.query('begin');
  await client.query('set local role authenticated');
  await client.query("select set_config('request.jwt.claim.sub',$1,true)",[actor.rows[0].user_id]);
  const categories=new Map();
  for(const [name] of groups){
    const result=await client.query('insert into public.product_categories(company_id,name) values($1,$2) on conflict(company_id,name) do update set name=excluded.name returning id',[companyId,name]);
    categories.set(name,result.rows[0].id);
  }
  for(const [index,item] of items.entries()){
    const number=index+9;
    const price=([690,2390,49900,1290,4590][groups.findIndex(group=>group[0]===item.category)]+(index%7)*175);
    const cost=Math.round(price*.62);
    const quantity=index%17===0?0:index%11===0?4:20+(index%13)*3;
    const product={name:`DEMO ${item.name}`,description:`Produto sintético de apresentação — ${item.category}.`,sku:`R17-${String(number).padStart(3,'0')}`,internal_code:`R17-${String(number).padStart(3,'0')}`,kind:'product',unit:'UN',category_id:categories.get(item.category),sale_price_cents:price,acquisition_cost_cents:cost,minimum_quantity:5,maximum_quantity:120,reorder_point:10,segment_attributes:{synthetic:true,scenario:item.category}};
    await client.query('select public.create_product_with_opening($1,$2,$3::jsonb,$4)',[companyId,branchId,JSON.stringify(product),quantity]);
  }
  const counts=await client.query('select count(*)::int as products from public.products where company_id=$1 and branch_id=$2',[companyId,branchId]);
  if(counts.rows[0].products!==100)throw new Error('Contagem final de produtos divergente.');
  await client.query('commit');
  console.log('Catálogo sintético R17 criado por rotinas autorizadas: 100 produtos no total, 92 novos, 5 cenários.');
}catch(error){try{await client.query('rollback');}catch{}console.error(error instanceof Error?error.message:'Falha na carga sintética.');process.exitCode=1;}finally{await client.end();}
