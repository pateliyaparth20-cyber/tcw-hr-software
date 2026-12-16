'use client';
import React,{useEffect,useMemo,useState} from 'react';
import {Globe2} from 'lucide-react';
import {browserHrLanguages,defaultHrLocale,hrLanguages,hrLocaleKey,hrRegions,readHrLocale,resolveHrLocale,type HrSettings} from './hr-login-locale';
import {DISPLAY_CURRENCY_KEY} from './payroll-display-fx-model';
import './hr-regional-settings.css';

const CHANGE='tcw:hr:market-preference-changed';
const currencies=[...new Set(Object.values(hrRegions).flatMap(([,codes])=>codes.split(', ')))].sort();
const copy={
 en:['Regional Preferences','Display Currency','Saved On This Browser','This changes how amounts are shown. Official charges, payslips and payments keep their original currency.','Could Not Save On This Browser'],
 gu:['પ્રાદેશિક પસંદગીઓ','દેખાવનું ચલણ','આ બ્રાઉઝરમાં સાચવ્યું','આ ફક્ત રકમ દેખાડવાની રીત બદલે છે. અસલ ચાર્જ, પગારપત્રક અને ચુકવણીનું ચલણ બદલાતું નથી.','આ બ્રાઉઝરમાં સાચવી શકાયું નથી'],
 hi:['क्षेत्रीय प्राथमिकताएँ','प्रदर्शन मुद्रा','इस ब्राउज़र में सहेजा गया','इससे केवल राशि दिखाने का तरीका बदलता है। वास्तविक शुल्क, वेतन पर्ची और भुगतान की मुद्रा नहीं बदलती।','इस ब्राउज़र में सहेजा नहीं जा सका'],
 fr:['Préférences régionales','Devise d’affichage','Enregistré sur ce navigateur','Seul l’affichage change. Les frais, les bulletins de paie et les paiements conservent leur devise.','Impossible d’enregistrer sur ce navigateur'],
 de:['Regionale Einstellungen','Anzeigewährung','In diesem Browser gespeichert','Nur die Anzeige ändert sich. Gebühren, Gehaltsabrechnungen und Zahlungen behalten ihre ursprüngliche Währung.','Speichern in diesem Browser nicht möglich'],
 es:['Preferencias regionales','Moneda de visualización','Guardado en este navegador','Solo cambia la presentación. Los cargos, recibos de nómina y pagos conservan su moneda original.','No se pudo guardar en este navegador'],
 pt:['Preferências regionais','Moeda de exibição','Salvo neste navegador','Apenas a exibição muda. Cobranças, contracheques e pagamentos mantêm a moeda original.','Não foi possível salvar neste navegador'],
 ar:['التفضيلات الإقليمية','عملة العرض','تم الحفظ في هذا المتصفح','يتغير العرض فقط. تحتفظ الرسوم وكشوف الرواتب والمدفوعات بعملتها الأصلية.','تعذر الحفظ في هذا المتصفح'],
 ja:['地域設定','表示通貨','このブラウザーに保存済み','金額の表示だけが変わります。請求、給与明細、支払いの通貨は変わりません。','このブラウザーに保存できませんでした']
} as const;

export function HrRegionalSettings(){
 const [prefs,setPrefs]=useState<HrSettings>(defaultHrLocale),[tags,setTags]=useState<string[]>([]),[currency,setCurrency]=useState(''),[status,setStatus]=useState<'saved'|'error'|''>('');
 useEffect(()=>{
  const sync=()=>{
   setPrefs(readHrLocale());setTags(browserHrLanguages());
   try{const saved=window.localStorage.getItem(DISPLAY_CURRENCY_KEY)??'';setCurrency(currencies.includes(saved)?saved:'')}catch{setCurrency('')}
  };
  sync();window.addEventListener('storage',sync);window.addEventListener(CHANGE,sync);
  return()=>{window.removeEventListener('storage',sync);window.removeEventListener(CHANGE,sync)};
 },[]);
 const selected=useMemo(()=>resolveHrLocale(prefs,tags),[prefs,tags]);
 const [title,currencyLabel,saved,notice,failed]=copy[selected.language];
 const regionNames=useMemo(()=>typeof Intl.DisplayNames==='function'?new Intl.DisplayNames([selected.language],{type:'region'}):null,[selected.language]);
 const currencyNames=useMemo(()=>typeof Intl.DisplayNames==='function'?new Intl.DisplayNames([selected.language],{type:'currency'}):null,[selected.language]);
 const regionOptions=useMemo(()=>Object.keys(hrRegions).map(code=>({code,name:regionNames?.of(code)??code})).sort((a,b)=>a.name.localeCompare(b.name,selected.language)),[regionNames,selected.language]);
 const autoCurrency=selected.currency.split(', ')[0];
 const saveLocale=(next:HrSettings)=>{
  try{window.localStorage.setItem(hrLocaleKey,JSON.stringify(next));window.dispatchEvent(new Event(CHANGE));setStatus('saved')}
  catch{setStatus('error')}
 };
 const saveCurrency=(next:string)=>{
  if(next&&!currencies.includes(next))return;
  try{if(next)window.localStorage.setItem(DISPLAY_CURRENCY_KEY,next);else window.localStorage.removeItem(DISPLAY_CURRENCY_KEY);window.dispatchEvent(new Event(CHANGE));setStatus('saved')}
  catch{setStatus('error')}
 };
 return <section id="regional-preferences" className="sw-section hr-regional-settings" aria-labelledby="hr-regional-title" lang={selected.language} dir={selected.language==='ar'?'rtl':undefined} data-ui-verbatim="true">
  <header><span aria-hidden="true"><Globe2 size={21}/></span><h2 id="hr-regional-title">{title}</h2></header>
  <div className="hr-regional-grid">
   <label>{selected.text.language}<select name="regionalLanguage" value={prefs.language} onChange={e=>saveLocale({...prefs,language:e.target.value as HrSettings['language']})}><option value="">{selected.text.automatic} · {hrLanguages[selected.language]}</option>{Object.entries(hrLanguages).map(([code,name])=><option key={code} value={code} lang={code}>{name}</option>)}</select></label>
   <label>{selected.text.region}<select name="regionalCountry" value={prefs.region} onChange={e=>saveLocale({...prefs,region:e.target.value})}><option value="">{selected.text.automatic}{selected.region&&!prefs.region?' · '+(regionNames?.of(selected.region)??selected.region):''}</option>{regionOptions.map(({code,name})=><option key={code} value={code}>{name}</option>)}</select></label>
   <label>{currencyLabel}<select name="regionalCurrency" value={currency} onChange={e=>saveCurrency(e.target.value)}><option value="">{selected.text.automatic}{autoCurrency?' · '+autoCurrency:''}</option>{currencies.map(code=><option key={code} value={code}>{code} · {currencyNames?.of(code)??code}</option>)}</select></label>
  </div>
  <p>{notice}</p>
  {status&&<small role={status==='error'?'alert':'status'}>{status==='error'?failed:saved}</small>}
 </section>;
}
