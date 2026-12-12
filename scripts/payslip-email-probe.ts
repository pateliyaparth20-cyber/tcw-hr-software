import {runPayslipEmailProbe} from '../packages/email/payslip-probe';

runPayslipEmailProbe(process.argv.slice(2),process.env)
  .then(result=>console.log(JSON.stringify(result,null,2)))
  .catch((error:unknown)=>{
    console.error(error instanceof Error?error.message:'Payslip email probe did not complete.');
    process.exitCode=1;
  });
