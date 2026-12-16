'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight, Search, UsersRound } from 'lucide-react';
import { formatMoney } from '@/lib/money';

type Customer = { id: string; name: string; classification: string; credit_limit_cents: number; active: boolean };

export function CustomerDirectory({ customers, base }: { customers: Customer[]; base: string }) {
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<'all' | 'active' | 'inactive'>('all');
  const visible = useMemo(() => {
    const term = query.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR').trim();
    return customers.filter(customer => {
      if (status === 'active' && !customer.active) return false;
      if (status === 'inactive' && customer.active) return false;
      return !term || customer.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR').includes(term);
    });
  }, [customers, query, status]);

  return <section className="tr-card customer-directory" aria-labelledby="customer-directory-title">
    <div className="customer-directory-head"><div><span className="customer-directory-icon"><UsersRound size={19}/></span><h2 id="customer-directory-title">Clientes cadastrados</h2><p>{customers.length} cadastros carregados em ordem alfabética</p></div><strong>{visible.length} exibidos</strong></div>
    <div className="customer-directory-tools"><label><Search size={18}/><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Buscar nos cadastros carregados" aria-label="Buscar clientes carregados"/></label><select value={status} onChange={event => setStatus(event.target.value as typeof status)} aria-label="Filtrar clientes por situação"><option value="all">Todos</option><option value="active">Ativos</option><option value="inactive">Inativos</option></select></div>
    {visible.length ? <div className="customer-directory-list">{visible.map(customer => <Link href={`${base}/${customer.id}`} key={customer.id} className="customer-directory-row"><span className="customer-directory-avatar" aria-hidden="true">{customer.name.slice(0, 2).toLocaleUpperCase('pt-BR')}</span><span className="customer-directory-name"><strong>{customer.name}</strong><small>{customer.classification === 'preferred' ? 'Preferencial' : customer.classification === 'wholesale' ? 'Atacado' : 'Regular'}</small></span><span className={`customer-directory-status ${customer.active ? 'active' : ''}`}>{customer.active ? 'Ativo' : 'Inativo'}</span><span className="customer-directory-limit"><small>Limite de crédito</small><strong>{formatMoney(customer.credit_limit_cents)}</strong></span><ArrowUpRight size={17} aria-hidden="true"/></Link>)}</div> : <div className="customer-directory-empty"><UsersRound size={25} aria-hidden="true"/><strong>{customers.length ? 'Nenhum cliente encontrado' : 'Seu cadastro começa aqui'}</strong><span>{customers.length ? 'Ajuste a busca ou o filtro para ver outros cadastros.' : 'Use o formulário ao lado para adicionar o primeiro cliente.'}</span></div>}
    <p className="customer-directory-note">A lista mostra os primeiros 100 cadastros. A busca acima filtra somente esses registros.</p>
  </section>;
}
