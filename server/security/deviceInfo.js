import { sha256Hex } from './tokens.js';

function sanitizeText(value, maxLen = 80) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, maxLen);
}

export function parseDeviceInfo(req, customLabel, customType) {
  const ua = String(req.headers?.['user-agent'] || '').slice(0, 400);
  const lower = ua.toLowerCase();

  let detectedType = 'desktop';
  if (/ipad|tablet|playbook|silk/.test(lower) || (/android/.test(lower) && !/mobile/.test(lower))) {
    detectedType = 'tablet';
  } else if (/iphone|ipod|android.*mobile|windows phone|blackberry|opera mini|mobile/.test(lower)) {
    detectedType = 'mobile';
  }

  let browser = 'Browser';
  if (/edg\//.test(lower)) browser = 'Edge';
  else if (/opr\/|opera/.test(lower)) browser = 'Opera';
  else if (/chrome\/|crios\//.test(lower)) browser = 'Chrome';
  else if (/firefox\/|fxios\//.test(lower)) browser = 'Firefox';
  else if (/safari\//.test(lower) && !/chrome/.test(lower)) browser = 'Safari';

  let os = 'Device';
  if (/windows nt/.test(lower)) os = 'Windows';
  else if (/iphone/.test(lower)) os = 'iPhone';
  else if (/ipad/.test(lower)) os = 'iPad';
  else if (/mac os x|macintosh/.test(lower)) os = 'macOS';
  else if (/android/.test(lower)) os = 'Android';
  else if (/cros/.test(lower)) os = 'ChromeOS';
  else if (/linux/.test(lower)) os = 'Linux';

  const allowedTypes = new Set(['desktop', 'mobile', 'tablet']);
  const deviceType = allowedTypes.has(customType) ? customType : detectedType;

  const cleanCustom = sanitizeText(customLabel, 60);
  const deviceName = cleanCustom || `${browser} on ${os}`;

  // Secondary non-sole metadata hash for anomaly correlation
  const lang = String(req.headers?.['accept-language'] || '').slice(0, 80);
  const metadataHash = sha256Hex(`${browser}|${os}|${deviceType}|${lang}`);

  return {
    deviceName,
    deviceType,
    userAgent: ua || 'Unknown',
    metadataHash,
  };
}
