'use client';
import {useState} from 'react';
import Link from 'next/link';
import {ArrowUpRight, ClipboardList} from 'lucide-react';
import {useData} from './core';
import './pending-work.css';

type WorkItem={id:string;kind:string;title:string;date:string|null;href:string;employee:string|null;responsibility:string};

export function PendingWork(){
  const query=useData('operations/pending',true,30000);
  const [filter,setFilter]=useState('All');
  const items:WorkItem[]=query.data?.items??[];
  const kinds=['All',...new Set(items.map(item=>item.kind))];
  const active=kinds.includes(filter)?filter:'All';
  const visible=active==='All'?items:items.filter(item=>item.kind===active);
  return <section className="ov-panel pending-work" aria-labelledby="pending-work-title">
    <header><ClipboardList size={20} aria-hidden="true"/><h2 id="pending-work-title">Pending work</h2></header>
    {!!items.length&&<div className="pending-work-filters" aria-label="Pending work category">
      {kinds.map(kind=><button key={kind} type="button" aria-pressed={kind===active} onClick={()=>setFilter(kind)}>{kind}</button>)}
    </div>}
    {query.isLoading?<p role="status">Loading pending work…</p>:query.isError&&!query.data?<p role="status">Pending work is temporarily unavailable.</p>:!visible.length?<p>No pending work.</p>:
      <ul>{visible.map(item=><li key={item.id}>
        <Link href={item.href}>
          <div><strong>{item.title}</strong><small>{[item.employee,item.kind].filter(Boolean).join(' · ')}</small></div>
          <div className="pending-work-owner"><span>{item.responsibility}</span>{item.date&&<time dateTime={item.date.slice(0,10)}>{new Intl.DateTimeFormat('en-IN',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(item.date))}</time>}</div>
          <ArrowUpRight size={16} aria-hidden="true"/>
        </Link>
      </li>)}</ul>}
  </section>;
}
