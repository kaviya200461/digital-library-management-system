const nodemailer = require('nodemailer');

let transporterPromise = null;

// Uses real SMTP creds from .env if provided. Otherwise, falls back to a
// free Ethereal (fake SMTP) test inbox so the notification pipeline is fully
// runnable out of the box - emails won't reach a real inbox but every send
// gets a preview URL logged to the console, so the whole flow (cron -> detect
// overdue -> send -> log) is genuinely exercised.
async function getTransporter() {
  if (transporterPromise) return transporterPromise;

  if (process.env.SMTP_HOST && process.env.SMTP_USER) {
    transporterPromise = Promise.resolve(nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: Number(process.env.SMTP_PORT) === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    }));
  } else {
    transporterPromise = nodemailer.createTestAccount().then(testAccount =>
      nodemailer.createTransport({
        host: 'smtp.ethereal.email',
        port: 587,
        secure: false,
        auth: { user: testAccount.user, pass: testAccount.pass },
      })
    );
  }
  return transporterPromise;
}

async function sendMail({ to, subject, html }) {
  const transporter = await getTransporter();
  const info = await transporter.sendMail({
    from: process.env.SMTP_FROM || '"Digital Library" <no-reply@library.local>',
    to,
    subject,
    html,
  });
  const previewUrl = nodemailer.getTestMessageUrl(info);
  if (previewUrl) console.log(`[email] Preview (Ethereal test inbox): ${previewUrl}`);
  return info;
}

module.exports = { sendMail };
