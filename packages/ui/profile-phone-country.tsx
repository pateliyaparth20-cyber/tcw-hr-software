'use client';
import React,{useState} from 'react';
import {createPortal} from 'react-dom';
import {ChevronDown,Check,Globe2,Search} from 'lucide-react';
import * as flags from 'country-flag-icons/react/3x2';
import {getCountries,getCountryCallingCode,isPossiblePhoneNumber,parsePhoneNumberFromString,type CountryCode} from 'libphonenumber-js';
import {Modal} from './core';

export type ProfilePhone={country:CountryCode|undefined;dial:string;local:string};
const names=new Intl.DisplayNames(['en'],{type:'region'});
const list=getCountries().map(country=>({country,name:names.of(country)??country,dial:getCountryCallingCode(country)})).sort((a,b)=>a.country==='IN'?-1:b.country==='IN'?1:a.name.localeCompare(b.name,'en'));
const digits=(value:string)=>value.replace(/[^0-9]/g,'');
const flagFor=(country:CountryCode|undefined)=>country?(flags as Record<string,React.ComponentType<React.SVGProps<SVGSVGElement>>>)[country]:undefined;
const preferred:Record<string,CountryCode>={'1':'US','7':'RU','44':'GB','61':'AU','47':'NO'};

export function splitProfilePhone(value:string):ProfilePhone{
 const raw=value.trim();
 if(raw.startsWith('+')){
  const international='+'+digits(raw);
  const parsed=parsePhoneNumberFromString(international,{extract:false});
  if(parsed){
   const dial=parsed.countryCallingCode;
   return {country:parsed.country??preferred[dial]??list.find(item=>item.dial===dial)?.country,dial,local:parsed.nationalNumber};
  }
  const best=list.filter(item=>international.startsWith('+'+item.dial)).sort((a,b)=>b.dial.length-a.dial.length)[0];
  if(best)return {country:preferred[best.dial]??best.country,dial:best.dial,local:international.slice(best.dial.length+1)};
 }
 return {country:'IN',dial:'91',local:digits(raw)};
}

export function profilePhoneTarget(phone:ProfilePhone){
 const local=digits(phone.local);
 if(!local)return '';
 const parsed=phone.country?parsePhoneNumberFromString(local,{defaultCountry:phone.country,extract:false}):undefined;
 if(parsed?.countryCallingCode===phone.dial&&parsed.isPossible())return parsed.number;
 return '+'+phone.dial+local;
}
export function isProfilePhonePossible(value:string){return /^\+[1-9]\d{7,14}$/.test(value)&&isPossiblePhoneNumber(value)}

export function ProfileCountryCode({phone,onSelect,disabled}:{phone:ProfilePhone;onSelect:(country:CountryCode,dial:string)=>void;disabled?:boolean}){
 const [open,setOpen]=useState(false),[query,setQuery]=useState('');
 const CountryFlag=flagFor(phone.country),name=phone.country?names.of(phone.country):'International dialing code';
 const search=query.trim().toLowerCase();
 const visible=list.filter(item=>!search||item.name.toLowerCase().includes(search)||item.country.toLowerCase().includes(search)||('+'+item.dial).includes(search));
 function close(){setOpen(false);setQuery('')}
 return <>
  <button type="button" className="profile-country-trigger" disabled={disabled} aria-label={`Country code: ${name} +${phone.dial}`} title="Choose country code" aria-haspopup="dialog" aria-expanded={open} onClick={()=>setOpen(true)}>
   {CountryFlag?<CountryFlag aria-hidden="true"/>:<Globe2 size={17} aria-hidden="true"/>}<span>+{phone.dial}</span><ChevronDown size={13} aria-hidden="true"/>
  </button>
  {open&&createPortal(<Modal title="Choose country code" onClose={close} className="profile-country-dialog">
   <div className="profile-country-picker">
    <label className="profile-country-search"><Search size={18} aria-hidden="true"/><input autoFocus aria-label="Search countries or dialing codes" autoComplete="off" placeholder="Search country or code" value={query} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')e.preventDefault()}}/></label>
    {visible.length?<ul className="profile-country-list">{visible.map(item=>{const Flag=flagFor(item.country);return <li key={item.country}><button type="button" aria-label={`${item.name} +${item.dial}`} aria-pressed={item.country===phone.country} onClick={()=>{onSelect(item.country,item.dial);close()}}>
     {Flag?<Flag aria-hidden="true"/>:<Globe2 size={18} aria-hidden="true"/>}<span>{item.name}</span><strong>+{item.dial}</strong>{item.country===phone.country&&<Check size={15} aria-hidden="true"/>}
    </button></li>})}</ul>:<p role="status">No matching countries.</p>}
   </div>
  </Modal>,document.body)}
 </>;
}
