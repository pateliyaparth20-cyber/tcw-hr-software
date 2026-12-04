export type FieldErrors = Record<string,string>;

export class FieldValidationError extends Error {
  constructor(readonly fields:FieldErrors,readonly status=400,message=Object.values(fields).join(' ')){
    super(message);
    this.name='FieldValidationError';
  }
}
