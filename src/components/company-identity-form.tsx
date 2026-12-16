'use client';

import { useActionState } from 'react';
import Image from 'next/image';
import { saveCompanyIdentity,saveCompanyLogo,saveQuotePhotoPreference } from '@/app/company-identity-actions';

type Props={companyId:string;branchId:string;company:{trade_name:string;legal_name:string;tax_id:string;address:Record<string,string>|null};
  profile:{phone:string;whatsapp:string;email:string;thank_you:string;default_quote_notes:string;quote_validity_days:number;quote_pdf_photos:boolean}|null;logoUrl:string|null};
const address=(data:Props['company'],key:string)=>data.address?.[key]??'';
export function CompanyIdentityForm({companyId,branchId,company,profile,logoUrl}:Props){
  const [state,action,pending]=useActionState(saveCompanyIdentity,{});
  const [logoState,logoAction,logoPending]=useActionState(saveCompanyLogo,{});
  const [photoState,photoAction,photoPending]=useActionState(saveQuotePhotoPreference,{});
  return <div className="identity-layout">
    <form action={action} className="identity-panel"><input type="hidden" name="company_id" value={companyId}/><input type="hidden" name="branch_id" value={branchId}/>
      <h2>Dados da empresa</h2><p>Estas informações aparecem nos documentos comerciais da empresa.</p>
      <div className="identity-grid">
        <label>Nome fantasia<input name="trade_name" defaultValue={company.trade_name} required maxLength={120}/></label>
        <label>Razão social<input name="legal_name" defaultValue={company.legal_name} required maxLength={160}/></label>
        <label>CNPJ ou CPF<input name="tax_id" defaultValue={company.tax_id} required maxLength={18}/></label>
        <label>Telefone<input name="phone" defaultValue={profile?.phone??''} maxLength={40}/></label>
        <label>WhatsApp<input name="whatsapp" defaultValue={profile?.whatsapp??''} maxLength={40}/></label>
        <label>E-mail<input name="email" type="email" defaultValue={profile?.email??''} maxLength={254}/></label>
        <label>Rua<input name="street" defaultValue={address(company,'street')} maxLength={160}/></label>
        <label>Número<input name="number" defaultValue={address(company,'number')} maxLength={30}/></label>
        <label>Bairro<input name="neighborhood" defaultValue={address(company,'neighborhood')} maxLength={100}/></label>
        <label>Cidade<input name="city" defaultValue={address(company,'city')} maxLength={100}/></label>
        <label>UF<input name="state" defaultValue={address(company,'state')} maxLength={2}/></label>
        <label>CEP<input name="postal_code" defaultValue={address(company,'postal_code')} maxLength={12}/></label>
        <label>Validade padrão (dias)<input name="quote_validity_days" type="number" min={1} max={365} defaultValue={profile?.quote_validity_days??7} required/></label>
      </div>
      <label>Observações padrão dos orçamentos<textarea name="default_quote_notes" rows={3} maxLength={1000} defaultValue={profile?.default_quote_notes??''}/></label>
      <label>Mensagem de agradecimento<textarea name="thank_you" rows={2} maxLength={500} defaultValue={profile?.thank_you??''}/></label>
      <button disabled={pending}>{pending?'Salvando...':'Salvar dados comerciais'}</button>
      {state.error&&<p role="alert" className="identity-error">{state.error}</p>}{state.message&&<p role="status" className="identity-success">{state.message}</p>}
    </form>
    <form action={photoAction} className="identity-panel"><input type="hidden" name="company_id" value={companyId}/><input type="hidden" name="branch_id" value={branchId}/><h2>Fotos no PDF do orçamento</h2><p>As miniaturas dos produtos cadastrados podem aparecer no PDF. O arquivo continua disponível sem fotos.</p><label className="identity-check"><input name="photos" type="checkbox" defaultChecked={profile?.quote_pdf_photos??false}/> Incluir fotos por padrão</label><button disabled={photoPending}>{photoPending?'Salvando...':'Salvar preferência'}</button>{photoState.error&&<p role="alert" className="identity-error">{photoState.error}</p>}{photoState.message&&<p role="status" className="identity-success">{photoState.message}</p>}</form>
    <form action={logoAction} className="identity-panel identity-logo"><input type="hidden" name="company_id" value={companyId}/><input type="hidden" name="branch_id" value={branchId}/>
      <h2>Logotipo do estabelecimento</h2><p>O logotipo do cliente aparece nos orçamentos. A marca TR Control identifica o software.</p>
      {logoUrl&&<div className="identity-logo-preview"><Image src={logoUrl} alt={`Logotipo atual de ${company.trade_name}`} width={250} height={110} unoptimized/></div>}
      <label>Arquivo PNG, JPEG ou WebP<input type="file" name="logo" accept="image/png,image/jpeg,image/webp" required/></label>
      <small>Até 5 MB. O arquivo é otimizado, gravado no banco e incluído no backup.</small>
      <button disabled={logoPending}>{logoPending?'Enviando...':'Salvar logotipo'}</button>
      {logoState.error&&<p role="alert" className="identity-error">{logoState.error}</p>}{logoState.message&&<p role="status" className="identity-success">{logoState.message} Atualize a página para visualizar.</p>}
    </form>
  </div>;
}
