/**
 * The optional WhatsApp group link on a clean-up. Only a group invite (https://chat.whatsapp.com/…)
 * is accepted, so the link can't point anywhere else. The API applies the same rule.
 */
const SHAPE = /^https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9_-]{8,64}(\?[A-Za-z0-9_=&.-]{1,100})?$/

export const WHATSAPP_MAX_LENGTH = 300

export const WHATSAPP_ERROR = 'Paste a WhatsApp group invite link, like https://chat.whatsapp.com/…'

/**
 * Tidies what was pasted: trimmed, and a missing https:// added. Returns '' for nothing, the
 * link if it's a group invite, or null if it isn't one.
 */
export function cleanWhatsAppUrl(value: string): string | null {
  const text = value.trim()
  if (!text) return ''
  const withScheme = /^(http:\/\/)?chat\.whatsapp\.com\//i.test(text) ? `https://${text.replace(/^http:\/\//i, '')}` : text
  return SHAPE.test(withScheme) ? withScheme : null
}
