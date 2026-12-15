import {FieldValidationError,type FieldErrors} from '../validation/field-errors';

type FieldControl=HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement;

function fieldsIn(form:HTMLFormElement){
  return Array.from(form.querySelectorAll<FieldControl>('input, select, textarea'))
    .filter(field=>!field.disabled&&field.type!=='hidden');
}

function controlKey(field:FieldControl){return field.id.startsWith('field-')?field.id.slice(6):(field.name||field.id);}

export function visibleFieldErrors(form:HTMLFormElement,error:unknown){
  if(!(error instanceof FieldValidationError))return {};
  const available=new Set(fieldsIn(form).map(controlKey).filter(Boolean));
  const matched:FieldErrors=Object.create(null);
  for(const [path,message] of Object.entries(error.fields)){
    const key=available.has(path)?path:path.startsWith('profile.')?path.slice(8):'';
    if(available.has(key))matched[key]=message;
  }
  return matched;
}

export function focusFormError(form:HTMLFormElement,errors:FieldErrors){
  const first=fieldsIn(form).find(field=>Object.hasOwn(errors,controlKey(field)));
  if(first){
    first.focus({preventScroll:true});
    first.scrollIntoView({block:'nearest',inline:'nearest'});
  }
}

export function nativeFieldErrors(form:HTMLFormElement){
  const errors:FieldErrors=Object.create(null);
  for(const field of fieldsIn(form)){
    const key=controlKey(field);
    const invalid=field.willValidate&&!field.validity.valid;
    if(key&&invalid)errors[key]=field.validationMessage;
  }
  return errors;
}

const inlineMessages=new WeakMap<FieldControl,{node:HTMLElement;invalid:string|null;describedBy:string|null}>();
let messageId=0;

function clearInlineError(field:FieldControl){
  const current=inlineMessages.get(field);
  if(!current)return;
  current.node.remove();
  if(current.invalid===null)field.removeAttribute('aria-invalid');else field.setAttribute('aria-invalid',current.invalid);
  if(current.describedBy===null)field.removeAttribute('aria-describedby');else field.setAttribute('aria-describedby',current.describedBy);
  inlineMessages.delete(field);
}

function putInlineError(field:FieldControl,message:string){
  clearInlineError(field);
  const node=document.createElement('small');
  node.id='tcw-validation-'+(++messageId);
  node.className='field-validation-message';
  node.setAttribute('role','alert');
  node.textContent=message;
  const wrapper=field.closest('.signup-contact-field')??field.closest('label');
  if(wrapper?.classList.contains('entry-terms-check'))wrapper.insertAdjacentElement('afterend',node);
  else if(wrapper)wrapper.append(node);
  else {
    const control=field.closest('.entry-field-control,.entry-password-control,.password-field');
    (control??field).insertAdjacentElement('afterend',node);
  }
  const invalid=field.getAttribute('aria-invalid'),describedBy=field.getAttribute('aria-describedby');
  inlineMessages.set(field,{node,invalid,describedBy});
  field.setAttribute('aria-invalid','true');
  field.setAttribute('aria-describedby',describedBy?describedBy+' '+node.id:node.id);
}

export function showInlineFormErrors(form:HTMLFormElement,errors:FieldErrors){
  for(const field of fieldsIn(form)){
    clearInlineError(field);
    const key=controlKey(field);
    if(Object.hasOwn(errors,key))putInlineError(field,errors[key]);
  }
  focusFormError(form,errors);
}

export function trackNativeValidation(){
  const pending=new Map<HTMLFormElement,FieldControl>();
  function control(event:Event){
    const node=event.target;
    return node instanceof HTMLInputElement||node instanceof HTMLSelectElement||node instanceof HTMLTextAreaElement?node:null;
  }
  function invalid(event:Event){
    const input=control(event),form=input?.form;
    if(!input||!form)return;
    event.preventDefault();
    putInlineError(input,input.validationMessage);
    if(pending.has(form))return;
    pending.set(form,input);
    requestAnimationFrame(()=>{
      const first=pending.get(form);
      pending.delete(form);
      if(!first?.isConnected)return;
      first.focus({preventScroll:true});
      first.scrollIntoView({block:'nearest',inline:'nearest'});
    });
  }
  function edited(event:Event){const input=control(event);if(input)clearInlineError(input);}
  document.addEventListener('invalid',invalid,true);
  document.addEventListener('input',edited,true);
  document.addEventListener('change',edited,true);
  return ()=>{
    document.removeEventListener('invalid',invalid,true);
    document.removeEventListener('input',edited,true);
    document.removeEventListener('change',edited,true);
  };
}
