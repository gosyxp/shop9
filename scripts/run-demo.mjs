import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const next=fileURLToPath(new URL('../node_modules/next/dist/bin/next',import.meta.url));
const child=spawn(process.execPath,[next,'dev','-H','127.0.0.1','-p','3000'],{
  stdio:'inherit',env:{...process.env,TR_CONTROL_MODE:'',TR_CONTROL_DEMO:'1',TR_CONTROL_DEMO_PORTABLE:'',
    TR_CONTROL_LOCAL_DATABASE_URL:'',TR_CONTROL_CASH_CONTINGENCY:'0',
    NEXT_PUBLIC_SUPABASE_URL:'',NEXT_PUBLIC_SUPABASE_ANON_KEY:'',NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:''},
});
child.on('exit',code=>process.exit(code??0));
process.on('SIGINT',()=>child.kill('SIGINT'));
