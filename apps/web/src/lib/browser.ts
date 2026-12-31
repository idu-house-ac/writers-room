// Which browser this is. Asked only where browsers do the same thing differently, because none of them says so itself.
const { platform, userAgent } = typeof navigator === 'undefined' ? { platform: '', userAgent: '' } : navigator;

export const isMac = /Mac|iPhone|iPad/.test(platform);
export const isFirefox = /Firefox\//.test(userAgent);
/** Safari, and every browser on an iPhone. Chrome names it too. */
export const isWebKit = /AppleWebKit\//.test(userAgent) && !/Chrome\//.test(userAgent);
