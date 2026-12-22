// What browsers are told not to allow this site's pages, in case something slips into one after all.

export function protectiveHeaders(appOrigin: string): Record<string, string> {
  const https = appOrigin.startsWith('https://');
  const policy = {
    'default-src': ["'self'"],
    'script-src': ["'self'"],
    // The editor puts its styles into the page itself.
    'style-src': ["'self'", "'unsafe-inline'"],
    'img-src': ["'self'", 'data:'],
    // Not every browser counts the WebSocket of the same address as 'self'.
    'connect-src': ["'self'", appOrigin.replace(/^http/, 'ws')],
    'object-src': ["'none'"],
    'base-uri': ["'none'"],
    'form-action': ["'self'"],
    'frame-ancestors': ["'self'"],
  };
  return {
    'content-security-policy': Object.entries(policy)
      .map(([name, values]) => `${name} ${values.join(' ')}`)
      .join('; '),
    'x-frame-options': 'SAMEORIGIN',
    'x-content-type-options': 'nosniff',
    // Links in invitations and password mails are secret, so no other site gets to see an address.
    'referrer-policy': 'same-origin',
    'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    ...(https && { 'strict-transport-security': 'max-age=31536000' }),
  };
}
