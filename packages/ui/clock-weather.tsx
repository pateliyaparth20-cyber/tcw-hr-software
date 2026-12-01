'use client';
import {useCallback,useEffect,useState} from 'react';
import {CloudSun,CloudRain,Cloud,Sun,RefreshCw} from 'lucide-react';
import {useApp,useData} from './core';

type DeviceLocation=
 | {status:'pending'}
 | {status:'current';latitude:number;longitude:number}
 | {status:'company'}
 | {status:'denied'}
 | {status:'unsupported'}
 | {status:'unavailable'};

export function ClockWeather(){
 const {session,can}=useApp();
 // Employee role is stored directly on user.role (not user.role.scope).
 const deviceWeather=session.user.role==='EMPLOYEE';
 const [location,setLocation]=useState<DeviceLocation>({status:deviceWeather?'pending':'company'});
 const [now,setNow]=useState<Date|null>(null);

 const locate=useCallback(()=>{
  if(!deviceWeather){setLocation({status:'company'});return}
  if(typeof navigator==='undefined'||!navigator.geolocation){setLocation({status:'unsupported'});return}
  setLocation({status:'pending'});
  navigator.geolocation.getCurrentPosition(
   point=>setLocation({status:'current',latitude:point.coords.latitude,longitude:point.coords.longitude}),
   error=>setLocation(error.code===1?{status:'denied'}:{status:'unavailable'}),
   {enableHighAccuracy:false,maximumAge:5*60*1000,timeout:12000}
  );
 },[deviceWeather]);

 useEffect(()=>{if(deviceWeather)locate();else setLocation({status:'company'})},[deviceWeather,locate]);
 useEffect(()=>{setNow(new Date());const timer=setInterval(()=>setNow(new Date()),1000);return()=>clearInterval(timer)},[]);

 const weatherPath=location.status==='current'
  ?`weather?latitude=${location.latitude.toFixed(3)}&longitude=${location.longitude.toFixed(3)}`
  :'weather';
 const q=useData(weatherPath,can('dashboard')&&location.status!=='pending',15*60000);
 const weather=q.data as any,available=weather?.status==='AVAILABLE';
 const deviceZone=typeof Intl!=='undefined'?Intl.DateTimeFormat().resolvedOptions().timeZone:'';
 // Use the phone's own zone for the clock even when weather falls back to the company city.
 const zone=deviceZone||weather?.timezone||session.company?.timezone||'Asia/Kolkata';
 const format=(options:Intl.DateTimeFormatOptions)=>now?.toLocaleString('en-IN',{timeZone:zone,...options})??'—';
 const Icon=/rain|drizzle|shower|thunder/i.test(weather?.condition??'')?CloudRain:/clear|sunny/i.test(weather?.condition??'')?Sun:/overcast|cloudy/i.test(weather?.condition??'')?Cloud:CloudSun;
 const fromDevice=weather?.locationSource==='DEVICE';
 const locationMessage=location.status==='denied'
  ?'Location permission is blocked. Allow Location for this site in your phone browser settings, then retry.'
  :location.status==='unsupported'
   ?'This browser cannot access location. Allow Location in Chrome or open the employee portal in Chrome.'
   :location.status==='unavailable'
    ?'Could not get your phone location. Turn on GPS and retry.'
    :'';

 function refresh(){if(deviceWeather)locate();else void q.refetch()}

 return <div className="clock-weather">
  <div className="workspace-clock">
   <time dateTime={now?.toISOString()}>
    <strong>{format({hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:true})}</strong>
    <span>{format({weekday:'short',day:'2-digit',month:'short',year:'numeric'})}</span>
   </time>
   <small>{(zone==='Asia/Kolkata'||zone==='Asia/Calcutta')?'IST':zone}</small>
  </div>
  <div className="workspace-weather" aria-label={fromDevice?'Weather at your current location':'Company location weather'}>
   {location.status==='pending'?<>
    <CloudSun size={24}/><span>Requesting phone location…</span><small>Allow location access to show nearby weather.</small>
   </>:available?<>
    <div className="weather-value"><Icon size={24}/><strong>{Math.round(weather.temperature)}°C</strong></div>
    <span>{weather.city}{weather.country?', '+weather.country:''}</span>
    <small>{weather.condition}</small>
    <small>{weather.humidity!==null?`Humidity ${weather.humidity}%`:''}{weather.windKmph!==null?` · Wind ${weather.windKmph} km/h`:''}</small>
    <small>{weather.stale?'Last known weather · ':''}Updated {new Date(weather.fetchedAt).toLocaleTimeString('en-IN',{timeZone:zone,hour:'2-digit',minute:'2-digit'})} · {fromDevice?'Current location':'Company city'}</small>
    {locationMessage&&<small role="status">{locationMessage}</small>}
    <button type="button" onClick={refresh} disabled={q.isFetching} aria-label={deviceWeather?'Retry phone location and refresh weather':'Refresh weather'}><RefreshCw size={13} className={q.isFetching?'spin':''}/>{deviceWeather&&location.status!=='current'?'Use my location':'Refresh'}</button>
   </>:weather?.status==='LOCATION_REQUIRED'?<>
    <CloudSun size={24}/><span>{deviceWeather?'Location needed for weather':'Weather needs a location'}</span>
    <small>{locationMessage|| (deviceWeather?'Allow phone location to see nearby weather.':'Set a company city to show local weather.')}</small>
    <button type="button" onClick={refresh} aria-label="Retry location weather"><RefreshCw size={13}/>Allow location / retry</button>
   </>:<>
    <CloudSun size={24}/><span>{q.isLoading?'Loading weather…':'Weather unavailable'}</span>
    <small>{locationMessage}</small>
    <button type="button" onClick={refresh} disabled={q.isFetching} aria-label="Refresh weather"><RefreshCw size={13} className={q.isFetching?'spin':''}/>{deviceWeather?'Retry location':'Refresh'}</button>
   </>}
  </div>
 </div>;
}
