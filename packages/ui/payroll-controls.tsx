'use client';
import type {ComponentProps} from 'react';
import {Pencil,Trash2} from 'lucide-react';

const monthPattern=/^[1-9]\d{3}-(0[1-9]|1[0-2])$/;
export function payrollMonthLabel(value:string){
 return monthPattern.test(value)?new Intl.DateTimeFormat('en-IN',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(value+'-01T00:00:00Z')):'—';
}

export function PayrollMonthField({label,onChange,...input}:Omit<ComponentProps<'input'>,'type'|'onChange'> & {label:string;onChange:(month:string)=>void}){
 return <label className="field payroll-month-field"><span>{label}</span><input {...input} type="month" onChange={e=>{if(monthPattern.test(e.target.value))onChange(e.target.value)}}/></label>;
}

export function PayrollIconAction({kind,label,onClick}:{kind:'edit'|'delete';label:string;onClick:()=>void}){
 const Icon=kind==='edit'?Pencil:Trash2;
 return <button className={'payroll-icon-action '+kind} type="button" aria-label={label} title={label} onClick={onClick}><Icon size={17} aria-hidden="true"/></button>;
}

export function PayrollPerson({name,code}:{name:string;code?:string}){
 return <span className="payroll-person-label" data-ui-verbatim><strong>{name}</strong>{code&&<small>{code}</small>}</span>;
}
