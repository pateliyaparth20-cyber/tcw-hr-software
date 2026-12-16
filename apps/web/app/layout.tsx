import type {Metadata,Viewport} from 'next';
import {headers} from 'next/headers';
import '../../../packages/ui/styles.css';
import '../../../packages/ui/readable-workspaces.css';
import '../../../packages/ui/sky-theme.css';
import '../../../packages/ui/navigation-tabs.css';
import '../../../packages/ui/form-autofill.css';
import '../../../packages/ui/form-focus.css';
import '../../../packages/ui/workspace-theme.css';
import '../../../packages/ui/ui-title-case.css';
import "../../../packages/ui/lably-theme.css";
import "../../../packages/ui/lably-employee.css";
import '../../../packages/ui/lably-premium.css';
import '../../../packages/ui/lably-motion.css';
import {PwaClient} from '../../../packages/ui/pwa';
import {CookieConsent} from '../../../packages/ui/legal';

export async function generateMetadata():Promise<Metadata>{
 const requestHeaders=await headers();
 const hosts=[requestHeaders.get('x-forwarded-host'),requestHeaders.get('host'),requestHeaders.get('x-original-host')].flatMap(value=>(value??'').split(',')).map(value=>value.trim().split(':')[0].toLowerCase()).filter(Boolean);
 const employee=hosts.some(host=>host==='employee.techcyberwarrior.in'||host.includes('employee'));
 const appName=employee?'TCW Employee':'TCW HR Software';
 return {
  title:appName,
  description:employee?'TCW Employee self-service for attendance, leave and payslips.':'TCW HR Software · HR and workforce management',
  manifest:employee?'/employee-manifest.webmanifest':'/manifest.webmanifest',
  icons:{icon:[{url:'/favicon-32.png?v=hr-tcw',type:'image/png',sizes:'32x32'}],shortcut:'/favicon-32.png?v=hr-tcw',apple:'/icons/icon-180.png?v=hr-tcw'},
  appleWebApp:{capable:true,statusBarStyle:'black-translucent',title:employee?'TCW Employee':'TCW HR'}
 };
}
export const viewport:Viewport={themeColor:'#ffffff',width:'device-width',initialScale:1,viewportFit:'cover'};
export default function RootLayout({children}:{children:React.ReactNode}){return <html lang="en"><body data-tcw-theme="lably" data-tcw-build={process.env.RAILWAY_GIT_COMMIT_SHA??process.env.GIT_COMMIT_SHA??''}><PwaClient/>{children}<CookieConsent/></body></html>}
