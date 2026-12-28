// Cliente de consulta de la API de Hotmart: fetch simulado, sin red ni credenciales reales.
const api = require('../src/services/hotmartApi');

const credentials = { clientId: 'id-ficticio', clientSecret: 'secreto-ficticio', basic: 'YmFzaWMtZmljdGljaW8=' };
const reply = (status, body, headers = {}) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers });
const token = jest.fn(async ({ renew }) => (renew ? 'token-nuevo' : 'token-viejo'));
let original;
beforeEach(() => { original = global.fetch; global.fetch = jest.fn(); token.mockClear(); });
afterEach(() => { global.fetch = original; });

test('pide el token con las tres claves y calcula cuándo vence', async () => {
  global.fetch.mockResolvedValue(reply(200, { access_token: 'abc', expires_in: 172799 }));
  const result = await api.authorize(credentials);
  expect(result.accessToken).toBe('abc');
  expect(result.expiresAt).toBeGreaterThan(Date.now() + 172000e3);
  const [url, options] = global.fetch.mock.calls[0];
  expect(url.origin + url.pathname).toBe('https://api-sec-vlc.hotmart.com/security/oauth/token');
  expect(Object.fromEntries(url.searchParams)).toEqual({ grant_type: 'client_credentials', client_id: 'id-ficticio', client_secret: 'secreto-ficticio' });
  expect(options).toMatchObject({ method: 'POST', redirect: 'error', headers: { Authorization: `Basic ${credentials.basic}` } });
});

test.each([[400, 'hotmart_api_credentials_rejected', false], [401, 'hotmart_api_credentials_rejected', false], [429, 'hotmart_api_rate_limited', true], [500, 'hotmart_api_unavailable', true]])(
  'token rechazado con %i → %s, sin filtrar las claves', async (status, code, retryable) => {
    global.fetch.mockResolvedValue(reply(status, { error: 'secreto-ficticio' }));
    const error = await api.authorize(credentials).catch(e => e);
    expect(error).toMatchObject({ code, retryable });
    expect(`${error.message}${error.stack}${JSON.stringify(error)}`).not.toContain('secreto-ficticio');
  });

test('un corte de red es reintentable y tampoco filtra las claves', async () => {
  global.fetch.mockRejectedValue(new Error('fallo en https://x/?client_secret=secreto-ficticio'));
  const error = await api.authorize(credentials).catch(e => e);
  expect(error).toMatchObject({ code: 'hotmart_api_unavailable', retryable: true });
  expect(`${error.message}${error.stack}`).not.toContain('secreto-ficticio');
});

test('solo consulta: usa GET y rechaza cualquier ruta fuera de la lista', async () => {
  global.fetch.mockResolvedValue(reply(200, { id: 1 }));
  await api.me(token);
  expect(global.fetch.mock.calls[0][1].method).toBe('GET');
  for (const path of ['/payments/api/v1/sales/HP1/refund', '/products/api/v1/products/../x/offers', '/payments/api/v1/sales/history/../HP1/refund', 'https://otro.example/user/api/v1/me']) {
    await expect(api.get(token, path)).rejects.toThrow('ruta no permitida');
  }
  expect(global.fetch).toHaveBeenCalledTimes(1);
});

test('un 401 renueva el token una sola vez; si sigue, las claves están rechazadas', async () => {
  global.fetch.mockResolvedValueOnce(reply(401, {})).mockResolvedValueOnce(reply(200, { id: 1 }));
  await expect(api.me(token)).resolves.toEqual({ id: 1 });
  expect(global.fetch.mock.calls.map(call => call[1].headers.Authorization)).toEqual(['Bearer token-viejo', 'Bearer token-nuevo']);
  global.fetch.mockReset().mockImplementation(async () => reply(401, {}));
  await expect(api.me(token)).rejects.toMatchObject({ code: 'hotmart_api_credentials_rejected', rejected: true });
  expect(global.fetch).toHaveBeenCalledTimes(2);
});

test('el límite de consultas respeta el plazo que informa Hotmart', async () => {
  global.fetch.mockResolvedValue(reply(429, {}, { 'RateLimit-Reset': '30' }));
  const error = await api.me(token).catch(e => e);
  expect(error.retryAt).toBeGreaterThan(Date.now() + 25000);
  expect(error.retryAt).toBeLessThan(Date.now() + 35000);
});

test('junta todas las páginas y no da por completa una lista que no termina', async () => {
  global.fetch.mockResolvedValueOnce(reply(200, { items: [{ code: 'a' }], page_info: { next_page_token: 'dos' } }))
    .mockResolvedValueOnce(reply(200, { items: [{ code: 'b' }], page_info: {} }));
  await expect(api.offers(token, 'ucode-1')).resolves.toEqual([{ code: 'a' }, { code: 'b' }]);
  expect(global.fetch.mock.calls[1][0].searchParams.get('page_token')).toBe('dos');
  global.fetch.mockReset().mockImplementation(async () => reply(200, { items: [{}], page_info: { next_page_token: 'igual' } }));
  await expect(api.offers(token, 'ucode-1')).rejects.toMatchObject({ code: 'hotmart_api_unexpected' });
  global.fetch.mockReset().mockResolvedValue(reply(200, { otra: 'forma' }));
  await expect(api.sales(token, {})).rejects.toMatchObject({ code: 'hotmart_api_unexpected' });
});

test('busca el producto por número exacto y devuelve null si no existe', async () => {
  global.fetch.mockImplementation(async () => reply(200, { items: [{ id: 12, ucode: 'otro' }, { id: 1, ucode: 'este' }], page_info: {} }));
  await expect(api.product(token, '1')).resolves.toMatchObject({ ucode: 'este' });
  await expect(api.product(token, '99')).resolves.toBeNull();
  global.fetch.mockReset().mockResolvedValue(reply(404, {}));
  await expect(api.product(token, '1')).resolves.toBeNull();
});
