import {BarChart3,Download,Eye,File,LoaderCircle,Plus,Upload} from 'lucide-react';
import './compact-action-icon.css';

type Kind='add'|'eye'|'download'|'upload'|'report'|'pdf'|'csv'|'xlsx'|'busy';
export function CompactActionIcon({kind}:{kind:Kind}){
  const icons={add:Plus,eye:Eye,download:Download,upload:Upload,report:BarChart3,busy:LoaderCircle};
  if(kind==='pdf'||kind==='csv'||kind==='xlsx'){
    return <svg aria-hidden="true" focusable="false" width="22" height="22" viewBox="0 0 24 24" className={'compact-action-file compact-action-file-'+kind}><File x="2" y="0" width="20" height="20" strokeWidth="1.65"/><text x="12" y="17" textAnchor="middle">{kind.toUpperCase()}</text></svg>;
  }
  const Icon=icons[kind];
  return <Icon size={17} aria-hidden="true" focusable="false" className={kind==='busy'?'compact-action-busy':undefined}/>;
}
