'use client';

import React,{useEffect,useRef,useState} from 'react';
import {Camera,Check,Minus,Plus,Focus,RotateCcw,Trash2,Upload} from 'lucide-react';
import {Modal} from './core';
import {avatarInitials} from './avatar';
import './profile-photo-editor.css';

const size=512;
const minZoom=.5;
const background='#eee9f4';
const clamp=(value:number,min:number,max:number)=>Math.min(max,Math.max(min,value));
type Framing={zoom:number;x:number;y:number};
const initial:Framing={zoom:1,x:0,y:0};
function fillFrame(image:HTMLImageElement,logo=false):Framing{
 const {naturalWidth:w,naturalHeight:h}=image;
 // Fill the square and give portraits a modest top bias. No face detection is used.
 const cover=Math.hypot(w,h)/Math.min(w,h);
 if(logo)return {zoom:Math.ceil(cover*100)/100,x:0,y:0};
 return {zoom:Math.ceil(Math.max(1.9,cover*1.12)*100)/100,x:0,y:h>w*1.1?65:0};
}
const zoomLimit=(image:HTMLImageElement|null)=>image?Math.max(4,Math.ceil(fillFrame(image).zoom*1.6)):4;

function geometry(image:HTMLImageElement,zoom:number){
 // At 100%, the entire source fits inside the eventual circular avatar.
 const scale=size*zoom/Math.hypot(image.naturalWidth,image.naturalHeight);
 const width=image.naturalWidth*scale,height=image.naturalHeight*scale;
 return {width,height,rangeX:Math.abs(size-width)/2,rangeY:Math.abs(size-height)/2};
}
function draw(canvas:HTMLCanvasElement,image:HTMLImageElement,frame:Framing,logo=false){
 const ctx=canvas.getContext('2d');
 if(!ctx)return false;
 const {width,height,rangeX,rangeY}=geometry(image,frame.zoom);
 ctx.clearRect(0,0,size,size);
 if(!logo){ctx.fillStyle=background;ctx.fillRect(0,0,size,size);}
 ctx.imageSmoothingEnabled=true;
 ctx.imageSmoothingQuality='high';
 ctx.drawImage(image,(size-width)/2+rangeX*frame.x/100,(size-height)/2+rangeY*frame.y/100,width,height);
 return true;
}

export function ProfilePhotoEditor({value,name,onChange,notify,showPreview=true,pending=false,inputLabel='Choose profile photo',allowAdjustCurrent=true,compact=false,kind='photo'}:{value?:string|null;name:string;onChange:(value:string|null)=>void;notify:(message:string,error?:boolean)=>void;showPreview?:boolean;pending?:boolean;inputLabel?:string;allowAdjustCurrent?:boolean;compact?:boolean;kind?:'photo'|'company-logo'}){
 const logo=kind==='company-logo';
 const [photo,setPhoto]=useState<HTMLImageElement|null>(null),[frame,setFrame]=useState<Framing>(initial);
 const preview=useRef<HTMLCanvasElement>(null);
 const readSequence=useRef(0);
 const pointer=useRef<{id:number;startX:number;startY:number;x:number;y:number;width:number;height:number;rangeX:number;rangeY:number}|null>(null);
 useEffect(()=>{
  if(photo&&preview.current)draw(preview.current,photo,frame,logo);
 },[photo,frame,logo]);
 useEffect(()=>()=>{readSequence.current+=1},[]);

 const maxZoom=zoomLimit(photo);
 function openImage(src:string,sequence:number,keepFraming=false){
  const image=new Image();
  image.onload=()=>{
   if(sequence!==readSequence.current)return;
   if(logo?Math.max(image.naturalWidth,image.naturalHeight)<256:image.naturalWidth<256||image.naturalHeight<256){notify(logo?'Choose a clearer logo at least 256 px on its longer side.':'Choose a clearer photo of at least 256 × 256 px. 512 × 512 px or larger is recommended.',true);return;}
   if(logo&&image.naturalWidth*image.naturalHeight>25_000_000){notify('Choose a smaller logo, under 25 megapixels.',true);return;}
   setFrame(logo?(keepFraming&&image.naturalWidth===image.naturalHeight?{zoom:Math.SQRT2,x:0,y:0}:initial):(keepFraming&&image.naturalWidth===image.naturalHeight?{zoom:1.42,x:0,y:0}:fillFrame(image)));setPhoto(image);
  };
  image.onerror=()=>{if(sequence===readSequence.current)notify('The selected photo could not be read on this device. Choose another image.',true)};
  image.src=src;
 }
 function choose(file?:File){
  if(!file)return;
  const sequence=++readSequence.current;
  if(!['image/png','image/jpeg'].includes(file.type)){notify(logo?'Choose a PNG or JPEG logo.':'Only PNG, JPG or JPEG profile photos are allowed.',true);return;}
  if(file.size>5*1024*1024){notify(logo?'Choose a logo up to 5 MB.':'Choose a profile photo up to 5 MB.',true);return;}
  const reader=new FileReader();
  reader.onload=()=>{if(sequence===readSequence.current)openImage(String(reader.result??''),sequence)};
  reader.onerror=()=>{if(sequence===readSequence.current)notify('The selected photo could not be read on this device. Choose another image.',true)};
  reader.readAsDataURL(file);
 }
 function close(){pointer.current=null;setPhoto(null)}
 function usePhoto(){
  if(!photo)return;
  try{
   const canvas=document.createElement('canvas');canvas.width=size;canvas.height=size;
   if(!draw(canvas,photo,frame,logo))throw new Error();
   onChange(logo?canvas.toDataURL('image/png'):canvas.toDataURL('image/jpeg',.92));
   close();
  }catch{notify('Unable to prepare this photo. Try a different PNG or JPEG.',true);}
 }
 function zoomBy(delta:number){setFrame(current=>({...current,zoom:clamp(Math.round((current.zoom+delta)*100)/100,minZoom,maxZoom)}))}
 function startDrag(event:React.PointerEvent<HTMLCanvasElement>){
  if(!photo||pointer.current||event.button!==0)return;
  const rect=event.currentTarget.getBoundingClientRect(),{rangeX,rangeY}=geometry(photo,frame.zoom);
  pointer.current={id:event.pointerId,startX:event.clientX,startY:event.clientY,x:frame.x,y:frame.y,width:rect.width,height:rect.height,rangeX,rangeY};
  event.currentTarget.setPointerCapture(event.pointerId);
 }
 function moveDrag(event:React.PointerEvent<HTMLCanvasElement>){
  const origin=pointer.current;
  if(!origin||origin.id!==event.pointerId)return;
  const x=origin.rangeX>0.01?clamp(origin.x+(event.clientX-origin.startX)*size/origin.width/origin.rangeX*100,-100,100):0;
  const y=origin.rangeY>0.01?clamp(origin.y+(event.clientY-origin.startY)*size/origin.height/origin.rangeY*100,-100,100):0;
  setFrame(current=>({...current,x,y}));
 }
 function endDrag(event:React.PointerEvent<HTMLCanvasElement>){
  if(pointer.current?.id===event.pointerId)pointer.current=null;
 }
 return <>
  <div className={'profile-photo-editor '+(!showPreview?'profile-photo-actions-only':'')}>
   {showPreview&&<div className="profile-photo-preview" data-photo-pending={pending&&!!value}>{value?<img src={value} alt={name+' profile photo'}/>:compact?<Camera size={24} aria-hidden="true"/>:<span>{avatarInitials(name)}</span>}</div>}
   <div className="profile-photo-copy">{showPreview&&<strong>Profile photo</strong>}<div className="profile-photo-buttons"><label className="btn secondary small"><Upload size={15}/>{value?(logo?'Change Logo':'Change photo'):(logo?'Upload Logo':'Upload photo')}<input aria-label={inputLabel} className="sr-only" type="file" accept="image/png,image/jpeg,.png,.jpg,.jpeg" onChange={e=>{choose(e.target.files?.[0]);e.currentTarget.value=''}}/></label>{allowAdjustCurrent&&value&&/^data:image\/(?:png|jpeg);base64,/i.test(value)&&<button type="button" className="btn secondary small" onClick={()=>openImage(value,++readSequence.current,true)}><Focus size={15}/>{logo?'Adjust Logo':'Adjust current photo'}</button>}{value&&<button type="button" className="btn secondary small" onClick={()=>onChange(null)}><Trash2 size={15}/>{logo?'Remove Logo':'Remove photo'}</button>}</div></div>
  </div>
  {photo&&<Modal title={logo?"Adjust Company Logo":"Adjust profile photo"} onClose={close} className={logo?"photo-framing-dialog company-logo-framing":"photo-framing-dialog"}>
   <div className="photo-framing">
    <p className={logo||compact?"sr-only":"photo-framing-intro"} id="photo-framing-help">{logo?'Fit Logo keeps the whole image visible. Use Fill Circle or drag and zoom to frame it the way you want.':'Drag or zoom to position the face inside the dotted circle. The square stays visible while you edit; the circle shows what will appear after saving.'}</p>
    <div className="photo-framing-stage"><div className="photo-framing-frame">
     <canvas ref={preview} width={size} height={size} role="img" aria-label={logo?"Round Company Logo Preview":"Square photo preview"} aria-describedby="photo-framing-help" onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag} onLostPointerCapture={endDrag}/>
     {!logo&&<span className="photo-avatar-guide" aria-hidden="true"/>}
    </div></div>
    <div className="photo-framing-tools">
     <div className="photo-framing-zoom">
      <button type="button" className="btn secondary small" aria-label="Zoom out" disabled={frame.zoom<=minZoom} onClick={()=>zoomBy(-.25)}><Minus size={17} aria-hidden="true"/></button>
      <label><span>Zoom</span><input type="range" min={minZoom} max={maxZoom} step=".01" value={frame.zoom} onChange={e=>setFrame({...frame,zoom:Number(e.target.value)})}/></label>
      <button type="button" className="btn secondary small" aria-label="Zoom in" disabled={frame.zoom>=maxZoom} onClick={()=>zoomBy(.25)}><Plus size={17} aria-hidden="true"/></button>
      <output aria-label="Zoom percentage">{Math.round(frame.zoom*100)}%</output>
     </div>
     <label><span>Horizontal position</span><input type="range" min="-100" max="100" value={Math.round(frame.x)} onChange={e=>setFrame({...frame,x:Number(e.target.value)})}/></label>
     <label><span>Vertical position</span><input type="range" min="-100" max="100" value={Math.round(frame.y)} onChange={e=>setFrame({...frame,y:Number(e.target.value)})}/></label>
    </div>
    <div className="photo-framing-actions">
     <div className="photo-framing-presets"><button type="button" className="btn secondary small" onClick={()=>setFrame(fillFrame(photo,logo))}><Focus size={15} aria-hidden="true"/>{logo?"Fill Circle":"Fill avatar"}</button><button type="button" className="btn secondary small" onClick={()=>setFrame(initial)}><RotateCcw size={15} aria-hidden="true"/>{logo?"Fit Logo":"Fit photo"}</button></div>
     <div className="photo-framing-confirm"><button type="button" className="btn secondary" onClick={close}>Cancel</button><button type="button" className="btn primary" onClick={usePhoto}><Check size={16} aria-hidden="true"/>{logo?"Use Logo":"Use photo"}</button></div>
    </div>
   </div>
  </Modal>}
 </>;
}
