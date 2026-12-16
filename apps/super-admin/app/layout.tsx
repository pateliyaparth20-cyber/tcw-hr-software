import type {Metadata,Viewport} from 'next';
import '../../../packages/ui/styles.css';
import '../../../packages/ui/sky-theme.css';
import '../../../packages/ui/navigation-tabs.css';
import '../../../packages/ui/form-autofill.css';
import '../../../packages/ui/form-focus.css';
import '../../../packages/ui/workspace-theme.css';
import '../../../packages/ui/ui-title-case.css';
import '../../../packages/ui/platform-studio.css';
import '../../../packages/ui/lably-theme.css';
import '../../../packages/ui/lably-super-admin.css';
import '../../../packages/ui/lably-premium.css';
import '../../../packages/ui/lably-motion.css';
import {PwaClient} from '../../../packages/ui/pwa';
import {CookieConsent} from '../../../packages/ui/legal';
export const metadata:Metadata={title:'TCW HR Software · Super Admin',description:'TCW HR Software platform administration',manifest:'/manifest.webmanifest',icons:{icon:[{url:'/favicon-32.png?v=hr-tcw',type:'image/png',sizes:'32x32'}],shortcut:'/favicon-32.png?v=hr-tcw',apple:'/icons/icon-180.png?v=hr-tcw'},appleWebApp:{capable:true,statusBarStyle:'default',title:'TCW HR'}};
export const viewport:Viewport={themeColor:'#f2f5f0',width:'device-width',initialScale:1,viewportFit:'cover'};
export default function RootLayout({children}:{children:React.ReactNode}){return <html lang="en"><body data-tcw-theme="lably" data-tcw-build={process.env.RAILWAY_GIT_COMMIT_SHA??process.env.GIT_COMMIT_SHA??''}><PwaClient/>{children}<CookieConsent/></body></html>}
