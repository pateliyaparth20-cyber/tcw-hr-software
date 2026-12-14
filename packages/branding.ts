export const DEFAULT_PRODUCT_LOGO='/icons/hr-tcw-logo.png';
export const PRODUCT_BRAND_REVISION='hr-tcw-2026-12';

export function normalizeLogo(value:unknown):string|null{
 if(typeof value!=='string'||!value.trim()||value===DEFAULT_PRODUCT_LOGO||/(?:^|\/)(?:tcw-logo(?:-alt)?\.png|logo-placeholder\.svg)(?:[?#].*)?$/i.test(value))return null;
 return value;
}
export function effectiveCompanyLogo(companyLogo:unknown,platformLogo:unknown){return normalizeLogo(companyLogo)||normalizeLogo(platformLogo)||DEFAULT_PRODUCT_LOGO}

export function readPlatformLogo(value:unknown){
 if(!value||typeof value!=='object'||!('brandRevision' in value)||!('logo' in value))return null;
 return value.brandRevision===PRODUCT_BRAND_REVISION?normalizeLogo(value.logo):null;
}
