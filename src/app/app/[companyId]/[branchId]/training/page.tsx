
import Link from 'next/link';
import {notFound} from 'next/navigation';
import {CheckCircle2,Circle,ClipboardList,ScanLine,ShoppingBasket,ReceiptText,Truck,Landmark} from 'lucide-react';
import {getScope} from '@/lib/scope';
import {demoEnabled} from '@/lib/demo-enabled';
import {invoiceExample} from '@/lib/nfe-key';
import {TrainingShift} from '@/components/training-shift';
import {formatMoney} from '@/lib/money';
import '../finance/control/control.css';
import './guide.css';

export const metadata={title:'Roteiro de testes'};
type Item=[name:string,description:string,path:string,stat:string,caption:string];
type Group={name:string;icon:typeof ClipboardList;steps:Item[]};

export default async function TrainingPage({params}:{params:Promise<{companyId:string;branchId:string}>}){
  if(!demoEnabled())notFound();
  const {companyId,branchId}=await params;
  const {membership,supabase,branch}=await getScope(companyId,branchId);
  if(!['owner','admin','manager'].includes(membership.role))notFound();
  const {data:progress,error}=await supabase.rpc('training_progress',{p_company_id:companyId,p_branch_id:branchId});
  if(error||!progress)throw Error('Não foi possível conferir os exercícios da filial.');
  const company=membership.company!,base=`/app/${companyId}/${branchId}`;
  const example=invoiceExample(company.segment);
  const empty=progress.empty&&company.segment==='bakery';
  const groups:Group[]=[
    {name:'Compras e estoque',icon:ScanLine,steps:[
      ['Receber uma nota',`Use o exemplo de ${formatMoney(example.total)}. Confira os produtos, o frete e as duas parcelas antes de autorizar a entrada.`,'/nfe-imports','receipts','Notas recebidas'],
      ['Planejar reposição','Ajuste os dias de histórico, prazo e segurança. Se houver necessidade, solicite a cotação e confira a pendência em Compras.','/purchases/coverage','purchases','Solicitações em reposição'],
      ['Criar uma grade','Escolha um produto e informe cores e tamanhos. Confira o código e o saldo de cada combinação antes de salvar.','/products/catalog','varieties','Variações cadastradas'],
      ['Ativar preço por volume','Cadastre um preço de atacado e uma quantidade mínima. Volte ao caixa e compare o valor abaixo e acima desse limite.','/products/catalog','pricing','Produtos com regra de atacado'],
    ]},
    {name:'Caixa e pós-venda',icon:ShoppingBasket,steps:[
      ['Vender com Pix ou cartão','Adicione um produto, gere o Pix de teste ou simule o TEF. Recuse a primeira tentativa, aprove a segunda e finalize a venda.','/pos','electronic','Pagamentos eletrônicos simulados'],
      ['Emitir uma nota de teste','Abra o comprovante de uma venda concluída. Escolha NF-e ou NFC-e. Simule uma rejeição, entre em contingência e reenvie para autorização.','/pos#historico','fiscal','Documentos com aprovação simulada'],
      ['Fazer uma troca','Abra os detalhes da venda. Informe a quantidade, o motivo e o destino do valor. Se emitir um vale, use o código na mesma filial.','/pos#historico','returns','Devoluções registradas'],
    ]},
    {name:'Financeiro',icon:Landmark,steps:[
      ['Receber um boleto','Crie o exemplo financeiro. Gere o boleto de R$ 109,90, confira o PDF e simule o recebimento no Banco Escola.','/finance/control?tab=cobrancas','bills','Boletos de teste recebidos'],
      ['Conciliar o extrato','Selecione o Banco Escola e use o extrato de exemplo. Confirme apenas os valores, referências e datas que conferem.','/finance/control?tab=banco','matches','Movimentos conciliados'],
      ['Classificar lançamentos','Cadastre um centro de custo e uma conta no plano. Atribua ambos ao lançamento e confira o agrupamento no resultado gerencial.','/finance/control?tab=centros','centers','Lançamentos classificados'],
      ['Preparar uma comissão','Cadastre o percentual do vendedor e faça uma venda em seu nome. Confira a comissão, escolha o vencimento e lance a obrigação.','/finance/control?tab=comissoes','commissions','Comissões lançadas'],
      ['Criar receita recorrente','Em Contas recorrentes, registre uma receita mensal e gere os títulos do período desejado.','/finance#recorrencias','recurring','Regras de receita'],
    ]},
    {name:'Loja virtual e expedição',icon:Truck,steps:[
      ['Importar um pedido','Monte um carrinho na vitrine ou use o pedido de exemplo. Selecione o cliente e confira o valor dos produtos, o frete e o prazo antes de importar.','/orders/channels','orders','Pedidos externos importados'],
      ['Entregar o pedido','Cadastre uma transportadora. No pedido, confirme a separação, informe volumes, pesos e rastreio. Despache e confirme a entrega.','/orders','delivery','Pedidos entregues'],
    ]},
  ];
  const steps=groups.flatMap(g=>g.steps);
  const done=steps.filter(([, , ,id])=>Number(progress[id])>0).length;
  return <main className="tr-control-ledger tr-training">
    <header>
      <div><p className="font-semibold">{company.trade_name} · {branch.name}</p><h1>Roteiro de testes</h1>
        <p>Use dados fictícios. Os registros ficam na demonstração. Nenhuma cobrança ou nota oficial será enviada.</p></div>
      <div className="training-meter"><strong>{done} de {steps.length} exercícios com registros</strong>
        <progress max={steps.length} value={done} aria-label="Exercícios com registros na filial"/>
        <small>Inclui os testes anteriores desta filial e, na sala, os da equipe.</small></div>
    </header>
    <div className="hub-row"><Link className="hub-link" href={base+'/overview'}>V3 · exemplos de estoque e financeiro</Link>
      <Link className="hub-link" href={base+'/stock/desk?tab=scan'}>Receber com a câmera</Link>
      <Link className="hub-link" href={base+'/finance/desk?tab=entries'}>Pagar e receber</Link></div>
    {(!progress.open||empty)&&<TrainingShift company={companyId} branch={branchId} empty={empty}/>}
    <nav className="hub-row">{groups.map(({name,icon:Icon},i)=><a className="training-anchor" key={name} href={'#etapa-'+i}><Icon size={18}/>{name}</a>)}</nav>
    {groups.map(({name,steps,icon:Icon},i)=><section className="hub-panel" key={name} id={'etapa-'+i}>
      <h2><Icon size={23}/>{name}</h2>
      <div>{steps.map(([title,text,path,key,label])=>{
        const amount=Number(progress[key]);
        return <article className="hub-entry" key={key}>
          <div><h3>{amount?<CheckCircle2 className="positive" size={20}/>:<Circle size={19}/>}{title}</h3>
            <p>{text}</p><small>{label} · {amount}</small></div>
          <Link href={base+path} className="hub-link training-open" aria-label={'Abrir exercício de '+title.toLowerCase()}>Abrir exercício</Link>
        </article>;
      })}</div>
    </section>)}
    <section className="hub-panel"><h2><ReceiptText size={23}/>Antes de encerrar</h2>
      <p>Confira os totais da DRE e do fluxo diário. Para testar uma queda, use o botão de simulação no caixa, guarde uma venda simples em dinheiro e restabeleça a conexão. Verifique se o estoque baixou uma única vez.</p>
      <div className="hub-row"><Link className="hub-link" href={base+'/finance/control'}>Conferir resultado</Link>
        <Link className="hub-link" href={base+'/pos'}>Voltar ao caixa</Link>
        <Link className="hub-link" href={base+'/fiscal/inbox'}>Ver entrada de DF-e</Link>
        <Link className="hub-link" href={base+'/products/labels'}>Imprimir etiquetas</Link></div>
    </section>
  </main>;
}
