'use client';

import React, {useState, type FormEvent, type ReactNode} from 'react';
import {ArrowLeft, ChevronLeft, ChevronRight, ClipboardList, LockKeyhole, Plus, Search, UserPlus} from 'lucide-react';
import {Badge, Empty, Failure, Loading, Modal, displayDate, useApp, useData} from './core';
import './appraisals.css';

const cyclesPath = 'performance/appraisal-cycles';
const reviewsPath = 'performance/appraisals';
const quarterLabels = ['January–March', 'April–June', 'July–September', 'October–December'];
const reviewLabels: Record<string, string> = {
  AWAITING_SELF: 'Awaiting self-review', AWAITING_MANAGER: 'Awaiting manager', FINALIZED: 'Finalized', CANCELLED: 'Cancelled'
};
const ratings = ['Needs significant improvement', 'Needs improvement', 'Meets expectations', 'Exceeds expectations', 'Outstanding'];
type Employee = {id: string; firstName: string; lastName: string; employeeCode: string};
type Cycle = {id: string; quarter: number; year: number; status: string; closedAt: string | null};
type Goal = {id: string; title: string; progress: number; target: number; status: string; dueDate: string};
type Review = {id: string; employee: Employee; status: string; finalRating: number | null};
type Detail = Review & {
  cycle: Cycle; goals: Goal[]; selfReview: string | null; selfSubmittedAt: string | null;
  managerFeedback: string | null; finalizedAt: string | null; cancelReason: string | null; cancelledAt: string | null;
  canSubmit: boolean; canFinalize: boolean; canCancel: boolean;
};

function employeeName(employee: Employee) {
  return (employee.firstName + ' ' + employee.lastName).trim() || employee.employeeCode;
}
function cycleName(cycle: Cycle) {
  return 'Q' + cycle.quarter + ' ' + cycle.year;
}
function ReviewStatus({status}: {status: string}) {
  return <span className={'appraisal-status ' + status.toLowerCase()}>{reviewLabels[status] ?? status}</span>;
}
function Pager({page, limit, total, busy, kind, onChange}: {page: number; limit: number; total: number; busy: boolean; kind: string; onChange: (next: number) => void}) {
  const pages = Math.max(1, Math.ceil(total / limit));
  if (pages === 1) return null;
  return <footer className="performance-pagination">
    <span>{total} {kind}</span><div>
      <button type="button" className="icon-button" aria-label={'Previous ' + kind + ' page'} disabled={busy || page <= 1} onClick={() => onChange(page - 1)}><ChevronLeft size={18}/></button>
      <span>Page {page} of {pages}</span>
      <button type="button" className="icon-button" aria-label={'Next ' + kind + ' page'} disabled={busy || page >= pages} onClick={() => onChange(page + 1)}><ChevronRight size={18}/></button>
    </div>
  </footer>;
}
function ActionForm({onSave, submit, detail, children, onClose, enabled = true}: {
  onSave: () => Promise<unknown>; submit: string; detail?: ReactNode; children?: ReactNode; onClose: () => void; enabled?: boolean
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function handle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !enabled) return;
    setBusy(true);
    setError('');
    try {
      await onSave();
      onClose();
    } catch (error) {
      setError(error instanceof Error ? error.message : 'This action could not be completed.');
    } finally {
      setBusy(false);
    }
  }
  return <form className="appraisal-form" onSubmit={handle}>
    {detail && <p className="appraisal-hint">{detail}</p>}
    <fieldset disabled={busy}>{children}</fieldset>
    {error && <p className="appraisal-error" role="alert">{error}</p>}
    <div className="appraisal-actions"><button type="button" className="btn secondary" onClick={onClose} disabled={busy}>Back</button>
      <button className="btn primary" type="submit" disabled={busy || !enabled}>{busy ? 'Saving…' : submit}</button></div>
  </form>;
}
function OpenCycle({onClose, onCreated}: {onClose: () => void; onCreated: (id: string) => void}) {
  const {mutate} = useApp();
  const [year, setYear] = useState(() => String(new Date().getFullYear()));
  const [quarter, setQuarter] = useState(() => String(1 + Math.floor(new Date().getMonth() / 3)));
  return <Modal title="Open a quarterly cycle" onClose={onClose}><ActionForm submit="Open cycle" onClose={onClose}
    detail="Each company can open one appraisal cycle per calendar quarter. Assign employees after opening it."
    onSave={async () => {
      const cycle = await mutate(cyclesPath, 'POST', {year: Number(year), quarter: Number(quarter)});
      onCreated(cycle.id);
    }}>
    <label className="field"><span>Year</span><input type="number" required min="2000" max="2100" value={year} onChange={event => setYear(event.target.value)}/></label>
    <label className="field"><span>Quarter</span><select aria-label="Quarter" value={quarter} onChange={event => setQuarter(event.target.value)}>
      {quarterLabels.map((label, index) => <option key={label} value={index + 1}>Q{index + 1} · {label}</option>)}
    </select></label>
  </ActionForm></Modal>;
}
function AssignEmployee({cycleId, onClose}: {cycleId: string; onClose: () => void}) {
  const {mutate} = useApp();
  const [search, setSearch] = useState('');
  const [employeeId, setEmployeeId] = useState('');
  const employees = useData('employees?' + new URLSearchParams({pageSize: '100', q: search.trim()}));
  const people: Array<Employee & {managerId?: string | null; status: string}> = employees.data?.items ?? [];
  const choices = people.filter(row => row.managerId && ['ACTIVE', 'PROBATION', 'NOTICE'].includes(row.status));
  return <Modal title="Assign employee" onClose={onClose}><ActionForm submit="Assign review" onClose={onClose}
    enabled={Boolean(employeeId) && !employees.isFetching}
    detail="The employee and their reporting manager need active sign-in accounts. The manager needs permission to approve performance reviews."
    onSave={() => mutate(cyclesPath + '/' + cycleId + '/assign', 'POST', {employeeId})}>
    <label className="field"><span>Search by name or employee code</span>
      <span className="appraisal-search"><Search size={17} aria-hidden="true"/><input type="search" value={search} onChange={event => {setSearch(event.target.value); setEmployeeId('');}}/></span></label>
    <label className="field"><span>Employee</span><select aria-label="Employee" required value={employeeId} disabled={employees.isFetching} onChange={event => setEmployeeId(event.target.value)}>
      <option value="">{employees.isFetching ? 'Searching…' : employees.isError ? 'Unable to load employees' : choices.length ? 'Select an employee' : 'No eligible matches on this page'}</option>
      {choices.map(employee => <option key={employee.id} value={employee.id}>{employeeName(employee)} · {employee.employeeCode}</option>)}
    </select></label>
    {Number(employees.data?.total ?? 0) > 100 && <small>Search to narrow the list to the employee you want.</small>}
    {employees.isError && <button type="button" className="btn secondary" onClick={() => void employees.refetch()}>Retry employee search</button>}
  </ActionForm></Modal>;
}
function ReviewForm({review, action, onClose}: {review: Detail; action: 'self-review' | 'final-review' | 'cancel'; onClose: () => void}) {
  const {mutate} = useApp();
  const [draft, setDraft] = useState('');
  const [rating, setRating] = useState('');
  const props = action === 'self-review' ? {label: 'Self-review', submit: 'Submit self-review', detail: 'Describe your results and what you would improve. Submitting freezes the quarter’s goal progress for this appraisal, and you cannot edit the review afterward.'}
    : action === 'final-review' ? {label: 'Manager feedback', submit: 'Finalize review', detail: 'Explain the rating with concrete examples. The employee will be able to see your feedback and the final rating. You cannot edit it afterward.'}
    : {label: 'Reason for cancellation', submit: 'Cancel appraisal', detail: 'Cancel only if the review cannot proceed. The employee and reporting manager will be able to see why.'};
  const body = action === 'self-review' ? {review: draft} : action === 'final-review' ? {feedback: draft, rating: Number(rating)} : {reason: draft};
  return <ActionForm submit={props.submit} detail={props.detail} onClose={onClose}
    enabled={Boolean(draft.trim() && (action !== 'final-review' || rating))}
    onSave={() => mutate(reviewsPath + '/' + review.id + '/' + action, 'POST', body)}>
    <label className="field"><span>{props.label}</span><textarea rows={5} required maxLength={4000} value={draft} onChange={event => setDraft(event.target.value)}/></label>
    {action === 'final-review' && <label className="field"><span>Final rating</span><select aria-label="Final rating" required value={rating} onChange={event => setRating(event.target.value)}>
      <option value="">Select a rating</option>
      {ratings.map((label, index) => <option key={label} value={index + 1}>{index + 1} · {label}</option>)}
    </select></label>}
  </ActionForm>;
}
function ReviewDialog({id, onClose}: {id: string; onClose: () => void}) {
  const detail = useData(reviewsPath + '/' + id);
  const review = detail.data as Detail | undefined;
  const [action, setAction] = useState<'self-review' | 'final-review' | 'cancel' | null>(null);
  return <Modal title={review ? 'Appraisal · ' + employeeName(review.employee) : 'Appraisal details'} onClose={onClose} wide>
    {detail.isLoading ? <Loading/> : detail.isError ? <Failure error={detail.error as Error} retry={() => void detail.refetch()}/> : review && <div className="appraisal-detail">
      <div className="appraisal-title-row"><strong>{cycleName(review.cycle)}</strong><ReviewStatus status={review.status}/></div>
      <section><h3>Goals for this quarter</h3>
        {review.goals.length ? <ul className="appraisal-goals">{review.goals.map(goal => <li key={goal.id}><span><strong>{goal.title}</strong><small>{displayDate(goal.dueDate + 'T12:00:00')}</small></span><span>{goal.progress} / {goal.target}</span></li>)}</ul>
          : <p className="appraisal-hint">{review.status === 'CANCELLED' ? 'No goal snapshot was recorded.' : 'No non-cancelled goals were due this quarter.'}</p>}
      </section>
      {review.selfReview && <section><h3>Employee self-review</h3><p className="appraisal-note">{review.selfReview}</p><small>Submitted {displayDate(review.selfSubmittedAt)}</small></section>}
      {review.managerFeedback && <section><h3>Manager feedback</h3><p className="appraisal-note">{review.managerFeedback}</p>
        <strong>{review.finalRating}/5 · {ratings[(review.finalRating ?? 1) - 1]}</strong><small>Finalized {displayDate(review.finalizedAt)}</small></section>}
      {review.cancelReason && <section><h3>Cancellation reason</h3><p className="appraisal-note">{review.cancelReason}</p><small>Cancelled {displayDate(review.cancelledAt)}</small></section>}
      {action ? <ReviewForm key={action} review={review} action={action} onClose={() => setAction(null)}/> :
        <div className="appraisal-actions">
          {review.canCancel && <button type="button" className="btn secondary" onClick={() => setAction('cancel')}>Cancel review</button>}
          {review.canSubmit && <button type="button" className="btn primary" onClick={() => setAction('self-review')}>Write self-review</button>}
          {review.canFinalize && <button type="button" className="btn primary" onClick={() => setAction('final-review')}>Write manager review</button>}
        </div>}
    </div>}
  </Modal>;
}

export function QuarterlyAppraisals() {
  const {mutate} = useApp();
  const [cyclePage, setCyclePage] = useState(1);
  const [reviewPage, setReviewPage] = useState(1);
  const [cycleId, setCycleId] = useState('');
  const [reviewId, setReviewId] = useState('');
  const [dialog, setDialog] = useState<'open' | 'assign' | 'close' | null>(null);
  const cycles = useData(cyclesPath + '?page=' + cyclePage, true, 30000);
  const details = useData(cyclesPath + '/' + cycleId + '?page=' + reviewPage, Boolean(cycleId), 30000);
  const cycleRows: Cycle[] = cycles.data?.items ?? [];
  const reviewRows: Review[] = details.data?.items ?? [];
  const cycle = details.data?.cycle as Cycle | undefined;
  const canManage = Boolean(cycles.data?.canManage);
  function openCycle(id: string) {
    setReviewPage(1);
    setCycleId(id);
  }
  return <div className="performance-workspace appraisal-workspace">
    <header className="performance-hero"><div><span className="performance-eyebrow"><ClipboardList size={15}/>PERFORMANCE REVIEWS</span><h1>Quarterly appraisals</h1>
      <p>Review quarter goals, reflect on results, and record a final manager rating.</p></div>
      {!cycleId && canManage && <button type="button" className="btn primary" onClick={() => setDialog('open')}><Plus size={18}/>Open a cycle</button>}
    </header>
    {cycleId ? <section className="performance-library appraisal-panel">
      <button type="button" className="text-button" onClick={() => setCycleId('')}><ArrowLeft size={16}/>Back to cycles</button>
      {details.isLoading ? <Loading/> : details.isError ? <Failure error={details.error as Error} retry={() => void details.refetch()}/> : cycle && <>
        <div className="appraisal-title-row"><div><h2>{cycleName(cycle)}</h2><p>{quarterLabels[cycle.quarter - 1]} · {details.data?.total ?? 0} reviews</p></div><Badge value={cycle.status}/></div>
        {canManage && cycle.status === 'OPEN' && <div className="appraisal-actions">
          <button type="button" className="btn secondary" disabled={Number(details.data?.unfinished ?? 0) > 0} onClick={() => setDialog('close')}><LockKeyhole size={16}/>Close cycle</button>
          <button type="button" className="btn primary" onClick={() => setDialog('assign')}><UserPlus size={16}/>Assign employee</button>
        </div>}
        {canManage && Number(details.data?.unfinished ?? 0) > 0 && <p className="appraisal-hint">{details.data?.unfinished} unfinished. Complete or cancel these reviews before closing the cycle.</p>}
        {reviewRows.length ? <ul className="appraisal-list">{reviewRows.map(review => <li key={review.id}>
          <div><strong>{employeeName(review.employee)}</strong><small>{review.employee.employeeCode}</small><ReviewStatus status={review.status}/></div>
          <div className="appraisal-item-actions">{review.finalRating !== null && <span className="appraisal-rating">{review.finalRating}/5</span>}
            <button type="button" className="btn secondary" aria-label={'Open review for ' + employeeName(review.employee)} onClick={() => setReviewId(review.id)}>Open review<ChevronRight size={16}/></button></div></li>)}</ul>
          : <Empty title="No reviews in this cycle" description={canManage && cycle.status === 'OPEN' ? 'Assign an employee to start their self-review.' : 'There are no appraisals available to you for this quarter.'}/>}
        <Pager page={reviewPage} total={Number(details.data?.total ?? 0)} limit={Number(details.data?.pageSize ?? 25)} busy={details.isFetching} kind="reviews" onChange={setReviewPage}/>
      </>}
    </section> : <section className="performance-library appraisal-panel">
      <div className="appraisal-title-row"><div><h2>Appraisal cycles</h2><p>Choose a quarter to see the reviews you can access.</p></div></div>
      {cycles.isLoading ? <Loading/> : cycles.isError ? <Failure error={cycles.error as Error} retry={() => void cycles.refetch()}/>
        : cycleRows.length ? <ul className="appraisal-list">{cycleRows.map(cycle => <li key={cycle.id}><div><strong>{cycleName(cycle)}</strong>
          <small>{quarterLabels[cycle.quarter - 1]}</small><Badge value={cycle.status}/></div>
          <button type="button" className="btn secondary" aria-label={'View ' + cycleName(cycle)} onClick={() => openCycle(cycle.id)}>View cycle<ChevronRight size={16}/></button></li>)}</ul>
          : <Empty title="No appraisal cycles yet" description={canManage ? 'Open a quarterly cycle when you are ready to assign employee appraisals.' : 'Assigned appraisals will appear here.'}/>}
      <Pager page={cyclePage} total={Number(cycles.data?.total ?? 0)} limit={Number(cycles.data?.pageSize ?? 25)} busy={cycles.isFetching} kind="cycles" onChange={setCyclePage}/>
    </section>}
    {dialog === 'open' && <OpenCycle onClose={() => setDialog(null)} onCreated={openCycle}/>}
    {dialog === 'assign' && cycleId && <AssignEmployee cycleId={cycleId} onClose={() => setDialog(null)}/>}
    {dialog === 'close' && cycle && <Modal title={'Close ' + cycleName(cycle) + '?'} onClose={() => setDialog(null)}>
      <ActionForm submit="Close this cycle" detail="Existing appraisals remain available to authorized users. You cannot assign new reviews after closing this cycle."
        onClose={() => setDialog(null)} onSave={() => mutate(cyclesPath + '/' + cycle.id + '/close', 'POST', {})}/>
    </Modal>}
    {reviewId && <ReviewDialog id={reviewId} onClose={() => setReviewId('')}/>}
  </div>;
}
