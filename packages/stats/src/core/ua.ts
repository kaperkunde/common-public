import type { StatsDevice } from "./types"

const BOT =
  /bot\b|crawl|spider|slurp|bingpreview|facebookexternalhit|facebot|embedly|quora link preview|outbrain|pinterest|vkshare|w3c_validator|whatsapp|telegrambot|discordbot|slackbot|linkedinbot|twitterbot|mediapartners|adsbot|apis-google|feedfetcher|feedly|netvibes|newsblur|rogerbot|semrush|ahrefs|mj12|dotbot|petalbot|bytespider|gptbot|claudebot|claude-web|anthropic|perplexity|ccbot|amazonbot|applebot|yandex|baidu|sogou|exabot|ia_archiver|archive\.org|uptime|pingdom|statuscake|monitor|lighthouse|pagespeed|phantomjs|python-requests|python-urllib|aiohttp|httpx|curl\/|wget\/|libwww|go-http-client|java\/|okhttp|apache-httpclient|node-fetch|undici|axios|scrapy|php\/|ruby|postman|insomnia/i

/** Whether a user agent is a robot or a script. A missing one is: browsers always send one. */
export function isBot(userAgent: string | null | undefined): boolean {
  const ua = (userAgent ?? "").trim()
  if (!ua) return true
  return BOT.test(ua)
}

export function deviceOf(userAgent: string | null | undefined): StatsDevice {
  const ua = userAgent ?? ""
  if (/ipad|tablet|playbook|silk|kindle|(android(?!.*mobile))/i.test(ua))
    return "tablet"
  if (/mobi|iphone|ipod|android|blackberry|opera mini|windows phone/i.test(ua))
    return "mobile"
  return "desktop"
}

export function browserOf(userAgent: string | null | undefined): string {
  const ua = userAgent ?? ""
  if (/edg(e|a|ios)?\//i.test(ua)) return "Edge"
  if (/opr\/|opera/i.test(ua)) return "Opera"
  if (/samsungbrowser/i.test(ua)) return "Samsung Internet"
  if (/firefox|fxios/i.test(ua)) return "Firefox"
  if (/chrome|crios|chromium/i.test(ua)) return "Chrome"
  if (/safari/i.test(ua)) return "Safari"
  return ""
}

export function osOf(userAgent: string | null | undefined): string {
  const ua = userAgent ?? ""
  if (/windows/i.test(ua)) return "Windows"
  if (/iphone|ipad|ipod/i.test(ua)) return "iOS"
  if (/android/i.test(ua)) return "Android"
  if (/mac os x|macintosh/i.test(ua)) return "macOS"
  if (/cros/i.test(ua)) return "ChromeOS"
  if (/linux|x11/i.test(ua)) return "Linux"
  return ""
}
