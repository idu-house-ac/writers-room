// Which browser this is. Asked only where browsers do the same thing differently, because none of them says so itself.
const { platform, userAgent } = typeof navigator === 'undefined' ? { platform: '', userAgent: '' } : navigator;

export const isMac = /Mac|iPhone|iPad/.test(platform);
export const isFirefox = /Firefox\//.test(userAgent);
/** Also Edge and others that are made from it, but none on an iPhone: there every browser is Safari. */
export const isChrome = /Chrome\//.test(userAgent);
