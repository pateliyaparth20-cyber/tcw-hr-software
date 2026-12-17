import {BarChart3,Download,Eye,LoaderCircle,Plus,Upload} from 'lucide-react';
import './compact-action-icon.css';

type Kind='add'|'eye'|'download'|'upload'|'report'|'pdf'|'csv'|'xlsx'|'busy';
export function CompactActionIcon({kind}:{kind:Kind}){
  const icons={add:Plus,eye:Eye,download:Download,upload:Upload,report:BarChart3,busy:LoaderCircle};
  if(kind==='pdf'||kind==='csv'||kind==='xlsx'){
    return <svg aria-hidden="true" focusable="false" width="22" height="22" viewBox="0 0 24 24" className={'compact-action-file compact-action-file-'+kind}><path d="M7 3h7l5 5v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V5a2 2 0 0 1 2-2Zm7 0v5h5" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinejoin="round"/><text x="12" y="17" textAnchor="middle">{kind.toUpperCase()}</text></svg>;
  }
  const Icon=icons[kind];
  return <Icon size={17} aria-hidden="true" focusable="false" className={'compact-action-glyph compact-action-glyph-'+kind+(kind==='busy'?' compact-action-busy':'')}/>;
}
