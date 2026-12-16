'use client';
import React,{useEffect,useState} from 'react';
import Link from 'next/link';
import {Plus,PanelLeft} from 'lucide-react';
import './workspace-navigation.css';
import type {HrLanguage} from './hr-login-locale';
import {translateHrNav} from './hr-workspace-catalog';

type Item=readonly string[];
export function useNavigationAppearance(){
 const[hovered,setHovered]=useState(false);
 useEffect(()=>{try{localStorage.removeItem('tcw:nav-collapsed');localStorage.removeItem('tcw:nav-dark')}catch{}},[]);
 return {collapsed:true,hovered,setHovered};
}
export function NavigationDock({items,keys,page,icons,menuOpen,onMenu,onNavigate,onQuick,language='en'}:{language?:HrLanguage;items:ReadonlyArray<Item>;keys:string[];page:string;icons:Record<string,React.ElementType>;menuOpen:boolean;onMenu:()=>void;onNavigate:()=>void;onQuick:()=>void}){
 const tr=(key:string,label:string)=>translateHrNav(language,key,label);
 const slots=keys.map(key=>items.find(item=>item[0]===key)).filter((item):item is Item=>!!item).slice(0,3);
 const inMore=!slots.some(item=>item[0]===page);
 const link=(item:Item)=>{const Icon=icons[item[0]]??PanelLeft;return <Link key={item[0]} href={'/'+item[0]} className={'dock-link '+(page===item[0]?'active':'')} aria-current={page===item[0]?'page':undefined} onClick={onNavigate}><Icon size={22}/><span>{({dashboard:'Home',attendance:'Attendance',leave:'Time off',employees:'People'} as Record<string,string>)[item[0]]?tr(item[0]==='dashboard'?'home':item[0],({dashboard:'Home',attendance:'Attendance',leave:'Time off',employees:'People'} as Record<string,string>)[item[0]]):item[1]}</span></Link>};
 return <nav className="workspace-fab-dock" lang={language} data-ui-verbatim={language!=='en'?'true':undefined} aria-label={tr("shortcuts","Workspace shortcuts")}><div className="dock-side">{slots.slice(0,2).map(link)}</div><button type="button" className="dock-fab" aria-label={tr("quick","Open quick actions")} aria-haspopup="dialog" onClick={onQuick}><Plus size={30}/></button><div className="dock-side">{slots.slice(2).map(link)}<button type="button" className={'dock-link '+(menuOpen||inMore?'active':'')} data-current-section={inMore?'true':undefined} aria-label={menuOpen?tr('closeNav','Close menu'):tr('openNav','Open menu')} aria-expanded={menuOpen} onClick={onMenu}><PanelLeft size={22}/><span>{tr("more","More")}</span></button></div></nav>;
}
