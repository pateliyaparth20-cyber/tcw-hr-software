'use client';
import {useCallback,useEffect,useState} from 'react';
import {useQuery} from '@tanstack/react-query';
import {CloudSun,CloudRain,Cloud,Sun,RefreshCw} from 'lucide-react';
import {api,useApp,useData} from './core';

type DeviceLocation=
 | {status:'pending'}
 | {status:'current';latitude:number;longitude:number}
 | {status:'company'}
 | {status:'denied'}
 | {status:'unsupported'}
 | {status:'unavailable'};

function clockTime(value:Date|string,timezone:string){const parts=new Intl.DateTimeFormat('en-IN',{timeZone:timezone,hour:'2-digit',minute:'2-digit',hour12:true}).formatToParts(new Date(value)),hour=parts.find(p=>p.type==='hour')?.value??'—',minute=parts.find(p=>p.type==='minute')?.value??'—',period=(parts.find(p=>p.type==='dayPeriod')?.value??'').toUpperCase();return {time:`${hour}:${minute}`,period}}

function meteoCondition(code:number){
 const descriptions:Record<number,string>={0:'Clear sky',1:'Mainly clear',2:'Partly cloudy',3:'Overcast',45:'Fog',48:'Rime fog',51:'Light drizzle',53:'Drizzle',55:'Dense drizzle',56:'Freezing drizzle',57:'Dense freezing drizzle',61:'Light rain',63:'Rain',65:'Heavy rain',66:'Freezing rain',67:'Heavy freezing rain',71:'Light snow',73:'Snow',75:'Heavy snow',77:'Snow grains',80:'Light rain showers',81:'Rain showers',82:'Heavy rain showers',85:'Snow showers',86:'Heavy snow showers',95:'Thunderstorm',96:'Thunderstorm with hail',99:'Heavy thunderstorm with hail'};
 return descriptions[code]??'Current conditions';
}
async function fetchPhoneWeather(latitude:number,longitude:number){
 const url=new URL('https://api.open-meteo.com/v1/forecast');
 url.searchParams.set('latitude',String(latitude));url.searchParams.set('longitude',String(longitude));
 url.searchParams.set('current','temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m');
 url.searchParams.set('timezone','auto');
 const response=await fetch(url,{headers:{Accept:'application/json'},cache:'no-store'});
 if(!response.ok)throw Error(`Weather provider returned HTTP ${response.status}`);
 const body=await response.json(),current=body?.current;
 if(!current||!Number.isFinite(Number(current.temperature_2m))||!Number.isFinite(Number(current.weather_code)))throw Error('Weather provider returned incomplete data');
 const code=Number(current.weather_code);
 return {status:'AVAILABLE',city:'Current location',country:'',temperature:Number(current.temperature_2m),feelsLike:Number.isFinite(Number(current.apparent_temperature))?Number(current.apparent_temperature):null,humidity:Number.isFinite(Number(current.relative_humidity_2m))?Number(current.relative_humidity_2m):null,windKmph:Number.isFinite(Number(current.wind_speed_10m))?Number(current.wind_speed_10m):null,condition:meteoCondition(code),code:String(code),fetchedAt:new Date().toISOString(),source:'https://open-meteo.com',locationSource:'DEVICE'};
}

export function ClockWeather(){
 const {session,can}=useApp();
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

 const hasCoordinates=location.status==='current';
 const companyQ=useData('weather',can('dashboard')&&location.status!=='pending'&&!(deviceWeather&&hasCoordinates),15*60000);
 const latitude=hasCoordinates?location.latitude:0,longitude=hasCoordinates?location.longitude:0;
 const deviceQ=useQuery({queryKey:['employee-device-weather',latitude.toFixed(3),longitude.toFixed(3)],enabled:deviceWeather&&hasCoordinates&&can('dashboard'),refetchInterval:15*60000,refetchIntervalInBackground:false,refetchOnWindowFocus:true,queryFn:async()=>{
  try{const nearby=await api(`weather?latitude=${latitude.toFixed(3)}&longitude=${longitude.toFixed(3)}`);if(nearby?.status==='AVAILABLE')return nearby}catch{}
  try{return await fetchPhoneWeather(latitude,longitude)}
  catch{
   const fallback=await api(`weather?latitude=${latitude.toFixed(3)}&longitude=${longitude.toFixed(3)}`);
   if(fallback?.status==='AVAILABLE')return fallback;
   throw Error('Could not load local weather from the phone or server. Check your internet connection and retry.');
  }
 }});
 const q=deviceWeather&&hasCoordinates?deviceQ:companyQ;
 const weather=q.data as any,available=weather?.status==='AVAILABLE';
 const deviceZone=typeof Intl!=='undefined'?Intl.DateTimeFormat().resolvedOptions().timeZone:'';
 const zone=deviceZone||weather?.timezone||session.company?.timezone||'Asia/Kolkata';
 const format=(options:Intl.DateTimeFormatOptions)=>now?.toLocaleString('en-IN',{timeZone:zone,...options})??'—';
 const clock=now?clockTime(now,zone):{time:'—',period:''},updated=weather?.fetchedAt?clockTime(weather.fetchedAt,zone):null;
 const Icon=/rain|drizzle|shower|thunder/i.test(weather?.condition??'')?CloudRain:/clear|sunny/i.test(weather?.condition??'')?Sun:/overcast|cloudy/i.test(weather?.condition??'')?Cloud:CloudSun;
 const fromDevice=weather?.locationSource==='DEVICE';
 const locationMessage=location.status==='denied'
  ?'Location permission is blocked. Allow Location for this site in your phone browser settings, then retry.'
  :location.status==='unsupported'
   ?'This browser cannot access location. Allow Location in Chrome or open the employee portal in Chrome.'
   :location.status==='unavailable'
    ?'Could not get your phone location. Turn on GPS and retry.'
    :'';

 function refresh(){if(deviceWeather)locate();else void companyQ.refetch()}

 return <div className="clock-weather">
  <div className="workspace-clock">
   <time dateTime={now?.toISOString()}>
    <strong>{clock.time}</strong><span className="clock-period">{clock.period}</span>
   </time>
   <span className="workspace-clock-date">{format({weekday:'short',day:'2-digit',month:'short',year:'numeric'})}</span>
   <span className="workspace-clock-zone">{(zone==='Asia/Kolkata'||zone==='Asia/Calcutta')?'IST':zone}</span>
  </div>
  <div className="workspace-weather" aria-label={fromDevice?'Weather at your current location':'Company location weather'}>
   {location.status==='pending'?<>
    <CloudSun size={24}/><span>Requesting phone location…</span><small>Allow location access to show nearby weather.</small>
   </>:available?<>
    <div className="weather-value"><Icon size={24}/><strong>{Math.round(weather.temperature)}°C</strong></div>
    <span>{weather.city}{weather.country?', '+weather.country:''}</span>
    <small>{weather.condition}</small>
    <small>{weather.humidity!==null?`Humidity ${weather.humidity}%`:''}{weather.windKmph!==null?` · Wind ${weather.windKmph} km/h`:''}</small>
    <small>{weather.stale?'Last known data · ':''}Updated {updated?`${updated.time} ${updated.period}`:'—'}</small>
    {weather.source?.includes('open-meteo')?<small className="weather-source"><a href="https://open-meteo.com/en/license" target="_blank" rel="noreferrer">Weather data by Open-Meteo</a></small>:null}
    {locationMessage&&<small role="status">{locationMessage}</small>}
    <button type="button" onClick={refresh} disabled={q.isFetching} aria-label="Refresh location weather"><RefreshCw size={13} className={q.isFetching?'spin':''}/>{deviceWeather&&location.status!=='current'?'Use my location':'Refresh'}</button>
   </>:weather?.status==='LOCATION_REQUIRED'?<>
    <CloudSun size={24}/><span>{deviceWeather?'Location needed for weather':'Weather needs a location'}</span>
    <small>{locationMessage|| (deviceWeather?'Allow phone location to see nearby weather.':'Set a company city to show local weather.')}</small>
    <button type="button" onClick={refresh} aria-label="Retry location weather"><RefreshCw size={13}/>Allow location / retry</button>
   </>:<>
    <CloudSun size={24}/><span>{q.isLoading?'Loading weather…':'Weather unavailable'}</span>
    <small role={q.error?'alert':'status'}>{locationMessage|| (q.error instanceof Error?q.error.message:'Weather data could not be loaded yet.')}</small>
    <button type="button" onClick={refresh} disabled={q.isFetching} aria-label="Retry weather"><RefreshCw size={13} className={q.isFetching?'spin':''}/>{deviceWeather?'Retry location':'Refresh'}</button>
   </>}
  </div>
 </div>;
}
