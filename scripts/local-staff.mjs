// Administrative tool for a dedicated local TR Control server. No browser endpoint.
import { randomBytes, randomUUID, scrypt as derive, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import pg from 'pg';
import { z } from 'zod';

const scrypt=promisify(derive);
const options={N:32768,r:8,p:1,maxmem:64*1024*1024};
const email=z.string().trim().toLowerCase().pipe(z.email());
const base=z.object({actor:email,company:z.uuid(),employee:email});
const input=z.discriminatedUnion('operation',[
  z.object({operation:z.literal('list'),actor:email}),
  base.extend({operation:z.enum(['create','grant']),branch:z.uuid(),
    sellerCode:z.string().trim().toUpperCase().min(1).max(30).optional(),
    sellerName:z.string().trim().min(2).max(160).optional()}),
  base.extend({operation:z.enum(['suspend','reactivate','revoke'])}),
]);
class StaffError extends Error {}
function check(condition,message){
  if(!condition)throw new StaffError(message);
}
export async function staffHash(password){
  check(typeof password==='string'&&password.trim().length>=14&&password.length<=256,'Use uma senha de 14 a 256 caracteres.');
  const salt=randomBytes(32);
  const key=await scrypt(password,salt,64,options);
  return ['scrypt','32768','8','1',salt.toString('hex'),key.toString('hex')].join('$');
}
async function verify(password,encoded){
  const [method,n,r,p,salt,key]=encoded.split('$');
  if(method!=='scrypt'||n!=='32768'||r!=='8'||p!=='1'||!salt||!key||!password)return false;
  const actual=await scrypt(password,Buffer.from(salt,'hex'),64,options);
  const expected=Buffer.from(key,'hex');
  return expected.length===actual.length&&timingSafeEqual(actual,expected);
}
export function localConnection(value){
  let url;
  try{url=new URL(value);}catch{throw new StaffError('Configure TR_CONTROL_LOCAL_ADMIN_DATABASE_URL no servidor.');}
  check(['postgres:','postgresql:'].includes(url.protocol)&&['localhost','127.0.0.1','[::1]'].includes(url.hostname)
    &&url.pathname.length>1&&!url.search&&!url.hash,'Use a URL administrativa do PostgreSQL local sem parâmetros adicionais.');
  return url.href;
}

export async function manageStaff(db,request,adminPassword,employeePassword){
  const parsed=input.safeParse(request);
  check(parsed.success,'Confira os dados e os identificadores indicados em docs/local-staff.md.');
  const {operation,actor,company,employee,branch,sellerCode,sellerName}=parsed.data;
  const one=async(sql,args=[])=>(await db.query(sql,args)).rows[0];
  const granting=operation==='create'||operation==='grant';
  check(actor!==employee,'Não é permitido alterar a própria conta.');
  await db.query('begin');
  try{
    const admin=await one(`select id,password_hash,active,locked_until>now() as locked
      from local_control.users where email=$1 for update`,[actor]);
    check(admin?.active&&!admin.locked,'Administrador indisponível ou temporariamente bloqueado.');
    if(!await verify(adminPassword,admin.password_hash)){
      await db.query(`update local_control.users set failed_attempts=failed_attempts+1,
        locked_until=case when failed_attempts+1>=5 then now()+interval '15 minutes' else null end where id=$1`,[admin.id]);
      await db.query("insert into local_control.access_log(user_id,email,result) values($1,$2,'failure')",[admin.id,actor]);
      await db.query('commit');
      throw new StaffError('Credencial administrativa inválida.');
    }
    await db.query('update local_control.users set failed_attempts=0,locked_until=null where id=$1',[admin.id]);
    await db.query("select set_config('request.jwt.claim.sub',$1,true)",[admin.id]);
    if(operation==='list'){
      const result=await db.query(`select c.id as empresa,c.trade_name as nome,b.id as filial,b.name as unidade
        from public.company_memberships m join public.companies c on c.id=m.company_id
        join public.branches b on b.company_id=c.id and b.active where m.user_id=$1
        and m.status='active' and m.role in ('owner','admin') order by c.trade_name,b.name`,[admin.id]);
      await db.query('commit');
      return result.rows;
    }
    check(await one(`select 1 from public.company_memberships where user_id=$1 and company_id=$2
      and status='active' and role in ('owner','admin') for share`,[admin.id,company]),'Somente proprietário ou administrador da empresa pode alterar a equipe.');
    if(granting)check(await one('select 1 from public.branches where id=$1 and company_id=$2 and active for share',
      [branch,company]),'Filial indisponível nesta empresa.');
    let user=await one('select id,active from local_control.users where email=$1 for update',[employee]);
    if(operation==='create'){
      check(!user,'Conta já cadastrada. Use grant para adicionar um vínculo sem trocar a senha.');
      const hash=await staffHash(employeePassword);
      user={id:randomUUID(),active:true};
      await db.query('insert into auth.users(id) values($1)',[user.id]);
      await db.query('insert into local_control.users(id,email,password_hash) values($1,$2,$3)',[user.id,employee,hash]);
    }
    check(user?.active,'Conta local inexistente ou inativa.');
    const scope=[company,user.id];
    const member=await one('select role,status from public.company_memberships where company_id=$1 and user_id=$2 for update',scope);
    check(!member||member.role==='operator','O papel existente não é de operador e foi preservado.');
    if(granting){
      check(!member||member.status==='active','O vínculo não está ativo. Verifique a situação antes de conceder filiais.');
      if(!member)await db.query("insert into public.company_memberships(company_id,user_id,role) values($1,$2,'operator')",scope);
      await db.query('insert into public.branch_memberships(company_id,user_id,branch_id) values($1,$2,$3) on conflict do nothing',[...scope,branch]);
      if(sellerCode){
        let seller=await one(`select id,operator_user_id,active from public.salespeople
          where company_id=$1 and branch_id=$2 and code=$3 for update`,[company,branch,sellerCode]);
        if(!seller){
          check(sellerName,'Informe o nome para criar o vendedor.');
          seller=await one("select public.upsert_salesperson($1,$2,null,$3,$4,'',true,0,0,0) as id",
            [company,branch,sellerCode,sellerName]);
        }else check(seller.active&&(!seller.operator_user_id||seller.operator_user_id===user.id),
          'Vendedor inativo ou já vinculado a outro operador.');
        check(!await one('select 1 from public.salespeople where company_id=$1 and branch_id=$2 and operator_user_id=$3 and id<>$4',
          [company,branch,user.id,seller.id]),'O operador já possui vendedor nesta filial.');
        await db.query('select public.assign_salesperson_operator($1,$2,$3,$4)',[company,branch,seller.id,user.id]);
      }
    }else{
      check(member&&['active','suspended'].includes(member.status),'Operador não vinculado à empresa.');
      if(operation!=='revoke'){
        const status=operation==='suspend'?'suspended':'active';
        await db.query('update public.company_memberships set status=$3 where company_id=$1 and user_id=$2',[...scope,status]);
      }
    }
    let revoked=0;
    if(operation==='revoke'||operation==='suspend'){
      const other=await one(`select 1 from public.company_memberships where user_id=$1 and company_id<>$2 and status='active'`,[user.id,company]);
      if(operation==='revoke'&&other){
        const unmanaged=await one(`select 1 from public.company_memberships m where m.user_id=$1 and m.status='active'
          and (m.role<>'operator' or not exists(select 1 from public.company_memberships a
            where a.company_id=m.company_id and a.user_id=$2 and a.status='active' and a.role in ('admin','owner')))`,[user.id,admin.id]);
        check(!unmanaged,'A conta tem vínculos fora desta administração. Use suspend apenas na empresa desejada.');
      }
      if(operation==='revoke'||!other)revoked=(await db.query(`update local_control.sessions set revoked_at=now()
        where user_id=$1 and revoked_at is null and expires_at>now()`,[user.id])).rowCount;
    }
    await db.query(`insert into public.audit_events(company_id,branch_id,actor_id,entity,entity_id,action,new_data)
      values($1,$2,$3,'local_staff',$4,$5,$6::jsonb)`,[company,branch??null,admin.id,user.id,operation,JSON.stringify({revoked})]);
    await db.query('commit');
    return {operation,revoked};
  }catch(error){
    await db.query('rollback').catch(()=>{});
    throw error;
  }
}

async function secret(prompt){
  check(process.stdin.isTTY&&process.stderr.isTTY,'Execute no terminal interativo local.');
  process.stderr.write(prompt);
  const output=new Writable({write(_chunk,_encoding,done){done();}});
  const terminal=createInterface({input:process.stdin,output,terminal:true,historySize:0});
  terminal.on('SIGINT',()=>terminal.close());
  try{return await terminal.question('');}
  finally{terminal.close();process.stderr.write('\n');}
}
async function main(){
  const args=process.argv.slice(2);
  const [operation,actor,company,employee,branch,sellerCode,sellerName]=args;
  check(input.safeParse({operation,actor,company,employee,branch,sellerCode,sellerName}).success&&
    (operation==='list'?args.length===2:['create','grant'].includes(operation)?args.length>=5&&args.length<=7:args.length===4),
    'Consulte docs/local-staff.md para a sintaxe. Não passe senhas na linha de comando.');
  const connectionString=localConnection(process.env.TR_CONTROL_LOCAL_ADMIN_DATABASE_URL);
  const adminPassword=await secret('Senha local do administrador: ');
  let password;
  if(operation==='create'){
    password=await secret('Senha do novo funcionário: ');
    check(password===await secret('Confirme a nova senha: '),'A confirmação não confere.');
  }
  const db=new pg.Client({connectionString,connectionTimeoutMillis:5000});
  try{
    await db.connect();
    const result=await manageStaff(db,{operation,actor,company,employee,branch,sellerCode,sellerName},adminPassword,password);
    if(operation==='list')console.table(result);
    else console.log(`Operação concluída. ${result.revoked} sessão(ões) revogada(s).`);
  }finally{await db.end();}
}
if(import.meta.main)main().catch(error=>{
  console.error(error instanceof StaffError?error.message:'Operação não concluída. Verifique o banco administrativo local e os vínculos da equipe.');
  process.exitCode=1;
});
