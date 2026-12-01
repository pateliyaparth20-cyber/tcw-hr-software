'use client';
import {useCallback,useEffect,useState} from 'react';
import {CloudSun,CloudRain,Cloud,Sun,RefreshCw} from 'lucide-react';
import {useApp,useData} from './core';

type DeviceLocation={status:'pending'}|{status:'current';latitude:number;longitude:number}|{status:'company'};
export function ClockWeather(){
 const {session,can}=useApp(),deviceWeather=session.user.role.scope==='EMPLOYEE';
 const [location,setLocation]=useState<DeviceLocation>({status:deviceWeather?'pending':'company'}),[now,setNow]=useState<Date|null>(null);
 const locate=useCallback(()=>{
  if(!deviceWeather||!navigator.geolocation){setLocation({status:'company'});return}
  setLocation({status:'pending'});
  navigator.geolocation.getCurrentPosition(
   point=>setLocation({status:'current',latitude:point.coords.latitude,longitude:point.coords.longitude}),
   ()=>setLocation({status:'company'}),
   {enableHighAccuracy:false,maximumAge:5*60*1000,timeout:10000}
  );
 },[deviceWeather]);
 useEffect(()=>{if(deviceWeather)locate();else setLocation({status:'company'})},[deviceWeather,locate]);
 useEffect(()=>{setNow(new Date());const timer=setInterval(()=>setNow(new Date()),1000);return()=>clearInterval(timer)},[]);
 const weatherPath=location.status==='current'?`weather?latitude=${location.latitude.toFixed(3)}&longitude=${location.longitude.toFixed(3)}`:'weather';
 const q=useData(weatherPath,can('dashboard')&&location.status!=='pending',15*60000),weather=q.data as any,available=weather?.status==='AVAILABLE';
 const deviceZone=typeof Intl!=='undefined'?Intl.DateTimeFormat().resolvedOptions().timeZone:'';
 const zone=(location.status==='current'&&deviceZone)||weather?.timezone||session.company?.timezone||'Asia/Kolkata';
 const format=(options:Intl.DateTimeFormatOptions)=>now?.toLocaleString('en-IN',{timeZone:zone,...options})??'—';
 const Icon=/rain|drizzle|shower|thunder/i.test(weather?.condition??'')?CloudRain:/clear|sunny/i.test(weather?.condition??'')?Sun:/overcast|cloudy/i.test(weather?.condition??'')?Cloud:CloudSun;
 const fromDevice=weather?.locationSource==='DEVICE'||(location.status==='current'&&weather?.locationSource!=='COMPANY');
 function refresh(){if(deviceWeather)locate();else void q.refetch()}
 return <div className="clock-weather"><div className="workspace-clock"><time dateTime={now?.toISOString()}><strong>{format({hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:true})}</strong><span>{format({weekday:'short',day:'2-digit',month:'short',year:'numeric'})}</span></time><small>{zone==='Asia/Kolkata'?'IST':zone}</small></div><div className="workspace-weather" aria-label={fromDevice?'Weather at your current location':'Company location weather'}>{location.status==='pending'?<><CloudSun size={24}/><span>Finding your location…</span></>:available?<><div className="weather-value"><Icon size={24}/><strong>{Math.round(weather.temperature)}°C</strong></div><span>{weather.city}{weather.country?', '+weather.country:''}</span><small>{weather.condition}</small><small>{weather.humidity!==null?`Humidity ${weather.humidity}%`:''}{weather.windKmph!==null?` · Wind ${weather.windKmph} km/h`:''}</small><small>{weather.stale?'Last known weather · ':''}Updated {new Date(weather.fetchedAt).toLocaleTimeString('en-IN',{timeZone:zone,hour:'2-digit',minute:'2-digit'})} · {fromDevice?'Current location':'Company city'}</small><button type="button" onClick={refresh} disabled={q.isFetching} aria-label="Refresh location weather"><RefreshCw size={13} className={q.isFetching?'spin':''}/>Refresh</button></>:weather?.status==='LOCATION_REQUIRED'?<><CloudSun size={24}/><span>Weather needs a location</span><small>{deviceWeather?'Allow phone location or ask HR to set a company city.':'Set a company city to show local weather.'}</small><button type="button" onClick={refresh} aria-label="Retry location weather"><RefreshCw size={13}/>Retry</button></>:<><CloudSun size={24}/><span>{q.isLoading?'Loading weather…':'Weather unavailable'}</span><button type="button" onClick={refresh} disabled={q.isFetching} aria-label="Refresh weather"><RefreshCw size={13} className={q.isFetching?'spin':''}/>Refresh</button></>}</div></div>;
}
