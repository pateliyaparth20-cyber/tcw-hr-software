'use client';
import {CompactActionIcon} from './compact-action-icon';
import {useState} from 'react';
import {GitBranch,Pencil,Plus,Trash2} from 'lucide-react';
import {Confirm,Empty,Failure,Loading,Modal,useApp,useData} from './core';
import './branch-approval-rules.css';

type Resource='leave'|'punch-corrections';
type Rule={id:string;branchId:string;resource:Resource;primaryUserId:string|null;backupUserId:string|null;reminderHours:number;updatedAt:string};
type Reviewer={id:string;name:string;role:string;resources:Resource[]};
const resources:Record<Resource,string>={leave:'Time Off','punch-corrections':'Punch Corrections'};
const blank={branchId:'',resource:'leave' as Resource,primaryUserId:'',backupUserId:'',reminderHours:24};
export function BranchApprovalRules(){
 const {can,mutate}=useApp();
 const allowed=can('company','MANAGE')&&(can('leave')||can('attendance'));
 const q=useData('branch-approval-rules',allowed,false);
 const [editing,setEditing]=useState<Rule|null|undefined>(undefined),[deleting,setDeleting]=useState<Rule|null>(null);
 const [draft,setDraft]=useState(blank),[busy,setBusy]=useState(false),[error,setError]=useState('');
 if(!allowed)return null;
 const branches:{id:string;name:string}[]=q.data?.branches??[],reviewers:Reviewer[]=q.data?.reviewers??[],rules:Rule[]=q.data?.items??[];
 const candidates=reviewers.filter(r=>r.resources.includes(draft.resource));
 const reviewerName=(id:string|null,empty:string)=>id?reviewers.find(r=>r.id===id)?.name??'Unavailable Approver':empty;
 function open(rule:Rule|null){setError('');setDraft(rule?{...rule,primaryUserId:rule.primaryUserId??'',backupUserId:rule.backupUserId??''}:{...blank,resource:can('leave')?'leave':'punch-corrections'});setEditing(rule)}
 async function save(event:React.FormEvent){event.preventDefault();if(busy||!draft.branchId)return;setBusy(true);setError('');try{
  const {branchId,resource,primaryUserId,backupUserId,reminderHours}=draft;
  await mutate('branch-approval-rules','PUT',{branchId,resource,primaryUserId:primaryUserId||null,backupUserId:backupUserId||null,reminderHours,expectedUpdatedAt:editing?.updatedAt??null});
  setEditing(undefined);await q.refetch();
 }catch(err){setError(err instanceof Error?err.message:'Unable to save this rule.');}finally{setBusy(false)}}
 const current=(id:string)=>id&&!candidates.some(u=>u.id===id)?<option value={id} disabled>Unavailable Approver</option>:null;
 return <section className="panel branch-approval-rules" aria-labelledby="branch-approval-heading">
  <header className="branch-approval-header"><div><span className="branch-approval-symbol"><GitBranch size={20} aria-hidden="true"/></span><div><h2 id="branch-approval-heading">Approval Rules By Branch</h2><p>Apply to new requests only. Branches without a rule keep their existing approval workflow.</p></div></div>
   <button type="button" className="btn primary" disabled={q.isLoading||!!q.error||!branches.length} onClick={()=>open(null)} aria-label="Add Approval Rule" title="Add Approval Rule"><CompactActionIcon kind="add"/>Add</button>
  </header>
  {q.isLoading?<Loading/>:q.error?<Failure error={q.error} retry={()=>void q.refetch()}/>:!rules.length?<Empty title="No Branch Rules Yet" description={branches.length?'Add a rule for Time Off or Punch Corrections.':'Create a branch first to add a rule.'}/>:<ul className="branch-approval-list">
   {rules.map(rule=><li key={rule.id}><div><strong data-ui-verbatim>{branches.find(b=>b.id===rule.branchId)?.name??'Archived Branch'}</strong><span>{resources[rule.resource]}</span></div><dl><div><dt>Approver</dt><dd data-ui-verbatim>{reviewerName(rule.primaryUserId,'Reporting Manager')}</dd></div><div><dt>Backup</dt><dd data-ui-verbatim>{reviewerName(rule.backupUserId,'HR Queue')}</dd></div><div><dt>Reminder</dt><dd>{rule.reminderHours}h</dd></div></dl><div className="branch-approval-actions"><button type="button" className="branch-approval-icon" aria-label="Edit approval rule" title="Edit approval rule" onClick={()=>open(rule)}><Pencil size={17} aria-hidden="true"/></button><button type="button" className="branch-approval-icon danger" aria-label="Remove approval rule" title="Remove approval rule" onClick={()=>setDeleting(rule)}><Trash2 size={17} aria-hidden="true"/></button></div></li>)}
  </ul>}
  {editing!==undefined&&<Modal title={editing?'Edit Approval Rule':'Add Approval Rule'} onClose={()=>{if(!busy)setEditing(undefined)}} className="branch-approval-dialog"><form className="modal-body" onSubmit={save}>
   <div className="branch-approval-fields">
    <label className="field"><span>Branch</span><select required value={draft.branchId} disabled={!!editing||busy} onChange={e=>setDraft({...draft,branchId:e.target.value})}><option value="">Select Branch</option>{branches.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
    <label className="field"><span>Request Type</span><select value={draft.resource} disabled={!!editing||busy} onChange={e=>setDraft({...draft,resource:e.target.value as Resource,primaryUserId:'',backupUserId:''})}>{Object.entries(resources).filter(([id])=>can(id==='leave'?'leave':'attendance')).map(([id,label])=><option value={id} key={id}>{label}</option>)}</select></label>
    <label className="field"><span>Primary Approver</span><select value={draft.primaryUserId} disabled={busy} onChange={e=>setDraft({...draft,primaryUserId:e.target.value,backupUserId:e.target.value===draft.backupUserId?'':draft.backupUserId})}><option value="">Reporting Manager</option>{current(draft.primaryUserId)}{candidates.map(r=><option value={r.id} key={r.id}>{r.name}</option>)}</select></label>
    <label className="field"><span>Backup Approver</span><select value={draft.backupUserId} disabled={busy} onChange={e=>setDraft({...draft,backupUserId:e.target.value})}><option value="">HR Queue</option>{current(draft.backupUserId)}{candidates.filter(r=>r.id!==draft.primaryUserId).map(r=><option value={r.id} key={r.id}>{r.name}</option>)}</select></label>
    <label className="field"><span>Reminder After (Hours)</span><input type="number" min={1} max={168} required value={draft.reminderHours||''} disabled={busy} onChange={e=>setDraft({...draft,reminderHours:Number(e.target.value)})}/></label>
   </div>
   <p className="form-help">At submission, an approver on approved full-day Time Off is skipped. If no approver is available, the request goes to HR. Existing final HR approval, if configured, still applies.</p>
   {error&&<p role="alert" className="form-error">{error}</p>}
   <div className="form-actions-end"><button type="button" className="btn secondary" disabled={busy} onClick={()=>setEditing(undefined)}>Cancel</button><button className="btn primary" disabled={busy}>{busy?'Saving…':'Save Approval Rule'}</button></div>
  </form></Modal>}
  {deleting&&<Confirm title="Remove Approval Rule?" description="This changes routing for new requests only. Pending requests keep their assigned approver." onClose={()=>setDeleting(null)} onConfirm={async()=>{await mutate('branch-approval-rules/'+deleting.id,'DELETE',{expectedUpdatedAt:deleting.updatedAt});await q.refetch()}}/>}
 </section>;
}
