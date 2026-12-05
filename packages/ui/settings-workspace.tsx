'use client';
import React,{createContext,useContext,useEffect,useState} from 'react';
import {Settings2,Wallet,Image,LoaderCircle,CreditCard,ChevronRight,MessageSquare} from 'lucide-react';
import './settings-workspace.css';
const platformLinks=[{id:'razorpay-gateway',label:'Payment gateway',icon:CreditCard},{id:'manual-upi',label:'Receiving account & tax',icon:Wallet},{id:'whatsapp',label:'WhatsApp Business',icon:MessageSquare},{id:'cloud-storage',label:'Cloud Drive',icon:Wallet},{id:'default-branding',label:'Default logo',icon:Image},{id:'loading-appearance',label:'Loading appearance',icon:LoaderCircle}];
const WizardContext=createContext<{setSaving:(value:boolean)=>void}|null>(null);
export const useSettingsWizard=()=>useContext(WizardContext);
export function SettingsWorkspace({platform=false,children}:{platform?:boolean;children:React.ReactNode}){
 const [active,setActive]=useState(platformLinks[0].id),[saving,setSaving]=useState(false);
 useEffect(()=>{if(!platform)return;const update=()=>{const hash=window.location.hash.slice(1);setActive(platformLinks.some(l=>l.id===hash)?hash:platformLinks[0].id)};update();window.addEventListener('hashchange',update);return()=>window.removeEventListener('hashchange',update)},[platform]);
 return <WizardContext.Provider value={platform?null:{setSaving}}><div className={'settings-redesign '+(platform?'settings-platform payment-workspace':'settings-company')}><header className="sw-heading"><div><span>WORKSPACE PREFERENCES</span><h1>Settings</h1></div><span className="sw-heading-badge"><Settings2 size={15}/>{platform?'Platform workspace':'Company workspace'}</span></header><div className="sw-layout">{platform&&<aside className="sw-navigation"><span className="sw-nav-label">PLATFORM SETTINGS</span><nav aria-label="Settings sections">{platformLinks.map(({id,label,icon:Icon})=><a key={id} href={'#'+id} className={active===id?'active':''} aria-current={active===id?'location':undefined} onClick={()=>setActive(id)}><Icon size={17}/><span>{label}</span><ChevronRight size={13}/></a>)}</nav></aside>}<div className="sw-content">{children}{!platform&&<footer className="sw-save-controls"><span>Review your changes, then save.</span><button type="submit" form="company-settings-form" disabled={saving}>{saving?'Saving…':'Save changes'}</button></footer>}</div></div></div></WizardContext.Provider>;
}
