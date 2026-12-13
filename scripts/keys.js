import crypto from 'node:crypto';
console.log('ENC_KEY='+crypto.randomBytes(32).toString('hex'));
console.log('JWT_SECRET='+crypto.randomBytes(32).toString('hex'));
console.log('INBOUND_SECRET='+crypto.randomBytes(24).toString('hex'));
console.log('CRON_SECRET='+crypto.randomBytes(32).toString('hex'));
