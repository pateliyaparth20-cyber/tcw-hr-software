'use client';

import React,{useEffect,useRef,useState} from 'react';
import {Check,Minus,Plus,RotateCcw,Trash2,Upload} from 'lucide-react';
import {Modal} from './core';
import {avatarInitials} from './avatar';
import './profile-photo-editor.css';

const size=512;
const minZoom=.5,maxZoom=4;
const background='#eee9f4';
const clamp=(value:number,min:number,max:number)=>Math.min(max,Math.max(min,value));
type Framing={zoom:number;x:number;y:number};
const initial:Framing={zoom:1,x:0,y:0};

function geometry(image:HTMLImageElement,zoom:number){
 // At 100%, the entire source fits inside the eventual circular avatar.
 const scale=size*zoom/Math.hypot(image.naturalWidth,image.naturalHeight);
 const width=image.naturalWidth*scale,height=image.naturalHeight*scale;
 return {width,height,rangeX:Math.abs(size-width)/2,rangeY:Math.abs(size-height)/2};
}
function draw(canvas:HTMLCanvasElement,image:HTMLImageElement,frame:Framing){
 const ctx=canvas.getContext('2d');
 if(!ctx)return false;
 const {width,height,rangeX,rangeY}=geometry(image,frame.zoom);
 ctx.fillStyle=background;
 ctx.fillRect(0,0,size,size);
 ctx.imageSmoothingEnabled=true;
 ctx.imageSmoothingQuality='high';
 ctx.drawImage(image,(size-width)/2+rangeX*frame.x/100,(size-height)/2+rangeY*frame.y/100,width,height);
 return true;
}

export function ProfilePhotoEditor({value,name,onChange,notify,showPreview=true}:{value?:string|null;name:string;onChange:(value:string|null)=>void;notify:(message:string,error?:boolean)=>void;showPreview?:boolean}){
 const [photo,setPhoto]=useState<HTMLImageElement|null>(null),[frame,setFrame]=useState<Framing>(initial);
 const preview=useRef<HTMLCanvasElement>(null);
 const readSequence=useRef(0);
 const pointer=useRef<{id:number;startX:number;startY:number;x:number;y:number;width:number;height:number;rangeX:number;rangeY:number}|null>(null);
 useEffect(()=>{
  if(photo&&preview.current)draw(preview.current,photo,frame);
 },[photo,frame]);
 useEffect(()=>()=>{readSequence.current+=1},[]);

 function choose(file?:File){
  if(!file)return;
  const sequence=++readSequence.current;
  if(!['image/png','image/jpeg'].includes(file.type)){notify('Only PNG, JPG or JPEG profile photos are allowed.',true);return;}
  if(file.size>5*1024*1024){notify('Choose a profile photo up to 5 MB.',true);return;}
  const reader=new FileReader(),fail=()=>{if(sequence===readSequence.current)notify('The selected photo could not be read on this device. Choose another image.',true)};
  reader.onload=()=>{
   if(sequence!==readSequence.current)return;
   const image=new Image();
   image.onload=()=>{
    if(sequence!==readSequence.current)return;
    if(image.naturalWidth<256||image.naturalHeight<256){notify('Choose a clearer photo of at least 256 × 256 px. 512 × 512 px or larger is recommended.',true);return;}
    setFrame(initial);setPhoto(image);
   };
   image.onerror=fail;
   image.src=String(reader.result??'');
  };
  reader.onerror=fail;
  reader.readAsDataURL(file);
 }
 function close(){pointer.current=null;setPhoto(null)}
 function usePhoto(){
  if(!photo)return;
  try{
   const canvas=document.createElement('canvas');canvas.width=size;canvas.height=size;
   if(!draw(canvas,photo,frame))throw new Error();
   onChange(canvas.toDataURL('image/jpeg',.92));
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
   {showPreview&&<div className="profile-photo-preview">{value?<img src={value} alt={name+' profile photo'}/>:<span>{avatarInitials(name)}</span>}</div>}
   <div className="profile-photo-copy">{showPreview&&<strong>Profile photo</strong>}<div className="profile-photo-buttons"><label className="btn secondary small"><Upload size={15}/>{value?'Change photo':'Upload photo'}<input aria-label="Choose profile photo" className="sr-only" type="file" accept="image/png,image/jpeg,.png,.jpg,.jpeg" onChange={e=>{choose(e.target.files?.[0]);e.currentTarget.value=''}}/></label>{value&&<button type="button" className="btn secondary small" onClick={()=>onChange(null)}><Trash2 size={15}/>Remove photo</button>}</div></div>
  </div>
  {photo&&<Modal title="Adjust profile photo" onClose={close} className="photo-framing-dialog">
   <div className="photo-framing">
    <p className="photo-framing-intro" id="photo-framing-help">Drag to position the photo or use the sliders. You’ll see the round avatar after saving your profile.</p>
    <div className="photo-framing-stage">
     <canvas ref={preview} width={size} height={size} role="img" aria-label="Square photo preview" aria-describedby="photo-framing-help" onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag} onLostPointerCapture={endDrag}/>
    </div>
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
    <div className="photo-framing-actions"><button type="button" className="btn secondary small photo-framing-fit" onClick={()=>setFrame(initial)}><RotateCcw size={15} aria-hidden="true"/>Fit photo</button><button type="button" className="btn secondary" onClick={close}>Cancel</button><button type="button" className="btn primary" onClick={usePhoto}><Check size={16} aria-hidden="true"/>Use photo</button></div>
   </div>
  </Modal>}
 </>;
}
