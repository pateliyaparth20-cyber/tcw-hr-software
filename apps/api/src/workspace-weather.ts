import type {Database} from '../../../packages/database';
import {requirePermission,type Context} from './context';
type Weather={status:'AVAILABLE';city:string;country:string;temperature:number;feelsLike:number|null;humidity:number|null;windKmph:number|null;condition:string;code:string;fetchedAt:string;source:string;stale?:boolean};
type Entry={data?:Weather;retryAt:number;expiresAt:number};
const cache=new Map<string,Entry>(),pending=new Map<string,Promise<any>>();
function numeric(value:unknown,min:number,max:number){if(value===null||value===undefined||String(value).trim()==='')return null;const n=Number(value);return Number.isFinite(n)&&n>=min&&n<=max?n:null}
export function parseWeather(body:any,city:string,country:string,now=Date.now()):Weather|null{
 const c=(body?.current_condition??body?.data?.current_condition)?.[0],temperature=numeric(c?.temp_C,-100,65);if(!c||temperature===null)return null;
 const nearest=(body?.nearest_area??body?.data?.nearest_area)?.[0],nearestCity=String(nearest?.area?.[0]?.value??'').trim(),nearestCountry=String(nearest?.country?.[0]?.value??'').trim();
 return {status:'AVAILABLE',city:nearestCity||city,country:nearestCountry||country,temperature,feelsLike:numeric(c.FeelsLikeC,-110,75),humidity:numeric(c.humidity,0,100),windKmph:numeric(c.windspeedKmph,0,500),condition:String(c.weatherDesc?.[0]?.value??'Current conditions').slice(0,100),code:String(c.weatherCode??''),fetchedAt:new Date(now).toISOString(),source:'https://wttr.in'};
}

type Place={city:string;country:string};
const placeCache=new Map<string,{place:Place|null;expiresAt:number}>();
let geocodeQueue:Promise<void>=Promise.resolve(),lastGeocodeAt=0;
async function reversePlace(latitude:number,longitude:number,fetcher:typeof fetch=fetch):Promise<Place|null>{
 const lat=Number(latitude.toFixed(2)),lon=Number(longitude.toFixed(2)),key=lat.toFixed(2)+','+lon.toFixed(2),cached=placeCache.get(key);
 if(cached&&cached.expiresAt>Date.now())return cached.place;
 const previous=geocodeQueue;let release!:()=>void;geocodeQueue=new Promise<void>(resolve=>{release=resolve});await previous;
 try{
  const hit=placeCache.get(key);if(hit&&hit.expiresAt>Date.now())return hit.place;
  const delay=Math.max(0,1000-(Date.now()-lastGeocodeAt));if(delay)await new Promise(resolve=>setTimeout(resolve,delay));
  lastGeocodeAt=Date.now();
    const root=(process.env.NOMINATIM_BASE_URL||'https://nominatim.openstreetmap.org').replace(/\/+$/g,'');
  const url=new URL(root+'/reverse');url.searchParams.set('lat',String(lat));url.searchParams.set('lon',String(lon));url.searchParams.set('format','jsonv2');url.searchParams.set('zoom','10');url.searchParams.set('addressdetails','1');url.searchParams.set('accept-language','en');
  const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),4000);
  try{
   const response=await fetcher(url.toString(),{signal:controller.signal,headers:{Accept:'application/json','User-Agent':'TCW-Employee-Weather/1.0 (https://techcyberwarrior.in)'}});
   if(!response.ok)return null;
   const body:any=await response.json(),address=body?.address??{},city=String(address.city??address.town??address.village??address.municipality??address.county??address.state_district??address.state??'').trim(),country=String(address.country??'').trim(),place=city?{city:city.slice(0,120),country:country.slice(0,80)}:null;
   placeCache.set(key,{place,expiresAt:Date.now()+7*24*60*60*1000});return place;
  }finally{clearTimeout(timeout)}
 }catch{return null}finally{release()}
}
function meteoCondition(code:number){
 const descriptions:Record<number,string>={0:'Clear sky',1:'Mainly clear',2:'Partly cloudy',3:'Overcast',45:'Fog',48:'Rime fog',51:'Light drizzle',53:'Drizzle',55:'Dense drizzle',56:'Freezing drizzle',57:'Dense freezing drizzle',61:'Light rain',63:'Rain',65:'Heavy rain',66:'Freezing rain',67:'Heavy freezing rain',71:'Light snow',73:'Snow',75:'Heavy snow',77:'Snow grains',80:'Light rain showers',81:'Rain showers',82:'Heavy rain showers',85:'Snow showers',86:'Heavy snow showers',95:'Thunderstorm',96:'Thunderstorm with hail',99:'Heavy thunderstorm with hail'};
 return descriptions[code]??'Current conditions';
}
async function coordinateWeather(latitude:number,longitude:number,fetcher:typeof fetch=fetch,now=Date.now()){
 const location=`${latitude.toFixed(3)},${longitude.toFixed(3)}`,key='open-meteo:'+location,stored=cache.get(key);
 if(stored&&stored.expiresAt>now&&stored.data)return stored.data;
 if(stored&&stored.retryAt>now)return stored.data?{...stored.data,stale:true}:{status:'UNAVAILABLE',city:'Current location',country:''};
 if(pending.has(key))return pending.get(key);
 const work=(async()=>{const controller=new AbortController();let timer:ReturnType<typeof setTimeout>|undefined;
  try{
   const url=new URL('https://api.open-meteo.com/v1/forecast');
   url.searchParams.set('latitude',String(latitude));url.searchParams.set('longitude',String(longitude));
   url.searchParams.set('current','temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m');
   url.searchParams.set('timezone','auto');
   const deadline=new Promise<never>((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Error('Weather timeout'))},8000)});
   const body=await Promise.race([(async()=>{const response=await fetcher(url.toString(),{signal:controller.signal,headers:{Accept:'application/json'}});if(!response.ok)throw Error('Weather unavailable');return response.json()})(),deadline]);
   const current=body?.current,temperature=numeric(current?.temperature_2m,-100,65),code=numeric(current?.weather_code,0,99);const place=await reversePlace(latitude,longitude,fetcher);
   if(!current||temperature===null||code===null)throw Error('Invalid location weather response');
   const data:Weather={status:'AVAILABLE',city:place?.city??'Current location',country:place?.country??'',temperature,feelsLike:numeric(current.apparent_temperature,-110,75),humidity:numeric(current.relative_humidity_2m,0,100),windKmph:numeric(current.wind_speed_10m,0,500),condition:meteoCondition(code),code:String(code),fetchedAt:new Date(now).toISOString(),source:'https://open-meteo.com'};
   cache.set(key,{data,expiresAt:now+15*60000,retryAt:0});return data;
  }catch{
   const data=stored?.data&&Date.parse(stored.data.fetchedAt)>now-60*60000?stored.data:undefined;
   cache.set(key,{data,expiresAt:0,retryAt:now+60000});
   return data?{...data,stale:true}:{status:'UNAVAILABLE',city:'Current location',country:''};
  }finally{if(timer)clearTimeout(timer);pending.delete(key)}
 })();
 pending.set(key,work);return work;
}

export async function cityWeather(city:string,country:string,fetcher:typeof fetch=fetch,now=Date.now()){
 const location=[city,country].filter(Boolean).join(', '),key=location.toLowerCase(),stored=cache.get(key);
 if(stored&&stored.expiresAt>now&&stored.data)return stored.data;
 if(stored&&stored.retryAt>now)return stored.data?{...stored.data,stale:true}:{status:'UNAVAILABLE',city,country};
 if(pending.has(key))return pending.get(key);
 const work=(async()=>{const controller=new AbortController();let timer:ReturnType<typeof setTimeout>|undefined;
  try{const deadline=new Promise<never>((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Error('Weather timeout'))},8000)});
   const body=await Promise.race([(async()=>{const r=await fetcher('https://wttr.in/'+encodeURIComponent(location)+'?format=j2',{signal:controller.signal,headers:{Accept:'application/json','User-Agent':'TCW-HR-Weather/1.0'}});if(!r.ok)throw Error('Weather unavailable');return r.json()})(),deadline]);
   const data=parseWeather(body,city,country,now);if(!data)throw Error('Invalid weather response');cache.set(key,{data,expiresAt:now+15*60000,retryAt:0});return data;
  }catch{const data=stored?.data&&Date.parse(stored.data.fetchedAt)>now-60*60000?stored.data:undefined;cache.set(key,{data,expiresAt:0,retryAt:now+60000});return data?{...data,stale:true}:{status:'UNAVAILABLE',city,country};}
  finally{if(timer)clearTimeout(timer);pending.delete(key);while(cache.size>100)cache.delete(cache.keys().next().value!)}
 })();pending.set(key,work);return work;
}
export async function workspaceWeather(db:Database,ctx:Context,query?:{latitude?:unknown;longitude?:unknown}){
 requirePermission(ctx,'dashboard','VIEW');let profile:any={},timezone='Asia/Kolkata';
 if(ctx.user.role.scope==='PLATFORM'){const row=await db.platformSetting.findUnique({where:{key:'platform-profile'}});profile=row?.value??{}}
 else{const company=await db.tenant.findUnique({where:{id:ctx.tenantId!},select:{profile:true,timezone:true}});profile=company?.profile??{};timezone=company?.timezone||timezone}
 const city=String(profile.city??'').trim().slice(0,120),country=String(profile.country??'').trim().slice(0,80);
 const latitude=numeric(query?.latitude,-90,90),longitude=numeric(query?.longitude,-180,180);
 if(latitude!==null&&longitude!==null){const local=await coordinateWeather(latitude,longitude);if(local.status==='AVAILABLE')return {...local,timezone,locationSource:'DEVICE'};if(city&&!/[@/\\\u0000-\u001f]/.test(city+country)){const fallback=await cityWeather(city,country);if(fallback.status==='AVAILABLE')return {...fallback,timezone,locationSource:'COMPANY',locationFallback:true}}return {...local,timezone,locationSource:'DEVICE'}}
 if(!city||/[@/\\\u0000-\u001f]/.test(city+country))return {status:'LOCATION_REQUIRED',timezone,city:'',country};
 return {...await cityWeather(city,country),timezone,locationSource:'COMPANY'};
}
