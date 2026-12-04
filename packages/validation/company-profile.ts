import {FieldValidationError,type FieldErrors} from './field-errors';

export const companyIndustries = [
  'Agriculture', 'Automotive', 'Banking & Finance', 'Construction', 'Consulting',
  'Education', 'Energy & Utilities', 'Government', 'Healthcare', 'Hospitality',
  'Information Technology', 'Logistics & Transportation', 'Manufacturing',
  'Media & Entertainment', 'Nonprofit', 'Pharmaceuticals', 'Professional Services',
  'Real Estate', 'Retail & E-commerce', 'Telecommunications', 'Other',
] as const;

type ProfileFields = Partial<Record<
  'industry'|'companyType'|'country'|'registrationNumber'|'taxId'|'pan'|
  'foundedYear'|'phone'|'website'|'email'|'billingEmail'|'supportEmail'|'postalCode', string
>>;

const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const cin = /^[LU]\d{5}[A-Z]{2}\d{4}[A-Z]{3}\d{6}$/;
const llpin = /^[A-Z]{3}-?\d{4}$/;
const pan = /^[A-Z]{5}\d{4}[A-Z]$/;

function validGstin(value: string) {
  if (!/^(0[1-9]|[1-3]\d|97|99)[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(value)) return false;
  const checksum = Array.from(value.slice(0, 14)).reduce((sum, character, index) => {
    const product = alphabet.indexOf(character) * (index % 2 + 1);
    return sum + Math.floor(product / 36) + product % 36;
  }, 0);
  return alphabet[(36 - checksum % 36) % 36] === value.at(-1);
}

export function validateCompanyProfile<T extends ProfileFields>(fields: T, prior: ProfileFields = {}): T {
  const profile = { ...fields };
  const errors:FieldErrors = {};
  const country = (profile.country ?? prior.country ?? '').trim();
  const indian = !country || /^(india|in)$/i.test(country);
  const type = profile.companyType ?? prior.companyType ?? '';
  const put = <K extends keyof ProfileFields>(key: K, normalize: (value: string) => string, valid: (value: string) => boolean, message: string) => {
    const input = profile[key];
    if (input === undefined) return;
    const normalized = normalize(input.trim());
    if (normalized && normalized !== prior[key] && !valid(normalized)) errors[key]=message;
    profile[key] = (normalized && input === prior[key] && !valid(normalized) ? input : normalized) as T[K];
  };
  const trim = (value: string) => value;
  const upper = (value: string) => value.toUpperCase();
  if (indian) {
    put('registrationNumber', upper, value => /^LLP$/i.test(type) ? llpin.test(value)
      : /limited/i.test(type) ? cin.test(value)
      : type ? /^[A-Z0-9][A-Z0-9 ./-]{2,79}$/.test(value) : cin.test(value) || llpin.test(value),
    'Enter a valid CIN or registration number for the chosen company type.');
    put('taxId', upper, validGstin, 'Enter a valid 15-character GSTIN.');
    put('pan', upper, value => pan.test(value), 'Enter a valid 10-character PAN.');
    put('postalCode', trim, value => /^[1-9]\d{5}$/.test(value), 'Enter a valid 6-digit PIN code.');
    if (profile.taxId && profile.pan && (profile.taxId!==prior.taxId || profile.pan!==prior.pan) && profile.taxId.slice(2, 12) !== profile.pan)
      errors.pan='GSTIN and PAN must match.';
  }
  put('foundedYear', trim, value => /^\d{4}$/.test(value) && Number(value) >= 1700 && Number(value) <= new Date().getFullYear(), 'Enter a valid founded year.');
  put('phone', trim, value => /^\+?[\d ().-]+$/.test(value) && /^\d{7,15}$/.test(value.replace(/\D/g, '')), 'Enter a valid phone number.');
  for (const key of ['email','billingEmail','supportEmail'] as const) {
    put(key, trim, value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value), 'Enter a valid '+(key==='billingEmail'?'billing ':key==='supportEmail'?'support ':'company ')+'email address.');
  }
  put('website', trim, value => {
    try {
      const url = new URL(value);
      return ['http:', 'https:'].includes(url.protocol) && url.hostname.includes('.') && !url.username && !url.password;
    } catch {
      return false;
    }
  }, 'Enter a website URL beginning with https:// or http://.');
  if (Object.keys(errors).length) throw new FieldValidationError(errors);
  return profile;
}
