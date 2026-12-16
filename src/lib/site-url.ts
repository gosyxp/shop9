export function getSiteUrl() {
  const configured = process.env.TR_CONTROL_SITE_URL;
  if (!configured) throw new Error('Configure TR_CONTROL_SITE_URL para os e-mails de autenticação.');
  const url = new URL(configured);
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash
    || (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === 'localhost'))) {
    throw new Error('TR_CONTROL_SITE_URL deve ser uma origem HTTPS ou localhost.');
  }
  return url;
}
