'use client';
import {PasswordField} from './password-field';
import {useEffect, useRef, useState, type FormEvent} from 'react';
import {MessageSquare, RefreshCw} from 'lucide-react';
import {api, Failure, Loading, useApp, useData} from './core';
import './whatsapp-settings.css';

const endpoint = 'system/whatsapp';
const initial = {accountId:'',phoneId:'',template:'hello_world',language:'en_US',currency:'INR',alertPercent:80};
const emptyCredentials = {token:'',appSecret:'',verifyToken:''};
type Settings = typeof initial & {revision:string};
type Metrics = {accepted:number;delivered:number;failed:number;unconfirmed:number;unique24h:number};
type Message = {id:string;kind?:string;status:string;recipientLast4:string;template:string;language:string;createdAt:string;errorCode:number|null};
type Dashboard = {settings:Settings|null;webhookPath:string;connection:Connection|null;recent:Message[];metrics:Metrics|null};
type Connection = {
  revision:string;phone:string;name?:string;tier:string|null;cap:number|null;estimatedCost:number|null;sent:number|null;delivered:number|null;checkedAt:string;
  template:{parameters:number|null;error:string|null};
};

const statusLabel:Record<string,string> = {
  SENDING:'Sending',UNKNOWN:'Unconfirmed',ACCEPTED:'Accepted by Meta',SENT:'Sent',
  DELIVERED:'Delivered',READ:'Read',FAILED:'Failed',
};
const messageType:Record<string,string>={TEST:'Test message',OTP:'Verification OTP',WELCOME:'Signup welcome',NOTICE:'Account alert'};
const billingUrl='https://business.facebook.com/latest/billing_hub/accounts/';

export function WhatsAppSettings() {
  const {session,can} = useApp();
  const query = useData(endpoint,true,30000);
  const emailDelivery = useData(endpoint+'/email-delivery',true,30000);
  const dashboard = query.data as Dashboard|undefined;
  const settings = dashboard?.settings;
  const [form,setForm] = useState(initial);
  const [credentials,setCredentials] = useState(emptyCredentials);
  const [revision,setRevision] = useState<string|null>(null);
  const [recipient,setRecipient] = useState('');
  const [values,setValues] = useState<string[]>([]);
  const [consent,setConsent] = useState(false);
  const [busy,setBusy] = useState('');
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');
  const [historyType,setHistoryType]=useState('');
  const attempt = useRef<{key:string;id:string}|null>(null);

  useEffect(()=>{
    if (!settings || settings.revision===revision) return;
    if (revision) return;
    setForm(settings);
    setRevision(settings.revision);
  },[settings,revision]);

  const writable = can('system','EDIT');
  const current = dashboard?.connection?.revision===settings?.revision ? dashboard?.connection : null;
  const parameters = Array.from({length:current?.template.parameters??0},(_,index)=>values[index]??'');
  const metrics = dashboard?.metrics;
  const history=(dashboard?.recent??[]).filter(row=>!historyType||(row.kind??'TEST')===historyType);
  const warning = current?.cap!=null && metrics && settings
    && metrics.unique24h>=Math.ceil(current.cap*settings.alertPercent/100);

  async function doAction(name:string, action:()=>Promise<void>) {
    setBusy(name);
    setError('');
    setNotice('');
    try { await action(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'The WhatsApp request could not be completed.'); }
    finally { setBusy(''); }
  }

  function save(e:FormEvent) {
    e.preventDefault();
    void doAction('save',async()=>{
      const next = await api(endpoint,'PUT',{
        accountId:form.accountId,phoneId:form.phoneId,template:form.template,language:form.language,
        currency:form.currency,alertPercent:form.alertPercent,expectedRevision:revision,
        credentials:Object.fromEntries(Object.entries(credentials).filter(([,value])=>value.trim())),
      },session.csrf) as Dashboard;
      setRevision(next.settings!.revision);
      setCredentials(emptyCredentials);
      setValues([]);
      setConsent(false);
      attempt.current = null;
      await query.refetch();
      setNotice('WhatsApp settings saved.');
    });
  }

  function verify() {
    void doAction('verify',async()=>{
      await api(endpoint+'/refresh','POST',{},session.csrf);
      setValues([]);
      setConsent(false);
      await query.refetch();
      setNotice('Meta connection checked.');
    });
  }

  function send(e:FormEvent) {
    e.preventDefault();
    void doAction('send',async()=>{
      const key = JSON.stringify([recipient,parameters,revision]);
      if (attempt.current?.key!==key) attempt.current = {key,id:crypto.randomUUID()};
      const result = await api(endpoint+'/test','POST',{
        requestId:attempt.current.id,recipient,parameters,confirm:consent,
      },session.csrf) as {status:string};
      attempt.current = null;
      setConsent(false);
      await query.refetch();
      setNotice('Test message: '+(statusLabel[result.status]??result.status)+'.');
    });
  }

  if (query.isLoading) return <Loading/>;
  if (query.error) return <Failure error={query.error} retry={()=>query.refetch()}/>;
  return <section id="whatsapp" className="ps-card whatsapp-settings">
    <header className="ps-card-head"><span className="ps-icon"><MessageSquare size={22}/></span><h2>WhatsApp Business</h2></header>
    <div className="ps-card-body whatsapp-content">
      {error&&<p className="ps-error" role="alert">{error}</p>}
      {notice&&<p className="whatsapp-notice" role="status">{notice}</p>}
      {warning&&<p className="whatsapp-warning" role="alert">The number of recipients tracked here has reached {settings.alertPercent}% of the Meta portfolio limit.</p>}
      <section className="whatsapp-block" aria-label="Email and OTP delivery">
        <h3>Email and OTP delivery this month</h3>
        {emailDelivery.isLoading?<p role="status">Loading delivery totals…</p>:emailDelivery.isError&&!emailDelivery.data?<p role="status">Email delivery totals are unavailable.</p>:
          <dl className="whatsapp-delivery-grid">
            <div><dt>Email accepted by provider</dt><dd>{emailDelivery.data?.accepted??0}</dd></div>
            <div><dt>Email queued or retrying</dt><dd>{emailDelivery.data?.pending??0}</dd></div>
            <div><dt>Email failed or expired</dt><dd>{emailDelivery.data?.failed??0}</dd></div>
            <div><dt>Email OTP accepted</dt><dd>{emailDelivery.data?.otpAccepted??0}</dd></div>
            <div><dt>Email OTP failed</dt><dd>{emailDelivery.data?.otpFailed??0}</dd></div>
          </dl>}
      </section>
      <form onSubmit={save} className="whatsapp-block" aria-label="WhatsApp connection">
        <h3>Connection and template</h3>
        <fieldset disabled={!writable||!!busy}>
          <div className="whatsapp-grid">
            <label className="ps-field">Business account ID<input required inputMode="numeric" pattern="[0-9]{5,32}" value={form.accountId} onChange={e=>setForm({...form,accountId:e.target.value})}/></label>
            <label className="ps-field">Phone number ID<input required inputMode="numeric" pattern="[0-9]{5,32}" value={form.phoneId} onChange={e=>setForm({...form,phoneId:e.target.value})}/></label>
            <label className="ps-field">Template name<input required value={form.template} onChange={e=>setForm({...form,template:e.target.value})}/></label>
            <label className="ps-field">Template language<input required value={form.language} onChange={e=>setForm({...form,language:e.target.value})}/></label>
            <label className="ps-field">Meta billing currency<input required maxLength={3} pattern="[A-Z]{3}" value={form.currency} onChange={e=>setForm({...form,currency:e.target.value.toUpperCase()})}/></label>
            <label className="ps-field">Usage alert threshold (%)<input type="number" required min={50} max={100} value={form.alertPercent} onChange={e=>setForm({...form,alertPercent:Number(e.target.value)})}/></label>
            {([['token','Meta access token'],['appSecret','Meta app secret'],['verifyToken','Webhook verify token']] as const).map(([key,label])=>
              <label className="ps-field" key={key}>{label}<PasswordField autoComplete="new-password" required={!settings}
                placeholder={settings?'Leave blank to keep the saved value':undefined} value={credentials[key]} onChange={e=>setCredentials({...credentials,[key]:e.target.value})}/></label>)}
          </div>
          <p>Register <code>{dashboard?.webhookPath}</code> on the public API host in Meta. Subscribe the app to the business account and select the <code>messages</code> webhook field.</p>
          <div className="whatsapp-actions">
            <button type="submit" className="ps-button">{busy==='save'?'Saving…':'Save WhatsApp settings'}</button>
            <button type="button" className="ps-button ps-button-secondary" disabled={!settings} onClick={verify}><RefreshCw size={16}/>{busy==='verify'?'Checking…':'Verify and refresh Meta'}</button>
          </div>
        </fieldset>
        {settings&&settings.revision!==revision&&revision&&<button type="button" className="ps-button ps-button-secondary" onClick={()=>{setForm(settings);setCredentials(emptyCredentials);setRevision(settings.revision);setValues([]);setConsent(false);}}>Load latest settings</button>}
        {current&&<p>Connected to {current.name ? current.name+' · ' : ''}{current.phone}. {current.template.error??'The selected template is approved.'}</p>}
      </form>
      {settings&&<>
        <section className="whatsapp-block" aria-label="WhatsApp usage">
          <h3>Usage this month</h3>
          <dl className="whatsapp-metrics">
            <div><dt>Meta account sent</dt><dd>{current?.sent??'Unavailable'}</dd></div>
            <div><dt>Meta account delivered</dt><dd>{current?.delivered??'Unavailable'}</dd></div>
            <div><dt>Workspace messages accepted</dt><dd>{metrics?.accepted??'—'}</dd></div>
            <div><dt>Workspace messages delivered</dt><dd>{metrics?.delivered??'—'}</dd></div>
            <div><dt>Workspace messages failed</dt><dd>{metrics?.failed??'—'}</dd></div>
            <div><dt>Workspace messages unconfirmed</dt><dd>{metrics?.unconfirmed??'—'}</dd></div>
            <div><dt>Meta estimated cost</dt><dd>{current?.estimatedCost!=null ? new Intl.NumberFormat('en-IN',{style:'currency',currency:settings.currency}).format(current.estimatedCost) : 'Unavailable'}</dd></div>
            <div><dt>Remaining prepaid balance</dt><dd><a href={billingUrl+'?asset_id='+encodeURIComponent(settings.accountId)} target="_blank" rel="noopener noreferrer">View balance in Meta</a></dd></div>
            <div><dt>Tracked recipients in 24 hours</dt><dd>{metrics?.unique24h??'—'}</dd></div>
            <div><dt>Meta portfolio limit</dt><dd>{current?.tier==='TIER_UNLIMITED'?'Unlimited':current?.cap?.toLocaleString('en-IN')??'Unavailable'}</dd></div>
          </dl>
          <p>Workspace counts cover messages recorded for the selected phone. Meta Billing &amp; payments shows the available prepaid funds. Select this account in Meta to view the balance.</p>
          {current&&<p>Meta data checked {new Date(current.checkedAt).toLocaleString()}.</p>}
        </section>
        {current?.template.parameters!=null&&<form className="whatsapp-block" onSubmit={send} aria-label="WhatsApp test message">
          <h3>Send a test message</h3>
          <p>{settings.template} · {settings.language}</p>
          <fieldset disabled={!writable||!!busy}>
            <label className="ps-field">Recipient mobile number<input required type="tel" placeholder="+919876543210" value={recipient} onChange={e=>{setRecipient(e.target.value);setConsent(false);}}/></label>
            {parameters.map((value,index)=><label className="ps-field" key={index}>Template value {index+1}<input required maxLength={512} value={value}
              onChange={e=>{setValues(parameters.map((previous,i)=>i===index?e.target.value:previous));setConsent(false);}}/></label>)}
            <label className="whatsapp-confirm"><input required type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/>The recipient has agreed to receive this WhatsApp test.</label>
            <button type="submit" className="ps-button" disabled={!consent}>{busy==='send'?'Sending…':'Send test message'}</button>
          </fieldset>
        </form>}
        <section className="whatsapp-block" aria-label="WhatsApp message history">
          <h3>Message history</h3><p>Most recent 50 messages recorded by this workspace.</p>
          <label className="ps-field">Message type<select value={historyType} onChange={event=>setHistoryType(event.target.value)}>
            <option value="">All messages</option>{Object.entries(messageType).map(([value,label])=><option key={value} value={value}>{label}</option>)}
          </select></label>
          {history.length ? <div className="whatsapp-table"><table><thead><tr><th>Time</th><th>Recipient</th><th>Type and template</th><th>Status</th></tr></thead>
            <tbody>{history.map(row=><tr key={row.id}><td>{new Date(row.createdAt).toLocaleString()}</td><td>•••• {row.recipientLast4}</td><td><strong>{messageType[row.kind??'TEST']??'Message'}</strong><br/><small>{row.template} · {row.language}</small></td>
              <td>{statusLabel[row.status]??row.status}{row.errorCode!=null&&<> · Meta code {row.errorCode}</>}</td></tr>)}</tbody></table></div>
            : <p>No matching messages recorded.</p>}
        </section>
      </>}
    </div>
  </section>;
}
