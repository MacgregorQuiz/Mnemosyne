import * as webpush from 'web-push'
export const push = {
  newKeys: () => webpush.generateVAPIDKeys(),
  /** The address is carried in the form newer iPhones can show by themselves. */
  async send(sub, { title, body, url }, k) {
    const site = process.env.VERCEL_PROJECT_PRODUCTION_URL ? 'https://' + process.env.VERCEL_PROJECT_PRODUCTION_URL : 'https://mnemosyne-rho.vercel.app'
    try { await webpush.sendNotification(sub, JSON.stringify({ web_push: 8030, notification: { title, body, navigate: site + '/' + url } }), { vapidDetails: { subject: site, publicKey: k.publicKey, privateKey: k.privateKey }, TTL: 7200, timeout: 8000 }); return 'ok' }
    catch (e) { if (e.statusCode === 404 || e.statusCode === 410) return 'gone'; console.error('reminder not delivered', e.statusCode ?? e.message, String(e.body ?? '').slice(0, 200)); return 'failed' }
  },
}
