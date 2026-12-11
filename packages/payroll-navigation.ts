export const payrollSetupSections=[
 {id:'company',label:'Company & Payslip',description:'Company details printed on payslips.'},
 {id:'structure',label:'Salary Structure',description:'Salary components, default split and templates.'},
 {id:'statutory',label:'Deductions & Statutory',description:'Company rules for PF, ESI and professional tax.'},
 {id:'income-tax',label:'Income Tax & IDs',description:'TDS settings, employee tax declarations and statutory IDs.'},
 {id:'rules',label:'Payroll Rules',description:'How attendance, unpaid leave and overtime affect pay.'},
 {id:'contracts',label:'Employee Salaries',description:'Employee contracts and effective salary revisions.'},
 {id:'items',label:'Pay Items',description:'Bonuses, incentives and other one-time adjustments.'},
] as const;
export type PayrollSetupSection=(typeof payrollSetupSections)[number]['id'];
export function isPayrollSetup(value:string):value is PayrollSetupSection{
 return payrollSetupSections.some(section=>section.id===value);
}
export function payrollSection(query:string,restricted:boolean){
 const params=new URLSearchParams(query),tab=params.get('tab')??'runs';
 if(restricted)return tab==='tax'?'tax':'runs';
 if(tab==='settings'||(tab==='payments'&&params.get('payrollSection')==='settings')){
  const legacy=params.get('payrollTab')??'';
  return legacy==='tax'?'income-tax':isPayrollSetup(legacy)?legacy:'company';
 }
 if(tab==='structures')return 'structure';
 return tab==='reconciliation'||tab==='payments'||isPayrollSetup(tab)?tab:'runs';
}
export function payrollSectionHref(path:string,query:string,section:string){
 const params=new URLSearchParams(query);
 params.delete('payrollSection');params.delete('payrollTab');
 if(section==='runs')params.delete('tab');else params.set('tab',section);
 const tail=params.toString();
 return path+(tail?'?'+tail:'');
}
