// Cliente de la API de Hotmart (issue #130). SOLO CONSULTA: las credenciales de Hotmart no tienen un permiso de solo
// lectura documentado, así que el límite se pone acá. `get` es la única operación contra la API y solo acepta las rutas
// de READ_PATHS; no agregar rutas que modifiquen ventas, reembolsos ni productos.
// Los errores nunca incluyen la URL ni la respuesta del proveedor: la del token lleva las credenciales en la consulta.
const AUTH_URL = 'https://api-sec-vlc.hotmart.com/security/oauth/token';
const BASE_URL = 'https://developers.hotmart.com';
const TIMEOUT_MS = 20000;
const PAGE_SIZE = 50;
const MAX_PAGES = 100;
const READ_PATHS = [
  /^\/user\/api\/v1\/me$/,
  /^\/products\/api\/v1\/products$/,
  /^\/products\/api\/v1\/products\/[A-Za-z0-9-]{1,64}\/offers$/,
  /^\/payments\/api\/v1\/sales\/history$/,
  /^\/payments\/api\/v1\/sales\/price\/details$/
];

class HotmartApiError extends Error {
  // retryable: el outbox debe reintentar. rejected: Hotmart no acepta las credenciales; hay que volver a cargarlas.
  constructor(statusCode, code, { retryable = false, rejected = false, retryAt } = {}) {
    super(`Hotmart API: ${code}`);
    this.statusCode = statusCode; this.code = code; this.params = {};
    this.retryable = retryable; this.rejected = rejected;
    if (retryAt) this.retryAt = retryAt;
  }
}

async function send(url, options) {
  try { return await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) }); }
  catch { throw new HotmartApiError(503, 'hotmart_api_unavailable', { retryable: true }); }
}
async function json(response) {
  try { return await response.json(); }
  catch { throw new HotmartApiError(502, 'hotmart_api_unexpected', { retryable: true }); }
}
function limited(response) {
  const seconds = Number(response.headers.get('retry-after') || response.headers.get('ratelimit-reset'));
  const wait = Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 3600) : 60;
  return new HotmartApiError(429, 'hotmart_api_rate_limited', { retryable: true, retryAt: Date.now() + wait * 1000 });
}

/** Cambia las credenciales del docente por un token temporal: { accessToken, expiresAt }. */
async function authorize({ clientId, clientSecret, basic }) {
  const url = new URL(AUTH_URL);
  url.search = new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret });
  const response = await send(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Basic ${basic}` } });
  if (response.status === 429) throw limited(response);
  if (response.status >= 500) throw new HotmartApiError(503, 'hotmart_api_unavailable', { retryable: true });
  if (!response.ok) throw new HotmartApiError(409, 'hotmart_api_credentials_rejected', { rejected: true });
  const body = await json(response);
  if (typeof body?.access_token !== 'string' || !body.access_token) throw new HotmartApiError(502, 'hotmart_api_unexpected', { retryable: true });
  const seconds = Number(body.expires_in);
  return { accessToken: body.access_token, expiresAt: Date.now() + (Number.isFinite(seconds) && seconds > 0 ? seconds : 3600) * 1000 };
}

/** Consulta una ruta permitida. `getToken({ renew })` entrega el token; ante un 401 se renueva una sola vez. */
async function get(getToken, path, params = {}) {
  if (!READ_PATHS.some(pattern => pattern.test(path))) throw new Error('Hotmart API: ruta no permitida');
  const url = new URL(path, BASE_URL);
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== null) url.searchParams.set(key, value);
  const call = async renew => send(url, { method: 'GET', headers: { Accept: 'application/json', Authorization: `Bearer ${await getToken({ renew })}` } });
  let response = await call(false);
  if (response.status === 401) response = await call(true);
  if (response.status === 401 || response.status === 403) throw new HotmartApiError(409, 'hotmart_api_credentials_rejected', { rejected: true });
  if (response.status === 404) return null;
  if (response.status === 429) throw limited(response);
  if (response.status >= 500) throw new HotmartApiError(503, 'hotmart_api_unavailable', { retryable: true });
  if (!response.ok) throw new HotmartApiError(502, 'hotmart_api_unexpected');
  return json(response);
}

/** Todas las páginas de una lista. Una lista cortada se informa como error: nunca se da por completa. */
async function all(getToken, path, params = {}) {
  const items = [], seen = new Set();
  let token;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const body = await get(getToken, path, { ...params, max_results: PAGE_SIZE, page_token: token });
    if (body === null) return items;
    if (!Array.isArray(body.items)) throw new HotmartApiError(502, 'hotmart_api_unexpected', { retryable: true });
    items.push(...body.items);
    token = body.page_info?.next_page_token;
    if (!token) return items;
    if (seen.has(token)) break;
    seen.add(token);
  }
  throw new HotmartApiError(502, 'hotmart_api_unexpected');
}

const me = getToken => get(getToken, '/user/api/v1/me');
const products = getToken => all(getToken, '/products/api/v1/products');
async function product(getToken, id) {
  const items = await all(getToken, '/products/api/v1/products', { id });
  return items.find(item => String(item.id) === String(id)) || null;
}
const offers = (getToken, ucode) => all(getToken, `/products/api/v1/products/${ucode}/offers`);
const sales = (getToken, filters) => all(getToken, '/payments/api/v1/sales/history', filters);
const priceDetails = (getToken, filters) => all(getToken, '/payments/api/v1/sales/price/details', filters);

module.exports = { HotmartApiError, authorize, get, all, me, products, product, offers, sales, priceDetails };
