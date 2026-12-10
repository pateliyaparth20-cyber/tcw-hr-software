const statutoryLabels={
 'DEDUCTION:Provident Fund':['pf','employee'],
 'EMPLOYER:Employer PF':['pf','employer'],
 'EMPLOYER:Employer EPS':['pf','employer'],
 'DEDUCTION:Employee State Insurance':['esi','employee'],
 'EMPLOYER:Employer ESI':['esi','employer'],
 'DEDUCTION:Professional Tax':['pt','employee'],
 'DEDUCTION:Tax Deducted at Source':['tds','employee'],
} as const;

export const reviewCategories=['pf','esi','pt','tds'] as const;
type Category=typeof reviewCategories[number];
type Contribution='employee'|'employer';
type Component={type?:unknown;name?:unknown;amount?:unknown;settingsId?:unknown};
type Amount={amount:number;matchedRows:number}|null;

function asComponent(value:unknown):Component|null{
 return value!==null&&typeof value==='object'&&!Array.isArray(value)?value as Component:null;
}

export function summarizeStatutoryLabels(items:readonly {components?:unknown}[]){
 const amounts:Record<Category,Record<Contribution,Amount>>={
  pf:{employee:null,employer:null},esi:{employee:null,employer:null},
  pt:{employee:null,employer:null},tds:{employee:null,employer:null},
 };
 let withSettingsSnapshot=0,ambiguousRows=0;
 let matchingRows=0;
 for(const item of items){
  const lines=(Array.isArray(item.components)?item.components:[]).flatMap(raw=>{const line=asComponent(raw);return line?[line]:[]});
  const snapshots=lines.filter(c=>c.type==='SETTINGS_SNAPSHOT'&&c.name==='Payroll rules');
  if(snapshots.length!==1||typeof snapshots[0].settingsId!=='string'||!snapshots[0].settingsId.trim())continue;
  withSettingsSnapshot++;
  const seen=new Set<string>();
  const sums=new Map<string,number>();
  const ambiguous=new Set<string>();
  for(const {type,name,amount} of lines){
   if(typeof type!=='string'||typeof name!=='string')continue;
   const key=type+':'+name;
   if(!Object.hasOwn(statutoryLabels,key))continue;
   const [category,side]=statutoryLabels[key as keyof typeof statutoryLabels];
   const group=category+':'+side;
   if(seen.has(key)||typeof amount!=='number'||!Number.isSafeInteger(amount)||amount<0){ambiguous.add(group);continue}
   seen.add(key);
   sums.set(group,(sums.get(group)??0)+amount);
  }
  let matched=false;
  for(const category of reviewCategories)for(const side of ['employee','employer'] as const){
   const group=category+':'+side,value=sums.get(group);
   if(value===undefined||ambiguous.has(group))continue;
   const previous=amounts[category][side],amount=(previous?.amount??0)+value;
   if(!Number.isSafeInteger(amount)){ambiguous.add(group);continue}
   amounts[category][side]={amount,matchedRows:(previous?.matchedRows??0)+1};
   matched=true;
  }
  if(matched)matchingRows++;
  if(ambiguous.size)ambiguousRows++;
 }
 return {amounts,totalRows:items.length,withSettingsSnapshot,matchingRows,ambiguousRows};
}
