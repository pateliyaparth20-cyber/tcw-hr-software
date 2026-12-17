'use client';
import {CompactActionIcon} from './compact-action-icon';
import React,{useMemo,useRef,useState} from 'react';
import qrcode from 'qrcode-generator';
import {Copy,Download,ScanLine} from 'lucide-react';
import {api,useApp,useData,Loading,Failure,Modal,RecordForm} from './core';
import {OtpCode} from './otp-verification';
import {PasswordField} from './password-field';
import './security.css';

type Setup={secret:string;uri:string};

function AuthenticatorQr({uri}:{uri:string}){
  const qr=useMemo(()=>{
    const matrix=qrcode(0,'M');
    matrix.addData(uri);matrix.make();
    const size=matrix.getModuleCount(),margin=4;
    let path='';
    for(let row=0;row<size;row++){
      for(let column=0;column<size;column++){
        if(matrix.isDark(row,column))path+=`M${column+margin} ${row+margin}h1v1h-1z`;
      }
    }
    return {path,size:size+margin*2};
  },[uri]);
  return <svg role="img" aria-label="Google Authenticator setup QR code" className="authenticator-qr"
    viewBox={`0 0 ${qr.size} ${qr.size}`} shapeRendering="crispEdges">
    <rect width={qr.size} height={qr.size} fill="white"/>
    <path d={qr.path} fill="black"/>
  </svg>;
}

export function TwoFactorSettings(){
  const {session,notify}=useApp();
  const status=useData('auth/two-factor');
  const [open,setOpen]=useState<'setup'|'disable'|null>(null);
  const [setup,setSetup]=useState<Setup|null>(null),[password,setPassword]=useState(''),[code,setCode]=useState('');
  const [codes,setCodes]=useState<string[]|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const saving=useRef(false),enabled=status.data?.enabled===true;

  function resetSetup(){
    setSetup(null);setPassword('');setCode('');setError('');
  }
  function closeSetup(){
    if(saving.current)return;
    setOpen(null);resetSetup();
  }
  async function submitSetup(event:React.FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(saving.current)return;
    if(setup&&code.length!==6){setError('Enter all six digits from Google Authenticator.');return;}
    saving.current=true;setBusy(true);setError('');
    try{
      if(!setup){
        setSetup(await api('auth/two-factor/setup','POST',{currentPassword:password},session.csrf));
      }else{
        const result=await api('auth/two-factor/enable','POST',{currentPassword:password,code},session.csrf);
        resetSetup();setOpen(null);setCodes(result.recoveryCodes);
        await status.refetch();
      }
    }catch(failure){
      setError(failure instanceof Error?failure.message:'Unable to complete authenticator setup.');
    }finally{saving.current=false;setBusy(false)}
  }
  function downloadCodes(){
    if(!codes)return;
    const url=URL.createObjectURL(new Blob(['TCW HR recovery codes\n'+codes.join('\n')],{type:'text/plain'}));
    const anchor=document.createElement('a');
    anchor.href=url;anchor.download='tcw-recovery-codes.txt';anchor.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }

  return <section className="panel security-card" aria-labelledby="authenticator-heading">
    <header className="security-card-heading">
      <span className="security-icon"><ScanLine size={20} aria-hidden="true"/></span>
      <h2 id="authenticator-heading">Google Authenticator</h2>
    </header>
    {status.isLoading?<Loading/>:status.error?<Failure error={status.error}/>:<>
      <div className="authenticator-status-row">
        <span className="authenticator-status" data-enabled={enabled}><i aria-hidden="true"/>{enabled?'Enabled':'Not enabled'}</span>
        {enabled&&<small>{status.data?.recoveryCodesRemaining??0} recovery codes remaining</small>}
      </div>
      {status.data?.configured?<button type="button" className={'btn '+(enabled?'secondary':'primary')} onClick={()=>setOpen(enabled?'disable':'setup')}>
        {enabled?'Disable authenticator':'Set up authenticator'}
      </button>:<p className="security-muted">Authenticator setup is temporarily unavailable.</p>}
    </>}

    {open==='setup'&&<Modal title="Set up Google Authenticator" onClose={closeSetup} className="security-dialog">
      <form className="security-dialog-form" onSubmit={submitSetup}>
        {setup?<div className="authenticator-scan">
          <AuthenticatorQr uri={setup.uri}/>
          <p>Open Google Authenticator, tap <strong>+</strong> and choose <strong>Scan a QR code</strong>.</p>
          <details>
            <summary>Use a setup key</summary>
            <p>Choose <strong>Enter a setup key</strong> and select <strong>Time based</strong>.</p>
            <code>{setup.secret}</code>
            <button type="button" className="btn secondary small" onClick={async()=>{
              try{await navigator.clipboard.writeText(setup.secret);notify('Setup key copied.')}
              catch{notify('Select and copy the setup key.',true)}
            }}><Copy size={15} aria-hidden="true"/> Copy key</button>
          </details>
          <OtpCode label="Authenticator code" description="Enter the 6-digit code"
            value={code} autoFocus invalid={!!error} onChange={next=>{setCode(next);setError('')}}/>
        </div>:<label className="security-password-label">
          Current password
          <PasswordField required autoFocus autoComplete="current-password" maxLength={128} value={password}
            aria-invalid={!!error} onChange={event=>{setPassword(event.target.value);setError('')}}/>
        </label>}
        {error&&<p className="field-validation-message" role="alert">{error}</p>}
        <div className="security-dialog-actions">
          <button type="button" className="btn secondary" disabled={busy} onClick={setup?resetSetup:closeSetup}>{setup?'Start over':'Cancel'}</button>
          <button className="btn primary" disabled={busy}>{busy?'Please wait…':setup?'Verify and enable':'Generate QR code'}</button>
        </div>
      </form>
    </Modal>}

    {open==='disable'&&<Modal title="Disable Google Authenticator" onClose={()=>setOpen(null)} className="security-dialog">
      <RecordForm fields={[
        {key:'currentPassword',label:'Current password',type:'password',required:true},
        {key:'code',label:'Authenticator or recovery code',required:true},
      ]} onCancel={()=>setOpen(null)} onSave={async values=>{
        await api('auth/two-factor/disable','POST',values,session.csrf);
        setOpen(null);await status.refetch();
      }} submit="Disable authenticator"/>
    </Modal>}

    {codes&&<Modal title="Save your recovery codes" onClose={()=>setCodes(null)} className="security-dialog">
      <div className="security-recovery">
        <p>Save these codes somewhere safe. Each code can be used once.</p>
        <div className="security-recovery-codes">{codes.map(value=><code key={value}>{value}</code>)}</div>
        <div className="security-dialog-actions">
          <button type="button" className="btn secondary" onClick={downloadCodes} aria-label="Download Backup Codes" title="Download Backup Codes" data-compact-action=""><CompactActionIcon kind="download"/></button>
          <button type="button" className="btn primary" onClick={()=>setCodes(null)}>Done</button>
        </div>
      </div>
    </Modal>}
  </section>;
}
